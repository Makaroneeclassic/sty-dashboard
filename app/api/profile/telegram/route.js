/**
 * GET    /api/profile/telegram — สถานะการเชื่อมต่อของตัวเอง
 * POST   /api/profile/telegram — บันทึก token แล้วเชื่อมต่อให้เสร็จในขั้นตอนเดียว
 * DELETE /api/profile/telegram — ยกเลิกการเชื่อมต่อ
 *
 * ผูกกับ session.sub เสมอ — ตั้งค่า Telegram ของคนอื่นไม่ได้ ไม่ว่าจะสิทธิ์ระดับไหน
 * token ถูกเข้ารหัส AES-256-GCM ก่อนบันทึก และไม่เคยถูกส่งกลับออกไปเป็นค่าเต็ม
 *
 * ขั้นตอนที่ผู้ใช้ทำจริง:
 *   1. สร้างบอทกับ @BotFather แล้วคัดลอก token
 *   2. ทักบอทของตัวเองด้วย /start (ไม่ทักก่อน บอทส่งข้อความหาไม่ได้ — กติกาของ Telegram)
 *   3. วาง token ที่หน้าโปรไฟล์แล้วกดเชื่อมต่อ ระบบหา chat id ให้เองแล้วส่งข้อความทดสอบ
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { encrypt, decrypt } from '@/lib/crypto';
import { findChatId, getBotInfo, isValidToken, maskToken, sendMessage, testMessageText } from '@/lib/telegram';
import { writeAudit } from '@/lib/audit';
import { badRequest, ok, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request);
  if (response) return response;

  try {
    const user = await prisma.user.findUnique({
      where: { id: session.sub },
      select: { telegramBotToken: true, telegramChatId: true, telegramLinkedAt: true },
    });

    return ok({
      connected: Boolean(user?.telegramBotToken && user?.telegramChatId),
      tokenMasked: user?.telegramBotToken ? maskToken(decrypt(user.telegramBotToken)) : null,
      chatId: user?.telegramChatId ?? null,
      linkedAt: user?.telegramLinkedAt ?? null,
    });
  } catch (err) {
    return routeError('[api/profile/telegram GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const body = await readJson(request);
  const token = String(body?.token ?? '').trim();

  if (!isValidToken(token)) {
    return badRequest('รูปแบบ token ไม่ถูกต้อง — คัดลอกมาจาก @BotFather ทั้งบรรทัด');
  }

  try {
    const bot = await getBotInfo(token);
    if (!bot.ok) return badRequest(bot.error);

    // chat id หาให้เองจากข้อความที่ผู้ใช้ทักบอทไว้ — ขั้นที่คนติดกันมากที่สุดเวลาตั้งบอท
    const chat = body?.chatId ? { ok: true, chatId: String(body.chatId) } : await findChatId(token);
    if (!chat.ok) return badRequest(chat.error);

    const test = await sendMessage({
      token,
      chatId: chat.chatId,
      text: testMessageText(session.name),
    });
    if (!test.ok) return badRequest(test.error);

    await prisma.user.update({
      where: { id: session.sub },
      data: {
        telegramBotToken: encrypt(token),
        telegramChatId: chat.chatId,
        telegramLinkedAt: new Date(),
      },
    });

    // ไม่บันทึก token ลง audit — เก็บแค่ว่าเชื่อมต่อกับบอทตัวไหน
    await writeAudit({
      session,
      action: 'profile.telegram.link',
      entityType: 'user',
      entityId: session.sub,
      after: { bot: bot.username },
      request,
    });

    return ok({
      connected: true,
      bot: bot.username,
      chatId: chat.chatId,
      tokenMasked: maskToken(token),
    });
  } catch (err) {
    return routeError('[api/profile/telegram POST]', err);
  }
}

export async function DELETE(request) {
  const { session, response } = await authorize(request);
  if (response) return response;

  try {
    await prisma.$transaction([
      prisma.user.update({
        where: { id: session.sub },
        data: { telegramBotToken: null, telegramChatId: null, telegramLinkedAt: null },
      }),
      // โน้ตที่ติ๊กเตือนไว้ต้องปิดตาม ไม่งั้นจะค้างเป็นรายการที่รอการเตือน
      // ซึ่งไม่มีทางส่งได้ และผู้ใช้ก็ยังเห็นป้าย "แจ้งเตือน Telegram" บนปฏิทิน
      prisma.calendarNote.updateMany({
        where: { userId: session.sub, remindTelegram: true },
        data: { remindTelegram: false, remindAt: null },
      }),
    ]);

    await writeAudit({
      session,
      action: 'profile.telegram.unlink',
      entityType: 'user',
      entityId: session.sub,
      request,
    });

    return ok({ connected: false });
  } catch (err) {
    return routeError('[api/profile/telegram DELETE]', err);
  }
}
