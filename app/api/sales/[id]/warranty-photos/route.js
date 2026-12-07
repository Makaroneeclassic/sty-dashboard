/**
 * GET  /api/sales/:id/warranty-photos — รูปใบรับประกันของบิล + ลิงก์/QR หน้ารับประกัน
 * POST /api/sales/:id/warranty-photos — multipart: files (หลายไฟล์), itemId (ไม่บังคับ)
 *
 * พนักงานขายหน้าร้าน (pos.sell) แนบได้ด้วย ไม่ใช่เฉพาะคนที่แก้เอกสารขายได้ — คนที่ส่งของให้ลูกค้า
 * คือคนที่ถือใบรับประกันอยู่ในมือ ณ ตอนขาย
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { can } from '@/lib/rbac';
import { canAttachWarranty, warrantyDoc } from '@/lib/warranty-access';
import { buildKey, putObject, resolveDownloadUrl } from '@/lib/storage';
import {
  hasWarrantyPage,
  warrantyQr,
  MAX_WARRANTY_PHOTOS,
  MAX_PHOTO_BYTES,
  WARRANTY_IMAGE_TYPES,
} from '@/lib/warranty';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, forbidden, notFound, routeError, isUuid } from '@/lib/json';

const view = (p) => ({
  id: p.id,
  fileName: p.fileName,
  itemId: p.itemId,
  url: resolveDownloadUrl(p.storageKey),
  createdAt: p.createdAt,
});

export async function GET(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;
  if (!canAttachWarranty(session) && !can(session, 'sales.view')) return forbidden();
  const { id } = await params;
  try {
    const doc = await warrantyDoc(session, id);
    if (!doc) return notFound('ไม่พบบิลนี้');
    const photos = await prisma.salesWarrantyPhoto.findMany({ where: { documentId: id }, orderBy: { createdAt: 'asc' } });
    const qr = await warrantyQr(doc);
    return ok({ photos: photos.map(view), page: qr, canEdit: canAttachWarranty(session), eligible: hasWarrantyPage(doc) });
  } catch (err) {
    return routeError('[api/sales/:id/warranty-photos GET]', err);
  }
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;
  if (!canAttachWarranty(session)) return forbidden('ไม่มีสิทธิ์แนบใบรับประกัน');
  const { id } = await params;

  let form;
  try {
    form = await request.formData();
  } catch {
    return badRequest('ส่งไฟล์มาไม่ถูกรูปแบบ');
  }
  const files = form.getAll('files').filter((f) => f && typeof f === 'object' && f.size > 0);
  if (files.length === 0) return badRequest('เลือกรูปอย่างน้อย 1 รูป');

  try {
    const doc = await warrantyDoc(session, id);
    if (!doc) return notFound('ไม่พบบิลนี้');
    if (!hasWarrantyPage(doc)) return badRequest('แนบใบรับประกันได้เฉพาะบิลขายที่ออกแล้ว (ไม่ใช่ใบเสนอราคา ร่าง หรือบิลที่ยกเลิก)');

    const existing = await prisma.salesWarrantyPhoto.count({ where: { documentId: id } });
    if (existing + files.length > MAX_WARRANTY_PHOTOS) {
      return badRequest(`แนบได้สูงสุด ${MAX_WARRANTY_PHOTOS} รูปต่อบิล (มีอยู่แล้ว ${existing} รูป)`);
    }

    // รูปของรายการไหน — ต้องเป็นรายการในบิลนี้จริง ไม่งั้นถือว่าเป็นของทั้งบิล
    let itemId = String(form.get('itemId') ?? '');
    if (itemId) {
      const item = isUuid(itemId)
        ? await prisma.salesDocumentItem.findFirst({ where: { id: itemId, documentId: id }, select: { id: true } })
        : null;
      itemId = item?.id ?? '';
    }

    for (const f of files) {
      const type = (f.type || '').toLowerCase();
      if (!WARRANTY_IMAGE_TYPES.includes(type)) return badRequest(`"${f.name}" ไม่ใช่ไฟล์รูป (รับ JPG PNG WEBP HEIC)`);
      if (f.size > MAX_PHOTO_BYTES) return badRequest(`"${f.name}" ใหญ่เกิน 8 MB`);
    }

    const rows = [];
    for (const f of files) {
      const key = buildKey({ companyId: doc.companyId, category: 'warranty', filename: f.name, contentType: f.type });
      await putObject(key, Buffer.from(await f.arrayBuffer()), f.type);
      rows.push(
        await prisma.salesWarrantyPhoto.create({
          data: {
            companyId: doc.companyId,
            documentId: id,
            storageKey: key,
            fileName: String(f.name ?? '').slice(0, 255) || null,
            itemId: itemId || null,
            createdById: session.sub,
          },
        })
      );
    }

    await writeAudit({
      session,
      action: 'sales.warranty.attach',
      entityType: 'sales_document',
      entityId: id,
      after: { docNumber: doc.docNumber, photos: rows.length },
      companyId: doc.companyId,
      request,
    }).catch(() => {});

    return created({ photos: rows.map(view) });
  } catch (err) {
    return routeError('[api/sales/:id/warranty-photos POST]', err);
  }
}
