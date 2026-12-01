/**
 * PATCH /api/wht-certificates/:id { action: 'void', reason } — ยกเลิกใบ (เลขที่ไม่ถูกนำกลับมาใช้)
 * ค่าคอมที่ผูกกับใบนี้กลับไปเป็น "ยังไม่ออก 50 ทวิ" ออกใบใหม่ได้
 */
import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';
import { canIssueFor } from '../_auth';

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;
  const { id } = await params;
  const body = (await readJson(request)) ?? {};
  if (body.action !== 'void') return badRequest('การกระทำไม่ถูกต้อง');
  const reason = String(body.reason ?? '').trim();
  if (!reason) return badRequest('กรุณาระบุเหตุผลที่ยกเลิก');

  try {
    const cert = await prisma.whtCertificate.findUnique({ where: { id } });
    if (!cert) return notFound('ไม่พบหนังสือรับรองนี้');
    if (!canIssueFor(session, cert.direction, cert.companyId)) return forbidden();
    if (cert.status === 'void') return badRequest('ใบนี้ถูกยกเลิกไปแล้ว');

    await prisma.$transaction([
      prisma.whtCertificate.update({ where: { id }, data: { status: 'void', voidReason: reason.slice(0, 2000) } }),
      prisma.salesCommission.updateMany({ where: { whtCertificateId: id }, data: { whtCertificateId: null } }),
    ]);
    await writeAudit({
      session,
      action: 'wht.void',
      entityType: 'wht_certificate',
      entityId: id,
      before: { bookNo: cert.bookNo, runNo: cert.runNo },
      after: { reason },
      companyId: cert.companyId,
      request,
    });
    return ok({ voided: true });
  } catch (err) {
    return routeError('[api/wht-certificates/:id PATCH]', err);
  }
}
