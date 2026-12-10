/**
 * GET  /api/purchases/:id/attachments — รูป/ไฟล์บิลตัวจริงของใบรับสินค้า
 * POST /api/purchases/:id/attachments — multipart: files (หลายไฟล์ · รูปหรือ PDF)
 *
 * แนบได้ตลอด แม้ใบจะจ่ายครบแล้ว — บิลจริงมักตามมาทีหลังของ และฝ่ายบัญชีต้องเก็บให้ครบ
 * ใบที่ยกเลิกแล้วแนบเพิ่มไม่ได้ (ไม่มีอะไรต้องพิสูจน์แล้ว)
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { can } from '@/lib/rbac';
import { buildKey, putObject, resolveDownloadUrl } from '@/lib/storage';
import { MAX_BILL_FILES, billFileProblem } from '@/lib/purchase-attachments';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, forbidden, notFound, routeError, isUuid } from '@/lib/json';

const attachmentView = (a) => ({
  id: a.id,
  fileName: a.fileName,
  mimeType: a.mimeType,
  sizeBytes: a.sizeBytes,
  url: resolveDownloadUrl(a.storageKey),
  createdAt: a.createdAt,
});

async function loadDoc(session, id) {
  if (!isUuid(id)) return null;
  return prisma.purchaseDocument.findFirst({
    where: { id, companyId: session.companyId },
    select: { id: true, companyId: true, docNumber: true, status: true },
  });
}

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'receiving.view');
  if (response) return response;
  const { id } = await params;
  try {
    const doc = await loadDoc(session, id);
    if (!doc) return notFound('ไม่พบเอกสารนี้');
    const rows = await prisma.purchaseAttachment.findMany({ where: { documentId: id }, orderBy: { createdAt: 'asc' } });
    return ok({
      attachments: rows.map(attachmentView),
      canEdit: can(session, 'receiving.manage') && doc.status !== 'cancelled',
    });
  } catch (err) {
    return routeError('[api/purchases/:id/attachments GET]', err);
  }
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'receiving.manage');
  if (response) return response;
  const { id } = await params;

  let form;
  try {
    form = await request.formData();
  } catch {
    return badRequest('ส่งไฟล์มาไม่ถูกรูปแบบ');
  }
  const files = form.getAll('files').filter((f) => f && typeof f === 'object' && f.size > 0);
  if (files.length === 0) return badRequest('เลือกรูปหรือไฟล์อย่างน้อย 1 ไฟล์');

  try {
    const doc = await loadDoc(session, id);
    if (!doc) return notFound('ไม่พบเอกสารนี้');
    if (doc.status === 'cancelled') return badRequest('ใบรับสินค้านี้ถูกยกเลิกแล้ว');

    const existing = await prisma.purchaseAttachment.count({ where: { documentId: id } });
    if (existing + files.length > MAX_BILL_FILES) {
      return badRequest(`แนบได้สูงสุด ${MAX_BILL_FILES} ไฟล์ต่อใบ (มีอยู่แล้ว ${existing} ไฟล์)`);
    }
    for (const f of files) {
      const problem = billFileProblem(f);
      if (problem) return badRequest(problem);
    }

    const rows = [];
    for (const f of files) {
      const key = buildKey({ companyId: doc.companyId, category: 'purchase-bills', filename: f.name, contentType: f.type });
      await putObject(key, Buffer.from(await f.arrayBuffer()), f.type);
      rows.push(
        await prisma.purchaseAttachment.create({
          data: {
            companyId: doc.companyId,
            documentId: id,
            storageKey: key,
            fileName: String(f.name ?? '').slice(0, 255) || null,
            mimeType: String(f.type ?? '').slice(0, 100) || null,
            sizeBytes: Number(f.size) || null,
            createdById: session.sub,
          },
        })
      );
    }

    await writeAudit({
      session,
      action: 'purchase.attach',
      entityType: 'purchase_document',
      entityId: id,
      after: { docNumber: doc.docNumber, files: rows.length },
      companyId: doc.companyId,
      request,
    }).catch(() => {});

    return created({ attachments: rows.map(attachmentView) });
  } catch (err) {
    return routeError('[api/purchases/:id/attachments POST]', err);
  }
}
