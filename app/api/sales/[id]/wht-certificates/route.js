/**
 * POST   /api/sales/:id/wht-certificates                 — แนบหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ)
 * DELETE /api/sales/:id/wht-certificates?certId=…        — เอาใบที่แนบผิดออก
 *
 * ลูกค้าที่หักภาษีไว้ต้องส่ง 50 ทวิ มาให้ — ใบนี้คือหลักฐานเดียวที่บริษัทใช้เครดิต
 * ภาษีถูกหักตอนยื่น ภ.ง.ด.50/51 จึงต้องเก็บคู่กับเอกสารขายใบนั้น และรวมไปในชุด
 * เอกสารของผู้ตรวจบัญชี (ดู lib/accounting.js)
 *
 * แนบได้ทุกเมื่อ แม้ใบจะรับเงินครบหรือออกใบเสร็จไปแล้ว — ใบ 50 ทวิ มักมาถึงทีหลัง
 */

import { prisma } from '@/lib/db';
import { authorize, crossCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { badRequest, created, forbidden, notFound, ok, readJson, routeError } from '@/lib/json';

function canSee(session, doc) {
  if (crossCompany(session, 'sales.view')) return true;
  return doc.companyId === session.companyId;
}

async function loadDocument(id) {
  return prisma.salesDocument.findUnique({
    where: { id },
    select: { id: true, companyId: true, docNumber: true, deletedAt: true },
  });
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'sales.issue');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  try {
    const doc = await loadDocument(id);
    if (!doc || doc.deletedAt) return notFound('ไม่พบเอกสารนี้');
    if (!canSee(session, doc)) return forbidden();

    const fileKey = String(body?.fileKey ?? '').trim();
    // ต้องเป็นไฟล์ที่อัปโหลดเข้าบริษัทของใบนี้ ไม่ใช่ key ที่พิมพ์มาเอง
    if (!fileKey || !fileKey.startsWith(`company/${doc.companyId}/`)) return badRequest('กรุณาแนบไฟล์หนังสือรับรอง');

    const certDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.certDate ?? '')) ? new Date(`${body.certDate}T00:00:00.000Z`) : null;
    const taxAmount = body?.taxAmount != null && body.taxAmount !== '' ? Number(body.taxAmount) : null;
    if (taxAmount != null && (!Number.isFinite(taxAmount) || taxAmount < 0)) return badRequest('ยอดภาษีที่ถูกหักไม่ถูกต้อง');

    const cert = await prisma.salesWhtCertificate.create({
      data: {
        companyId: doc.companyId,
        documentId: doc.id,
        fileKey,
        fileName: String(body?.fileName ?? '').trim().slice(0, 255) || null,
        certDate,
        taxAmount,
        uploadedById: session.sub,
      },
    });

    await writeAudit({
      session,
      action: 'sales.wht_certificate.attach',
      entityType: 'sales_document',
      entityId: doc.id,
      after: { docNumber: doc.docNumber, fileName: cert.fileName, taxAmount },
      companyId: doc.companyId,
      request,
    });

    return created({ certificate: cert });
  } catch (err) {
    return routeError('[api/sales/:id/wht-certificates POST]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'sales.issue');
  if (response) return response;

  const { id } = await params;
  const certId = new URL(request.url).searchParams.get('certId');
  if (!certId) return badRequest('ไม่พบรายการที่จะลบ');

  try {
    const doc = await loadDocument(id);
    if (!doc || doc.deletedAt) return notFound('ไม่พบเอกสารนี้');
    if (!canSee(session, doc)) return forbidden();

    const cert = await prisma.salesWhtCertificate.findFirst({ where: { id: certId, documentId: doc.id } });
    if (!cert) return notFound('ไม่พบหนังสือรับรองนี้');

    await prisma.salesWhtCertificate.delete({ where: { id: cert.id } });

    await writeAudit({
      session,
      action: 'sales.wht_certificate.delete',
      entityType: 'sales_document',
      entityId: doc.id,
      before: { docNumber: doc.docNumber, fileName: cert.fileName, fileKey: cert.fileKey },
      companyId: doc.companyId,
      request,
    });

    return ok({ deleted: true });
  } catch (err) {
    return routeError('[api/sales/:id/wht-certificates DELETE]', err);
  }
}
