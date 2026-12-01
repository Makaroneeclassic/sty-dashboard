/**
 * POST /api/notifications/telegram/routes — ผูก/ยกเลิก การส่งเหตุการณ์หนึ่งเข้าห้องหนึ่ง
 *
 * body: { eventType, telegramChatId, enabled }
 *
 * กติกาเดียวกับฝั่ง LINE: หนึ่งเหตุการณ์เข้าได้หลายห้อง และหนึ่งห้องรับได้หลายเหตุการณ์
 * `enabled: false` ปิดสวิตช์ไว้เฉย ๆ ไม่ลบแถว — เปิดกลับได้โดยไม่ต้องผูกใหม่
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { EVENT_TYPES } from '@/lib/flex';
import { writeAudit } from '@/lib/audit';
import { badRequest, notFound, ok, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  const body = await readJson(request);
  const eventType = body?.eventType;
  const telegramChatId = body?.telegramChatId;

  if (!EVENT_TYPES.some((e) => e.key === eventType)) return badRequest('ไม่รู้จักเหตุการณ์นี้');
  if (!telegramChatId) return badRequest('กรุณาเลือกห้อง');

  try {
    const chat = await prisma.telegramChat.findFirst({
      where: { id: telegramChatId, companyId: session.companyId },
      select: { id: true, name: true },
    });
    if (!chat) return notFound('ไม่พบห้องนี้');

    const enabled = body.enabled !== false;

    const route = await prisma.telegramRoute.upsert({
      where: {
        companyId_eventType_telegramChatId: {
          companyId: session.companyId,
          eventType,
          telegramChatId,
        },
      },
      create: { companyId: session.companyId, eventType, telegramChatId, isEnabled: enabled },
      update: { isEnabled: enabled },
    });

    await writeAudit({
      session,
      action: 'notification.telegram.route',
      entityType: 'telegram_route',
      entityId: route.id,
      after: { eventType, chat: chat.name, enabled },
      request,
    });

    return ok({ route });
  } catch (err) {
    return routeError('[api/notifications/telegram/routes POST]', err);
  }
}
