/**
 * POST /api/uploads/photo — อัปโหลดรูปประกอบ (รูปพนักงาน · รูปสินค้า)
 *
 * รับไฟล์ผ่าน multipart แล้วคืน key กับ url เท่านั้น — ไม่ผูกกับแถวไหน
 * หน้าที่เรียกจะเอา key ไปบันทึกกับข้อมูลของตัวเองอีกที (PATCH พนักงาน,
 * POST รายการคลัง) วิธีนี้ทำให้ปุ่มอัปโหลดใช้ซ้ำได้ทุกหน้าโดยไม่ต้องมี route
 * ต่อหนึ่งชนิดข้อมูล
 *
 * สิทธิ์ที่ต้องมีขึ้นกับ purpose ตามตาราง PHOTO_PURPOSES — ผู้เรียกกำหนด path เองไม่ได้
 */

import { authorize } from '@/lib/session';
import { can } from '@/lib/rbac';
import { photoKey, photoUrl, validatePhotoFor, canUploadPhoto, PHOTO_PURPOSES } from '@/lib/photos';
import { putObject } from '@/lib/storage';
import { badRequest, created, forbidden, serverError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request);
  if (response) return response;

  let form;
  try {
    form = await request.formData();
  } catch {
    return badRequest('รูปแบบข้อมูลไม่ถูกต้อง');
  }

  const file = form.get('file');
  const purpose = String(form.get('purpose') ?? '');
  const spec = PHOTO_PURPOSES[purpose];

  if (!spec) return badRequest('ไม่รู้จักประเภทของรูปที่อัปโหลด');
  if (!canUploadPhoto(can, session, spec)) return forbidden();
  if (!file || typeof file === 'string') return badRequest('ไม่พบไฟล์ที่อัปโหลด');

  // อ่านไฟล์ก่อนตรวจ — บาง purpose (ลายเซ็น) ต้องดูขนาดภาพจริงในหัวไฟล์ ไม่ใช่แค่
  // ชนิดกับขนาดไฟล์ และยังไงก็ต้องอ่านทั้งก้อนเพื่อส่งขึ้นที่เก็บอยู่แล้ว
  let buffer;
  try {
    buffer = Buffer.from(await file.arrayBuffer());
  } catch {
    return badRequest('อ่านไฟล์ที่อัปโหลดไม่ได้');
  }

  const problem = validatePhotoFor(purpose, { mimeType: file.type, size: file.size, buffer });
  if (problem) return badRequest(problem);

  const key = photoKey({ companyId: session.companyId, purpose, filename: file.name });

  try {
    await putObject(key, buffer, file.type);
  } catch (err) {
    console.error('[api/uploads/photo]', err?.message);
    return serverError('อัปโหลดรูปไม่สำเร็จ');
  }

  return created({ key, url: photoUrl(key), name: file.name, size: file.size });
}

export const maxDuration = 60;
