/**
 * GET /api/van/trips/:id/history — ประวัติการรีวิวและการแก้รีวิวย้อนหลังของทริป
 *
 * อ่านจาก audit_logs ที่ route รีวิวเขียนไว้ (van.trip.review · van.trip.reviewEdit)
 * ไม่มีตารางแยก — บันทึกการใช้งานเก็บก่อน/หลังไว้ครบอยู่แล้ว และเป็นที่เดียวที่ผู้ตรวจสอบดู
 *
 * ใช้สิทธิ์ van.revenue เพราะในประวัติมีราคาที่เรียกเก็บ ต้นทุน และกำไร
 */

import { prisma } from '@/lib/db';
import { authorize, crossCompany } from '@/lib/session';
import { notFound, ok, routeError } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'van.revenue');
  if (response) return response;

  const { id } = await params;
  const tripId = Number(id);
  if (!Number.isInteger(tripId)) return notFound('ไม่พบทริปนี้');

  try {
    const trip = await prisma.vanTrip.findFirst({
      where: { id: tripId, ...(crossCompany(session, 'van.revenue') ? {} : { companyId: session.companyId }) },
      select: { id: true },
    });
    if (!trip) return notFound('ไม่พบทริปนี้');

    const rows = await prisma.auditLog.findMany({
      where: {
        entityType: 'van_trip',
        entityId: String(tripId),
        action: { in: ['van.trip.review', 'van.trip.reviewEdit'] },
      },
      select: {
        id: true,
        action: true,
        before: true,
        after: true,
        createdAt: true,
        actorEmail: true,
        user: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return ok({
      history: rows.map((r) => ({
        id: r.id,
        kind: r.action === 'van.trip.reviewEdit' ? 'edit' : 'review',
        at: r.createdAt,
        by: r.user?.fullName ?? r.actorEmail ?? 'ไม่ทราบชื่อ',
        reason: r.after?.reason ?? null,
        before: r.before ?? null,
        after: r.after ?? null,
      })),
    });
  } catch (err) {
    return routeError('[api/van/trips/:id/history GET]', err);
  }
}
