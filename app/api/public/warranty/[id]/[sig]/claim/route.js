/**
 * POST /api/public/warranty/:id/:sig/claim — ลูกค้าแจ้งเคลมจากหน้ารับประกัน (ไม่ล็อกอิน)
 * multipart: name, phone, symptom, photos (ไม่บังคับ สูงสุด 4 รูป)
 *
 * บันทึกเข้าระบบเสมอ (หน้า /warranty-claims + ตัวเลขบนเมนู) แล้วแจ้งกลุ่ม LINE/Telegram
 * ที่ผูกเหตุการณ์ warranty_claim ไว้ — ไม่มีปลายทางก็ไม่เป็นไร เคลมยังอยู่ในระบบ
 *
 * หน้านี้เปิดสาธารณะ จึงจำกัดจำนวนครั้งต่อบิลต่อวัน ขนาดรูป และความยาวข้อความ
 */

import { prisma } from '@/lib/db';
import {
  verifyWarrantySig,
  hasWarrantyPage,
  MAX_CLAIM_PHOTOS,
  MAX_PHOTO_BYTES,
  WARRANTY_IMAGE_TYPES,
  CLAIMS_PER_DOC_PER_DAY,
} from '@/lib/warranty';
import { buildKey, putObject } from '@/lib/storage';
import { notify } from '@/lib/notify';
import { warrantyClaimFlex } from '@/lib/flex';
import { clientIp } from '@/lib/audit';
import { ok, badRequest, notFound, fail, routeError, isUuid } from '@/lib/json';

export async function POST(request, { params }) {
  const { id, sig } = await params;
  if (!isUuid(id) || !verifyWarrantySig(id, sig)) return notFound('ลิงก์ไม่ถูกต้อง');

  let form;
  try {
    form = await request.formData();
  } catch {
    return badRequest('ส่งข้อมูลมาไม่ถูกรูปแบบ');
  }
  const name = String(form.get('name') ?? '').trim().slice(0, 150);
  const phone = String(form.get('phone') ?? '').trim().slice(0, 50);
  const symptom = String(form.get('symptom') ?? '').trim().slice(0, 3000);
  if (!name) return badRequest('กรุณากรอกชื่อ');
  if (!/[0-9]{6,}/.test(phone.replace(/[\s-]/g, ''))) return badRequest('กรุณากรอกเบอร์โทรที่ติดต่อได้');
  if (symptom.length < 5) return badRequest('กรุณาอธิบายอาการที่พบ');

  const files = form.getAll('photos').filter((f) => f && typeof f === 'object' && f.size > 0);
  if (files.length > MAX_CLAIM_PHOTOS) return badRequest(`แนบรูปได้สูงสุด ${MAX_CLAIM_PHOTOS} รูป`);
  for (const f of files) {
    if (!WARRANTY_IMAGE_TYPES.includes((f.type || '').toLowerCase())) return badRequest('แนบได้เฉพาะไฟล์รูป');
    if (f.size > MAX_PHOTO_BYTES) return badRequest('รูปใหญ่เกิน 8 MB');
  }

  try {
    const doc = await prisma.salesDocument.findUnique({
      where: { id },
      select: { id: true, companyId: true, docType: true, status: true, docNumber: true, customerName: true, deletedAt: true },
    });
    if (!doc || doc.deletedAt || !hasWarrantyPage(doc)) return notFound('ไม่พบบิลนี้');

    const recent = await prisma.warrantyClaim.count({
      where: { documentId: id, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
    });
    if (recent >= CLAIMS_PER_DOC_PER_DAY) {
      return fail('แจ้งเคลมบิลนี้หลายครั้งแล้วในวันนี้ — ร้านได้รับเรื่องแล้ว กรุณารอการติดต่อกลับ หรือโทรหาร้านโดยตรง', 429);
    }

    const photos = [];
    for (const f of files) {
      const key = buildKey({ companyId: doc.companyId, category: 'warranty-claims', filename: f.name, contentType: f.type });
      await putObject(key, Buffer.from(await f.arrayBuffer()), f.type);
      photos.push({ key, name: String(f.name ?? '').slice(0, 255) });
    }

    const claim = await prisma.warrantyClaim.create({
      data: {
        companyId: doc.companyId,
        documentId: id,
        customerName: name,
        phone,
        symptom,
        photos: photos.length ? photos : undefined,
        ip: clientIp(request),
      },
    });

    // แจ้งเตือนเป็นงานเสริม — ส่งไม่ได้ต้องไม่ทำให้ลูกค้าเห็นว่าแจ้งเคลมไม่สำเร็จ
    notify(
      'warranty_claim',
      doc.companyId,
      warrantyClaimFlex({ claimId: claim.id, docNumber: doc.docNumber, customerName: name, phone, symptom, photos: photos.length }),
      { referenceType: 'warranty_claim', referenceId: claim.id }
    ).catch(() => {});

    return ok({ claimId: claim.id });
  } catch (err) {
    return routeError('[api/public/warranty claim]', err);
  }
}
