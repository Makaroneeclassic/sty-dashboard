/**
 * GET /api/sales/:id/etax — ดาวน์โหลดไฟล์ e-Tax Invoice (XML) ของเอกสารใบนี้
 *
 * ไฟล์ที่ได้เป็น "ก่อนเซ็น" — ต้องเอาไปลงลายมือชื่อดิจิทัลด้วยใบรับรองของบริษัท
 * ผ่านเครื่องมือของผู้ให้บริการ e-Tax ก่อนนำส่งกรมสรรพากร (ดูเหตุผลใน lib/etax.js)
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { buildEtaxXml, canIssueEtax, etaxFileName } from '@/lib/etax';
import { writeAudit } from '@/lib/audit';
import { badRequest, notFound, forbidden, routeError } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'sales.issue');
  if (response) return response;

  const { id } = await params;

  try {
    const doc = await prisma.salesDocument.findUnique({
      where: { id },
      include: { items: { orderBy: { sortOrder: 'asc' } }, company: true },
    });
    if (!doc || doc.deletedAt) return notFound('ไม่พบเอกสารนี้');
    if (!ownsCompany(session, doc.companyId, 'sales.issue')) return forbidden();

    const check = canIssueEtax(doc, doc.company);
    if (!check.ok) return badRequest(check.reason);

    const xml = buildEtaxXml(doc, doc.company);
    const filename = etaxFileName(doc, doc.company);

    writeAudit({
      session,
      action: 'sales.etax.export',
      entityType: 'sales_document',
      entityId: doc.id,
      after: { docNumber: doc.docNumber, filename },
      companyId: doc.companyId,
      request,
    }).catch(() => {});

    return new Response(xml, {
      headers: {
        'content-type': 'application/xml; charset=utf-8',
        'content-disposition': `attachment; filename="${filename}"`,
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    return routeError('[api/sales/:id/etax GET]', err);
  }
}
