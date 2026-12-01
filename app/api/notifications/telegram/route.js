/**
 * GET    /api/notifications/telegram        — ห้อง Telegram ของบริษัท + การผูกเหตุการณ์
 * POST   /api/notifications/telegram        — เพิ่มห้องใหม่
 * PATCH  /api/notifications/telegram        — แก้ชื่อ / เปิด-ปิด / เปลี่ยนบอทของห้อง
 * DELETE /api/notifications/telegram?id=…   — ลบห้อง
 *
 * คู่ขนานกับ /api/notifications/groups ของฝั่ง LINE ต่างกันที่กติกาของ Telegram เอง:
 *   · chat id ของกลุ่มเป็นเลขติดลบ (-1001234567890) ส่วนแชทเดี่ยวเป็นเลขบวก
 *   · บอทต้องถูกเชิญเข้ากลุ่มก่อน ถึงจะส่งข้อความเข้ากลุ่มนั้นได้
 * ทั้งสองข้อเป็นจุดที่คนตั้งค่าพลาดบ่อย ข้อความผิดพลาดจึงบอกทางแก้ไว้ตรง ๆ
 *
 * botToken ของห้องเว้นว่างได้ = ใช้บอทกลางจากหน้าตั้งค่า และถูกเข้ารหัสก่อนบันทึกเสมอ
 * ค่าเต็มไม่เคยถูกส่งกลับออกไป หน้าจอเห็นแค่ว่า "ตั้งไว้แล้วหรือยัง"
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { encrypt } from '@/lib/crypto';
import { isValidToken, getBotInfo } from '@/lib/telegram';
import { writeAudit } from '@/lib/audit';
import { badRequest, conflict, created, notFound, ok, readJson, routeError } from '@/lib/json';

/** chat id ของ Telegram เป็นจำนวนเต็ม ติดลบได้ (กลุ่ม/ช่อง) */
const CHAT_ID_PATTERN = /^-?\d{5,20}$/;

export async function GET(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  try {
    const scope = await viewScope(session, 'notification.manage');
    const [chats, routes] = await Promise.all([
      prisma.telegramChat.findMany({
        where: scope,
        orderBy: { name: 'asc' },
        include: { _count: { select: { routes: true } } },
      }),
      prisma.telegramRoute.findMany({ where: scope }),
    ]);

    return ok({
      chats: chats.map(({ botToken, _count, ...c }) => ({
        ...c,
        hasOwnBot: Boolean(botToken),
        boundEvents: _count.routes,
      })),
      routes: routes.map((r) => ({
        id: r.id,
        eventType: r.eventType,
        telegramChatId: r.telegramChatId,
        isEnabled: r.isEnabled,
      })),
    });
  } catch (err) {
    return routeError('[api/notifications/telegram GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  const body = await readJson(request);
  const name = String(body?.name ?? '').trim().slice(0, 100);
  const chatId = String(body?.chatId ?? '').trim();
  const botToken = String(body?.botToken ?? '').trim();

  if (!name) return badRequest('กรุณาตั้งชื่อห้องให้จำได้ เช่น "กลุ่ม HR"');
  if (!CHAT_ID_PATTERN.test(chatId)) {
    return badRequest(
      'Chat ID ไม่ถูกต้อง — ต้องเป็นตัวเลข (ของกลุ่มจะขึ้นต้นด้วยเครื่องหมายลบ เช่น -1001234567890)'
    );
  }
  if (botToken && !isValidToken(botToken)) {
    return badRequest('รูปแบบ Token ของบอทไม่ถูกต้อง — คัดลอกมาจาก @BotFather ให้ครบทั้งบรรทัด');
  }

  try {
    // ตรวจ token ตั้งแต่ตอนบันทึก ดีกว่าให้รู้ตอนมีเหตุการณ์จริงแล้วไม่มีใครได้รับ
    if (botToken) {
      const info = await getBotInfo(botToken);
      if (!info.ok) return badRequest(info.error);
    }

    const chat = await prisma.telegramChat.create({
      data: {
        companyId: session.companyId,
        name,
        chatId,
        botToken: botToken ? encrypt(botToken) : null,
      },
    });

    await writeAudit({
      session,
      action: 'notification.telegram.create',
      entityType: 'telegram_chat',
      entityId: chat.id,
      after: { name, chatId, hasOwnBot: Boolean(botToken) },
      request,
    });

    const { botToken: _hidden, ...safe } = chat;
    return created({ chat: { ...safe, hasOwnBot: Boolean(botToken), boundEvents: 0 } });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('ห้องนี้ถูกเพิ่มไว้แล้ว');
    return routeError('[api/notifications/telegram POST]', err);
  }
}

export async function PATCH(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  const body = await readJson(request);
  if (!body?.id) return badRequest('ไม่พบห้องที่จะแก้ไข');

  try {
    const existing = await prisma.telegramChat.findFirst({
      where: { id: body.id, ...companyScope(session, 'notification.manage') },
    });
    if (!existing) return notFound('ไม่พบห้องนี้');

    const data = {};
    if (typeof body.name === 'string' && body.name.trim()) data.name = body.name.trim().slice(0, 100);
    if (typeof body.isActive === 'boolean') data.isActive = body.isActive;

    if (typeof body.botToken === 'string') {
      const token = body.botToken.trim();
      if (!token) {
        data.botToken = null; // ล้าง = กลับไปใช้บอทกลาง
      } else {
        if (!isValidToken(token)) return badRequest('รูปแบบ Token ของบอทไม่ถูกต้อง');
        const info = await getBotInfo(token);
        if (!info.ok) return badRequest(info.error);
        data.botToken = encrypt(token);
      }
    }

    if (Object.keys(data).length === 0) return badRequest('ไม่มีข้อมูลที่จะแก้ไข');

    const chat = await prisma.telegramChat.update({ where: { id: body.id }, data });

    await writeAudit({
      session,
      action: 'notification.telegram.update',
      entityType: 'telegram_chat',
      entityId: chat.id,
      before: { name: existing.name, isActive: existing.isActive },
      after: { name: chat.name, isActive: chat.isActive },
      request,
    });

    const { botToken: _hidden, ...safe } = chat;
    return ok({ chat: { ...safe, hasOwnBot: Boolean(chat.botToken) } });
  } catch (err) {
    return routeError('[api/notifications/telegram PATCH]', err);
  }
}

export async function DELETE(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  const id = new URL(request.url).searchParams.get('id');
  if (!id) return badRequest('ไม่พบห้องที่จะลบ');

  try {
    const existing = await prisma.telegramChat.findFirst({
      where: { id, ...companyScope(session, 'notification.manage') },
    });
    if (!existing) return notFound('ไม่พบห้องนี้');

    // การผูกเหตุการณ์หายตามห้อง (onDelete: Cascade) แต่ประวัติการส่งยังอยู่
    // เพราะตั้ง telegramChatId เป็น optional relation ไว้ — ตรวจย้อนหลังได้เหมือนเดิม
    await prisma.notificationLog.updateMany({
      where: { telegramChatId: id },
      data: { telegramChatId: null },
    });
    await prisma.telegramChat.delete({ where: { id } });

    await writeAudit({
      session,
      action: 'notification.telegram.delete',
      entityType: 'telegram_chat',
      entityId: id,
      before: { name: existing.name, chatId: existing.chatId },
      request,
    });

    return ok({ success: true });
  } catch (err) {
    return routeError('[api/notifications/telegram DELETE]', err);
  }
}
