/**
 * GET /api/sales/:id/history — ประวัติการเปลี่ยนแปลงของเอกสารหนึ่งใบ
 *
 * อ่านจาก audit_logs โดยตรง ไม่มีตารางประวัติแยก — ทุกการกระทำที่เปลี่ยนสถานะ
 * เอกสารเขียน audit อยู่แล้ว การมีตารางที่สองไว้เล่าเรื่องเดียวกันมีแต่จะเพี้ยนกัน
 *
 * แถว sales.update เก็บภาพนิ่งก่อน/หลังไว้เต็ม จึงกางเป็นรายการช่องที่เปลี่ยนได้
 * (ดู buildHistory ใน lib/sales-edit.js)
 */

import { prisma } from '@/lib/db';
import { authorize, crossCompany } from '@/lib/session';
import { buildHistory } from '@/lib/sales-edit';
import { ok, notFound, forbidden, routeError, isUuid } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'sales.view');
  if (response) return response;

  const { id } = await params;
  if (!isUuid(id)) return notFound('ไม่พบเอกสารนี้');

  try {
    const doc = await prisma.salesDocument.findUnique({
      where: { id },
      select: { id: true, companyId: true, deletedAt: true },
    });
    if (!doc || doc.deletedAt) return notFound('ไม่พบเอกสารนี้');

    if (!crossCompany(session, 'sales.view') && doc.companyId !== session.companyId) {
      return forbidden();
    }

    const rows = await prisma.auditLog.findMany({
      where: { entityType: 'sales_document', entityId: id },
      include: { user: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return ok({ history: buildHistory(rows) });
  } catch (err) {
    return routeError('[api/sales/:id/history]', err);
  }
}
