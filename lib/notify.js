/**
 * ส่งแจ้งเตือนออกทุกช่องทางที่ผูกไว้กับเหตุการณ์ (LINE + Telegram)
 *
 * เดิม notify() อยู่ใน lib/line.js ซึ่งเหมาะตอนที่มีช่องทางเดียว พอมีสองช่องทางแล้ว
 * การกระจายงานควรอยู่เหนือช่องทาง ไม่ใช่ในไฟล์ของช่องทางใดช่องทางหนึ่ง:
 *   lib/line.js      ส่งเข้า LINE อย่างเดียว
 *   lib/telegram.js  ส่งเข้า Telegram อย่างเดียว
 *   ไฟล์นี้          รู้ว่าเหตุการณ์หนึ่งต้องไปที่ไหนบ้าง แล้วบันทึกผลทุกครั้ง
 *
 * ทั้งสองช่องทางใช้ข้อความตั้งต้นก้อนเดียวกัน (Flex จาก lib/flex.js) โดยฝั่ง Telegram
 * แปลงเป็นข้อความด้วย flexToText() — เพิ่มเหตุการณ์ใหม่ในอนาคตจึงเขียนที่เดียวเหมือนเดิม
 *
 * การแจ้งเตือนต้องไม่ทำให้งานหลักพัง: ไม่มีอะไรในไฟล์นี้โยน error ออกไป และผู้เรียก
 * ไม่ต้อง await (เรียกแบบ fire-and-forget ได้)
 */

import { prisma } from './db';
import { decrypt } from './crypto';
import { getSetting } from './settings';
import { pushToGroup } from './line';
import { sendMessage, flexToText } from './telegram';

/** บอทกลางของระบบ — อ่านจากหน้าตั้งค่าก่อน แล้วค่อย .env (เหมือนฝั่ง LINE) */
export async function systemBotToken() {
  return (await getSetting('telegram.botToken')) || process.env.TELEGRAM_BOT_TOKEN || null;
}

export async function telegramEnabled() {
  return Boolean(await systemBotToken());
}

/**
 * ส่งข้อความเข้าห้อง Telegram หนึ่งห้อง
 * @returns {Promise<{ok: boolean, status: 'success'|'failed'|'skipped', response?: object, error?: string}>}
 */
export async function pushToChat({ chatId, botToken, text }) {
  const token = botToken ? decrypt(botToken) : await systemBotToken();
  if (!token) {
    return { ok: false, status: 'skipped', error: 'ยังไม่ได้ตั้งค่าบอท Telegram' };
  }

  const res = await sendMessage({ token, chatId, text });
  if (!res.ok) return { ok: false, status: 'failed', error: res.error };
  return { ok: true, status: 'success', response: res.result ?? null };
}

/**
 * กระจายข้อความไปทุกปลายทางที่ผูกกับ eventType ของบริษัทนี้
 *
 * @param {string} eventType คีย์จาก EVENT_TYPES ใน lib/flex.js
 * @param {string} companyId
 * @param {object} message   Flex message จาก lib/flex.js
 * @param {{referenceType?: string, referenceId?: string}} ref
 */
export async function notify(eventType, companyId, message, ref = {}) {
  try {
    const [lineTargets, telegramTargets] = await Promise.all([
      prisma.notificationSetting.findMany({
        where: { companyId, eventType, isEnabled: true, lineGroup: { isActive: true } },
        include: { lineGroup: true },
      }),
      prisma.telegramRoute.findMany({
        where: { companyId, eventType, isEnabled: true, chat: { isActive: true } },
        include: { chat: true },
      }),
    ]);

    if (lineTargets.length === 0 && telegramTargets.length === 0) {
      /**
       * ไม่มีปลายทางเลย — บันทึกเป็นช่องทาง 'none' ไม่ใช่ 'line'
       *
       * เดิมเขียนตายว่า 'line' ทุกครั้ง ทำให้ประวัติการส่งของบริษัทที่ใช้ Telegram
       * อย่างเดียวเต็มไปด้วยแถว "LINE · ข้าม" ทั้งที่ไม่เคยตั้ง LINE ไว้เลยสักกลุ่ม
       * คนอ่านจึงเข้าใจผิดว่าระบบพยายามส่ง LINE แล้วล้มเหลว
       */
      await logNotification({
        companyId,
        eventType,
        channel: 'none',
        status: 'skipped',
        errorMessage: 'ยังไม่มีปลายทางที่ผูกกับเหตุการณ์นี้',
        requestPayload: message,
        ...ref,
      });
      return;
    }

    // แต่ละปลายทางล้มแยกกัน — LINE ส่งไม่ได้ต้องไม่ทำให้ Telegram ไม่ได้ส่ง
    await Promise.all([
      ...lineTargets.map(async (setting) => {
        const outgoing = setting.flexTemplate ? applyTemplate(setting.flexTemplate, message) : message;
        const result = await pushToGroup({
          lineGroupId: setting.lineGroup.lineGroupId,
          channelToken: setting.lineGroup.channelToken,
          message: outgoing,
        });
        await logNotification({
          companyId,
          eventType,
          channel: 'line',
          lineGroupId: setting.lineGroupId,
          status: result.status,
          requestPayload: outgoing,
          response: result.response ?? null,
          errorMessage: result.error ?? null,
          ...ref,
        });
      }),

      ...telegramTargets.map(async (route) => {
        const text = flexToText(message);
        const result = await pushToChat({
          chatId: route.chat.chatId,
          botToken: route.chat.botToken,
          text,
        });
        await logNotification({
          companyId,
          eventType,
          channel: 'telegram',
          telegramChatId: route.telegramChatId,
          status: result.status,
          requestPayload: { text },
          response: result.response ?? null,
          errorMessage: result.error ?? null,
          ...ref,
        });
      }),
    ]);
  } catch (err) {
    console.error('[notify] failed', eventType, err?.message);
  }
}

/**
 * เทมเพลตที่บันทึกไว้เปลี่ยนแค่หน้าตาการ์ด ส่วน altText ยังมาจากข้อความที่ประกอบไว้
 * เพื่อให้ข้อความแจ้งเตือนบนมือถือยังตรงกับเนื้อหาจริง
 */
function applyTemplate(template, message) {
  if (!template || typeof template !== 'object') return message;
  return { type: 'flex', altText: message.altText, contents: template };
}

async function logNotification(data) {
  try {
    await prisma.notificationLog.create({
      data: {
        companyId: data.companyId,
        eventType: data.eventType,
        channel: data.channel ?? 'line',
        referenceType: data.referenceType ?? null,
        referenceId: data.referenceId ?? null,
        lineGroupId: data.lineGroupId ?? null,
        telegramChatId: data.telegramChatId ?? null,
        status: data.status,
        requestPayload: data.requestPayload ?? undefined,
        response: data.response ?? undefined,
        errorMessage: data.errorMessage ?? null,
      },
    });
  } catch (err) {
    console.error('[notify] failed to write notification log', err?.message);
  }
}
