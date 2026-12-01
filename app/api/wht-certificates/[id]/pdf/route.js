/**
 * GET /api/wht-certificates/:id/pdf — 50 ทวิ บนฟอร์มทางการ (เปิดในแท็บ/บันทึก/พิมพ์)
 * วาดใหม่จากข้อมูลที่ตรึงไว้ทุกครั้ง — ไม่เก็บไฟล์ PDF ซ้ำซ้อน
 */
import { prisma } from '@/lib/db';
import { authorize, can, ownsCompany } from '@/lib/session';
import { renderWhtCertificatePdf } from '@/lib/wht-certificate-pdf';
import { whtAssets } from '@/lib/wht';
import { forbidden, notFound, routeError } from '@/lib/json';
import { whtPermission } from '../../_auth';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;
  const { id } = await params;
  try {
    const cert = await prisma.whtCertificate.findUnique({ where: { id } });
    if (!cert) return notFound('ไม่พบหนังสือรับรองนี้');
    const perm = can(session, 'wht.view') ? 'wht.view' : whtPermission(session, cert.direction);
    if (!perm || !ownsCompany(session, cert.companyId, perm)) return forbidden();

    const bytes = await renderWhtCertificatePdf(cert, await whtAssets(cert));
    const name = cert.bookNo ? `50ทวิ-${cert.bookNo}-${String(cert.runNo).padStart(4, '0')}.pdf` : `50ทวิ-ร่าง-${cert.payerName}.pdf`;
    return new Response(bytes, {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
        'cache-control': 'private, no-store',
      },
    });
  } catch (err) {
    return routeError('[api/wht-certificates/:id/pdf GET]', err);
  }
}
