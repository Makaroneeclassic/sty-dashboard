/**
 * POST /api/content-ai/reports/:id/share { enabled, rotate? } — เปิด/ปิดลิงก์แชร์สาธารณะ
 * คืน { url } เมื่อเปิด · rotate = ออกลิงก์ใหม่ ลิงก์เดิมใช้ไม่ได้
 */
import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { enableShare, disableShare } from '@/lib/content-ai-share';
import { ok, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'content.ai');
  if (response) return response;
  const { id } = await params;
  const body = (await readJson(request)) ?? {};
  try {
    const r = await prisma.contentReport.findUnique({ where: { id } });
    if (!r) return notFound('ไม่พบรายงาน');
    if (!ownsCompany(session, r.companyId, 'content.ai')) return forbidden();
    if (r.status !== 'done') return badRequest('แชร์ได้เฉพาะรายงานที่สร้างเสร็จแล้ว');

    if (body.enabled === false) {
      await disableShare(r);
      await writeAudit({ session, action: 'content.report.share.disable', entityType: 'content_report', entityId: id, companyId: r.companyId, request });
      return ok({ url: null });
    }
    const url = await enableShare(r, { rotate: Boolean(body.rotate) });
    await writeAudit({ session, action: body.rotate ? 'content.report.share.rotate' : 'content.report.share.enable', entityType: 'content_report', entityId: id, companyId: r.companyId, request });
    return ok({ url });
  } catch (err) {
    return routeError('[api/content-ai/reports/:id/share POST]', err);
  }
}
