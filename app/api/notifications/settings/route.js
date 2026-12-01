/**
 * POST /api/notifications/settings — ผูก/ยกเลิก การส่งเหตุการณ์หนึ่งเข้ากลุ่มหนึ่ง
 *
 * body: { eventType, lineGroupId, enabled }
 *
 * หนึ่งเหตุการณ์ส่งได้หลายกลุ่มพร้อมกัน (เช่น "ยื่นใบลา" เข้าทั้งกลุ่ม HR และกลุ่มหัวหน้า)
 * และหนึ่งกลุ่มรับได้หลายเหตุการณ์ — จึงเก็บเป็นแถวต่อคู่ ไม่ใช่คอลัมน์เดียวบนกลุ่ม
 *
 * `enabled: false` **ไม่ลบแถว** แต่ปิดสวิตช์ไว้ — เปิดกลับได้โดยไม่ต้องผูกใหม่
 * และประวัติการส่งที่อ้างถึงการตั้งค่านี้ยังอ่านได้
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { EVENT_TYPES } from '@/lib/flex';
import { writeAudit } from '@/lib/audit';
import { badRequest, notFound, ok, readJson, routeError } from '@/lib/json';

/**
 * GET — การผูกเหตุการณ์กับกลุ่มทั้งหมดของบริษัท
 *
 * หน้าตั้งค่าโหลดปลายทางทั้งสองช่องทางพร้อมกันฝั่งเบราว์เซอร์ (ดู ChannelManager)
 * จึงต้องอ่านการผูกของฝั่ง LINE ได้จาก API ด้วย ไม่ใช่รับมาจาก props ของหน้าอย่างเดียว
 */
export async function GET(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  try {
    const settings = await prisma.notificationSetting.findMany({
      where: await viewScope(session, 'notification.manage'),
      select: { id: true, eventType: true, lineGroupId: true, isEnabled: true },
    });
    return ok({ settings });
  } catch (err) {
    return routeError('[api/notifications/settings GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  const body = await readJson(request);
  const eventType = body?.eventType;
  const lineGroupId = body?.lineGroupId;

  if (!EVENT_TYPES.some((e) => e.key === eventType)) return badRequest('ไม่รู้จักเหตุการณ์นี้');
  if (!lineGroupId) return badRequest('กรุณาเลือกกลุ่ม');

  try {
    const group = await prisma.lineGroup.findFirst({
      where: { id: lineGroupId, companyId: session.companyId },
      select: { id: true, name: true },
    });
    if (!group) return notFound('ไม่พบกลุ่มนี้');

    const enabled = body.enabled !== false;

    const setting = await prisma.notificationSetting.upsert({
      where: {
        companyId_eventType_lineGroupId: {
          companyId: session.companyId,
          eventType,
          lineGroupId,
        },
      },
      create: { companyId: session.companyId, eventType, lineGroupId, isEnabled: enabled },
      update: { isEnabled: enabled },
      include: { lineGroup: { select: { name: true } } },
    });

    await writeAudit({
      session,
      action: 'notification.setting.update',
      entityType: 'notification_setting',
      entityId: setting.id,
      after: { eventType, group: group.name, enabled },
      request,
    });

    return ok({ setting });
  } catch (err) {
    return routeError('[api/notifications/settings POST]', err);
  }
}
