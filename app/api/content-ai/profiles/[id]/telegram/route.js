/**
 * POST   /api/content-ai/profiles/:id/telegram — ตั้ง/เปิด/ปิด Telegram ของหัวข้อนี้
 *        { botToken?, chatId?, enabled }  ไม่ส่ง botToken = ใช้ตัวเดิม · ไม่มี chatId = หาจากข้อความล่าสุดถึงบอท
 *        เปิดใช้ทุกครั้งส่งข้อความทดสอบเข้ากลุ่มก่อนบันทึก — ส่งไม่ผ่านไม่บันทึก
 * DELETE /api/content-ai/profiles/:id/telegram — ลบการตั้งค่า (token + กลุ่ม)
 *
 * token เข้ารหัสก่อนบันทึก และไม่ส่งกลับออกไปเป็นค่าเต็ม (เหมือน Telegram ส่วนตัวในหน้าโปรไฟล์)
 */
import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { encrypt, decrypt } from '@/lib/crypto';
import { escapeHtml, findChatId, getBotInfo, isValidToken, maskToken, sendMessage } from '@/lib/telegram';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

async function load(session, id) {
  const p = await prisma.contentProfile.findUnique({ where: { id } });
  if (!p || !p.isActive) return { error: notFound('ไม่พบหัวข้อนี้') };
  if (!ownsCompany(session, p.companyId, 'content.ai')) return { error: forbidden() };
  return { profile: p };
}

const view = (p, token, bot) => ({
  enabled: p.telegramEnabled,
  chatId: p.telegramChatId,
  tokenMasked: token ? maskToken(token) : null,
  bot: bot ?? null,
});

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'content.ai');
  if (response) return response;
  const { id } = await params;
  const body = (await readJson(request)) ?? {};
  try {
    const { profile, error } = await load(session, id);
    if (error) return error;

    const oldToken = profile.telegramBotToken ? decrypt(profile.telegramBotToken) : null;
    const enabled = Boolean(body.enabled);

    // ปิดใช้อย่างเดียว — เก็บ token/กลุ่มไว้ เปิดใหม่ได้โดยไม่ต้องกรอกซ้ำ
    if (!enabled && !body.botToken && body.chatId === undefined) {
      const p = await prisma.contentProfile.update({ where: { id }, data: { telegramEnabled: false } });
      await writeAudit({ session, action: 'content.telegram.disable', entityType: 'content_profile', entityId: id, companyId: p.companyId, request });
      return ok({ telegram: view(p, oldToken) });
    }

    const token = String(body.botToken ?? '').trim() || oldToken;
    if (!token) return badRequest('กรุณาใส่ API token ของบอท Telegram');
    if (!isValidToken(token)) return badRequest('รูปแบบ token ไม่ถูกต้อง — คัดลอกมาจาก @BotFather ทั้งบรรทัด');
    const bot = await getBotInfo(token);
    if (!bot.ok) return badRequest(bot.error);

    let chatId = body.chatId === undefined ? profile.telegramChatId : String(body.chatId ?? '').trim();
    if (chatId && !/^-?\d{4,20}$|^@[A-Za-z0-9_]{5,}$/.test(chatId)) return badRequest('ID กลุ่มไม่ถูกต้อง — ตัวเลข เช่น -1001234567890');
    if (!chatId) {
      const found = await findChatId(token);
      if (!found.ok) return badRequest('ยังไม่พบกลุ่ม — เพิ่มบอทเข้ากลุ่มแล้วพิมพ์ /start ในกลุ่ม แล้วกดบันทึกอีกครั้ง หรือกรอก ID กลุ่มเอง');
      chatId = found.chatId;
    }

    if (enabled) {
      const test = await sendMessage({
        token,
        chatId,
        text: `✅ <b>เชื่อมต่อแล้ว</b>\nรายงานคอนเทนต์ TikTok ของ <b>${escapeHtml(profile.businessName)}</b> จะส่งเข้าห้องนี้${profile.autoDaily ? ' ทุกวัน 10:00 น.' : ''}`,
      });
      if (!test.ok) return badRequest(`ส่งข้อความทดสอบไม่ผ่าน: ${test.error}`);
    }

    const p = await prisma.contentProfile.update({
      where: { id },
      data: { telegramEnabled: enabled, telegramBotToken: encrypt(token), telegramChatId: chatId },
    });
    // ไม่บันทึก token ลง audit
    await writeAudit({ session, action: 'content.telegram.update', entityType: 'content_profile', entityId: id, after: { enabled, bot: bot.username, chatId }, companyId: p.companyId, request });
    return ok({ telegram: view(p, token, bot.username) });
  } catch (err) {
    return routeError('[api/content-ai/profiles/:id/telegram POST]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'content.ai');
  if (response) return response;
  const { id } = await params;
  try {
    const { error } = await load(session, id);
    if (error) return error;
    const p = await prisma.contentProfile.update({ where: { id }, data: { telegramEnabled: false, telegramBotToken: null, telegramChatId: null } });
    await writeAudit({ session, action: 'content.telegram.remove', entityType: 'content_profile', entityId: id, companyId: p.companyId, request });
    return ok({ telegram: view(p, null) });
  } catch (err) {
    return routeError('[api/content-ai/profiles/:id/telegram DELETE]', err);
  }
}
