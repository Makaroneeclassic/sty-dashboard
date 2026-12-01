/**
 * POST /api/files/target — ขอปลายทางอัปโหลดไฟล์
 *
 * คืน { mode, key, method, uploadUrl, headers } ให้เบราว์เซอร์อัปโหลดตรงไปยัง
 * Cloudflare R2 ด้วย presigned URL (โหมด production) หรือส่งมาที่ /api/files/upload
 * (โหมดพัฒนา) — ไฟล์จึงไม่ไหลผ่าน Node เมื่อใช้ R2
 *
 * ปลายทางกลาง ใช้ได้ทั้งเอกสารพนักงาน เอกสารทั่วไป และไฟล์แนบใบขอซื้อ
 * (วิดีโอมีปลายทางของตัวเองที่ /api/videos?target=1 เพราะต้องเช็คสิทธิ์ฝ่ายตัดต่อ)
 */

import { authorize } from '@/lib/session';
import { prisma } from '@/lib/db';
import { isUuid } from '@/lib/json';
import { createUploadTarget, MAX_DOCUMENT_MB } from '@/lib/storage';
import { ok, badRequest, readJson, serverError } from '@/lib/json';

/** หมวดที่อนุญาต — กันไม่ให้ยัด path แปลก ๆ เข้ามาทาง category */
const ALLOWED_CATEGORIES = [
  'employee',   // เอกสารส่วนตัวพนักงาน
  'contract',   // สัญญาจ้าง
  'medical',    // ใบรับรองแพทย์
  'receipt',    // ใบเสร็จประกอบการเบิก
  'purchase',   // ใบเสนอราคาจากผู้ขาย
  'general',
];

export async function POST(request) {
  const { session, response } = await authorize(request, 'document.upload');
  if (response) return response;

  const body = await readJson(request);
  if (!body?.filename) return badRequest('ไม่พบชื่อไฟล์');

  const category = ALLOWED_CATEGORIES.includes(body.category) ? body.category : 'general';

  try {
    /**
     * เก็บไฟล์ไว้ใต้บริษัทเจ้าของเอกสาร ไม่ใช่บริษัทของคนอัปโหลด
     *
     * ใบเบิก/เงินทดรอง/ใบขอซื้อขอในนามบริษัทอื่นในเครือได้ — ไฟล์ที่อยู่ใต้บริษัทของผู้ขอ
     * ผู้อนุมัติของบริษัทเจ้าของใบจะเปิดไม่ได้ (ด่านใน /api/files ตรวจตามโฟลเดอร์บริษัท)
     * รับเฉพาะบริษัทที่เปิดใช้งานอยู่ในเครือ ไม่งั้นถอยไปบริษัทของผู้อัปโหลดตามเดิม
     */
    let companyId = session.companyId;
    if (isUuid(body.companyId ?? '') && body.companyId !== session.companyId) {
      const found = await prisma.company.findFirst({ where: { id: body.companyId, isActive: true }, select: { id: true } });
      if (found) companyId = found.id;
    }
    const target = createUploadTarget({
      companyId,
      category,
      filename: body.filename,
      contentType: body.contentType,
    });
    return ok({ ...target, maxSizeMb: MAX_DOCUMENT_MB });
  } catch (err) {
    console.error('[api/files/target]', err);
    return serverError('ขอปลายทางอัปโหลดไม่สำเร็จ');
  }
}
