/**
 * PATCH  /api/venue/:id — แก้ข้อมูลสถานที่
 * DELETE /api/venue/:id — ลบสถานที่
 *
 * ลบจริงเฉพาะสถานที่ที่ยังไม่เคยมีการจอง — ที่เคยมีงานแล้วจะถูก "ปิดใช้งาน" แทน
 * เพราะการจองเก่าอ้างถึงสถานที่นี้อยู่ ถ้าลบทิ้งจริงรายงานรายได้ย้อนหลังจะเสีย
 * และคนอ่านจะไม่รู้ว่างานนั้นจัดที่ไหน
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'venue.manage');
  if (response) return response;

  const { id } = await params;

  try {
    const venue = await prisma.venue.findUnique({
      where: { id },
      include: { _count: { select: { bookings: true } } },
    });
    if (!venue) return notFound('ไม่พบสถานที่นี้');
    if (!ownsCompany(session, venue.companyId, 'venue.manage')) return forbidden();

    const used = venue._count.bookings > 0;

    if (used) {
      await prisma.venue.update({ where: { id }, data: { isActive: false } });
    } else {
      await prisma.venue.delete({ where: { id } });
    }

    await writeAudit({
      session,
      action: used ? 'venue.disable' : 'venue.delete',
      entityType: 'venue',
      entityId: id,
      before: { name: venue.name, bookings: venue._count.bookings },
      companyId: venue.companyId,
      request,
    });

    return ok({
      deleted: !used,
      message: used
        ? `${venue.name} มีการจอง ${venue._count.bookings} รายการ จึงถูกปิดใช้งานแทนการลบ — ประวัติการจองยังอยู่ครบ`
        : `ลบ ${venue.name} แล้ว`,
    });
  } catch (err) {
    return routeError('[api/venue/:id DELETE]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'venue.manage');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const venue = await prisma.venue.findUnique({ where: { id } });
    if (!venue) return notFound('ไม่พบสถานที่นี้');
    if (!ownsCompany(session, venue.companyId, 'venue.manage')) return forbidden();

    const data = {};
    if ('name' in body) {
      if (!body.name?.trim()) return badRequest('กรุณากรอกชื่อสถานที่');
      data.name = body.name.trim();
    }
    for (const key of ['description', 'address']) {
      if (key in body) data[key] = body[key]?.trim() || null;
    }
    for (const key of ['capacity', 'hourlyRate', 'dailyRate']) {
      if (key in body) data[key] = body[key] === '' || body[key] == null ? null : Number(body[key]);
    }
    if ('isActive' in body) data.isActive = Boolean(body.isActive);

    const updated = await prisma.venue.update({ where: { id }, data });

    await writeAudit({
      session,
      action: 'venue.update',
      entityType: 'venue',
      entityId: id,
      after: { name: updated.name, isActive: updated.isActive },
      companyId: venue.companyId,
      request,
    });

    return ok({ venue: updated });
  } catch (err) {
    return routeError('[api/venue/:id PATCH]', err);
  }
}
