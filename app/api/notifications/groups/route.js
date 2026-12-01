/**
 * GET    /api/notifications/groups — กลุ่ม LINE ทั้งหมดของบริษัท
 * POST   /api/notifications/groups — เพิ่มกลุ่มใหม่
 * PATCH  /api/notifications/groups — แก้ไข / เปิด-ปิด (ส่ง id มาใน body)
 * DELETE /api/notifications/groups?id=… — ลบกลุ่ม
 *
 * แต่ละกลุ่มมี token ของตัวเองได้ (`channelToken`) — บริษัทที่มี LINE OA หลายตัว
 * จึงส่งเข้าคนละ OA ได้ ถ้าเว้นว่างจะใช้ token ระดับระบบจากหน้าตั้งค่า
 *
 * token ถูกเข้ารหัส AES-256-GCM ก่อนบันทึก และไม่เคยถูกส่งกลับออกไปเป็นค่าเต็ม —
 * หน้าจอเห็นแค่ว่า "ตั้งไว้แล้วหรือยัง"
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { encrypt } from '@/lib/crypto';
import { writeAudit } from '@/lib/audit';
import { badRequest, conflict, created, noContent, notFound, ok, readJson, routeError } from '@/lib/json';

/** Group ID ของ LINE ขึ้นต้นด้วย C (กลุ่ม) หรือ R (ห้องแชท) หรือ U (แชทเดี่ยว) */
const GROUP_ID_PATTERN = /^[CRU][0-9a-f]{32}$/i;

export async function GET(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  try {
    const groups = await prisma.lineGroup.findMany({
      where: await viewScope(session, 'notification.manage'),
      orderBy: { name: 'asc' },
      include: { _count: { select: { settings: true } } },
    });

    return ok({
      groups: groups.map(({ channelToken, ...g }) => ({
        ...g,
        hasOwnToken: Boolean(channelToken),
        boundEvents: g._count.settings,
      })),
    });
  } catch (err) {
    return routeError('[api/notifications/groups GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  const body = await readJson(request);
  const problem = validate(body);
  if (problem) return badRequest(problem);

  try {
    const group = await prisma.lineGroup.create({
      data: {
        companyId: session.companyId,
        name: body.name.trim(),
        lineGroupId: body.lineGroupId.trim(),
        channelToken: body.channelToken?.trim() ? encrypt(body.channelToken.trim()) : null,
        isActive: body.isActive !== false,
      },
    });

    await writeAudit({
      session,
      action: 'notification.group.create',
      entityType: 'line_group',
      entityId: group.id,
      // ไม่บันทึก token ลง audit
      after: { name: group.name, hasOwnToken: Boolean(group.channelToken) },
      request,
    });

    const { channelToken, ...safe } = group;
    return created({ group: { ...safe, hasOwnToken: Boolean(channelToken) } });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('Group ID นี้ถูกเพิ่มไว้แล้ว');
    return routeError('[api/notifications/groups POST]', err);
  }
}

export async function PATCH(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  const body = await readJson(request);
  if (!body?.id) return badRequest('ไม่พบกลุ่มที่จะแก้ไข');

  try {
    const current = await prisma.lineGroup.findFirst({
      where: { id: body.id, companyId: session.companyId },
    });
    if (!current) return notFound('ไม่พบกลุ่มนี้');

    const data = {};
    if ('name' in body) {
      if (!body.name?.trim()) return badRequest('กรุณาตั้งชื่อกลุ่ม');
      data.name = body.name.trim();
    }
    if ('lineGroupId' in body) {
      if (!GROUP_ID_PATTERN.test(String(body.lineGroupId ?? '').trim())) {
        return badRequest('Group ID ไม่ถูกต้อง — ต้องขึ้นต้นด้วย C, R หรือ U ตามด้วยเลขฐานสิบหก 32 ตัว');
      }
      data.lineGroupId = body.lineGroupId.trim();
    }
    // ส่ง channelToken เป็นสตริงว่าง = ล้าง token ของกลุ่ม กลับไปใช้ token ระดับระบบ
    if ('channelToken' in body) {
      data.channelToken = body.channelToken?.trim() ? encrypt(body.channelToken.trim()) : null;
    }
    if (typeof body.isActive === 'boolean') data.isActive = body.isActive;

    if (Object.keys(data).length === 0) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

    const group = await prisma.lineGroup.update({ where: { id: body.id }, data });

    await writeAudit({
      session,
      action: 'notification.group.update',
      entityType: 'line_group',
      entityId: group.id,
      after: { fields: Object.keys(data), name: group.name },
      request,
    });

    const { channelToken, ...safe } = group;
    return ok({ group: { ...safe, hasOwnToken: Boolean(channelToken) } });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('Group ID นี้ถูกเพิ่มไว้แล้ว');
    return routeError('[api/notifications/groups PATCH]', err);
  }
}

export async function DELETE(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  const id = new URL(request.url).searchParams.get('id');
  if (!id) return badRequest('ไม่พบกลุ่มที่จะลบ');

  try {
    const deleted = await prisma.lineGroup.deleteMany({ where: { id, companyId: session.companyId } });
    if (deleted.count === 0) return notFound('ไม่พบกลุ่มนี้');

    await writeAudit({
      session,
      action: 'notification.group.delete',
      entityType: 'line_group',
      entityId: id,
      request,
    });

    return noContent();
  } catch (err) {
    return routeError('[api/notifications/groups DELETE]', err);
  }
}

function validate(body) {
  if (!body?.name?.trim()) return 'กรุณาตั้งชื่อกลุ่ม';
  if (!GROUP_ID_PATTERN.test(String(body?.lineGroupId ?? '').trim())) {
    return 'Group ID ไม่ถูกต้อง — ต้องขึ้นต้นด้วย C, R หรือ U ตามด้วยเลขฐานสิบหก 32 ตัว';
  }
  return null;
}
