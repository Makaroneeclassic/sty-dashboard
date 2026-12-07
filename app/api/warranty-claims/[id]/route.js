/**
 * PATCH /api/warranty-claims/:id — { status?, staffNote? } อัปเดตเรื่องเคลมที่ลูกค้าแจ้งเข้ามา
 * คนที่แก้เอกสารขายได้ หรือพนักงานขายหน้าร้าน จัดการได้ (ร้านเล็ก คนหน้าร้านคือคนประสานเคลม)
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { can, scopeOf } from '@/lib/rbac';
import { CLAIM_STATUS } from '@/lib/warranty';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, forbidden, notFound, readJson, routeError, isUuid } from '@/lib/json';

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;
  // ดูได้ด้วย sales.view แต่แก้ต้องมีสิทธิ์แก้เอกสารขายหรือขายหน้าร้าน — ผู้ตรวจบัญชีมี sales.view แบบอ่านอย่างเดียว
  if (!can(session, 'sales.edit') && !can(session, 'pos.sell')) return forbidden('ไม่มีสิทธิ์อัปเดตเรื่องเคลม');
  const { id } = await params;
  if (!isUuid(id)) return notFound('ไม่พบเรื่องเคลมนี้');
  const body = await readJson(request);

  const data = {};
  if (body?.status !== undefined) {
    if (!CLAIM_STATUS[body.status]) return badRequest('สถานะไม่ถูกต้อง');
    data.status = body.status;
    data.handledById = session.sub;
    data.handledAt = new Date();
  }
  if (typeof body?.staffNote === 'string') data.staffNote = body.staffNote.trim().slice(0, 3000) || null;
  if (!Object.keys(data).length) return badRequest('ไม่มีอะไรให้บันทึก');

  try {
    const claim = await prisma.warrantyClaim.findUnique({ where: { id } });
    const allCompanies = scopeOf(session, 'sales.view') === 'all' || scopeOf(session, 'pos.sell') === 'all';
    if (!claim || (claim.companyId !== session.companyId && !allCompanies)) return notFound('ไม่พบเรื่องเคลมนี้');

    const updated = await prisma.warrantyClaim.update({ where: { id }, data });
    await writeAudit({
      session,
      action: 'warranty.claim.update',
      entityType: 'warranty_claim',
      entityId: id,
      before: { status: claim.status },
      after: { status: updated.status },
      companyId: claim.companyId,
      request,
    }).catch(() => {});
    return ok({ claim: { id: updated.id, status: updated.status, staffNote: updated.staffNote, handledAt: updated.handledAt } });
  } catch (err) {
    return routeError('[api/warranty-claims PATCH]', err);
  }
}
