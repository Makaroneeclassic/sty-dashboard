/**
 * POST /api/uploads/photo/target — ขอปลายทางอัปโหลดรูป (presigned URL)
 *
 * ทำไมต้องมี ทั้งที่ /api/uploads/photo รับไฟล์ตรง ๆ อยู่แล้ว:
 *
 * ปลายทางเดิมให้ไฟล์ไหลผ่านเซิร์ฟเวอร์ Next ซึ่งอยู่หลัง Cloudflare — คำขอ multipart
 * ถูกด่านหน้าปัดตกก่อนถึงแอป แล้วตอบกลับเป็นหน้า HTML ไม่ใช่ JSON เบราว์เซอร์จึง
 * โยน error ตอนแปลงคำตอบ และหน้าจอขึ้นแค่ "อัปโหลดรูปไม่สำเร็จ" โดยไม่มีร่องรอย
 * อะไรในล็อกของแอปเลย (ผลจริง: ตั้งแต่เปิดระบบมา ไม่มีรูปพนักงาน โลโก้ หรือลายเซ็น
 * อัปโหลดสำเร็จเลยสักไฟล์ ขณะที่ใบเสร็จซึ่งใช้ทางนี้อยู่แล้วอัปได้ปกติ)
 *
 * ทางนี้ส่งแค่ข้อมูลไฟล์ (ชื่อ ชนิด ขนาด) เป็น JSON แล้วรับ URL ที่เซ็นแล้วกลับไป
 * ให้เบราว์เซอร์ PUT ตรงขึ้น R2 — ตัวไฟล์ไม่ผ่านเซิร์ฟเวอร์และไม่ผ่าน Cloudflare
 * เป็นรูปแบบเดียวกับที่ /api/files/target ใช้อยู่แล้วทั้งระบบ
 *
 * ตรวจสิทธิ์และชนิด/ขนาดไฟล์ที่นี่ก่อนออก URL ให้ — path ถูกกำหนดจากตาราง
 * PHOTO_PURPOSES ฝั่งเซิร์ฟเวอร์เสมอ ผู้เรียกระบุเองไม่ได้
 */

import { authorize } from '@/lib/session';
import { can } from '@/lib/rbac';
import { photoKey, photoUrl, validatePhotoFor, canUploadPhoto, PHOTO_PURPOSES } from '@/lib/photos';
import { presignR2, storageMode } from '@/lib/storage';
import { ok, badRequest, forbidden, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const body = await readJson(request);
  const purpose = String(body?.purpose ?? '');
  const spec = PHOTO_PURPOSES[purpose];

  if (!spec) return badRequest('ไม่รู้จักประเภทของรูปที่อัปโหลด');
  if (!canUploadPhoto(can, session, spec)) return forbidden();
  if (!body?.filename) return badRequest('ไม่พบชื่อไฟล์');

  /**
   * ตรวจชนิดและขนาดได้จาก metadata แต่ตรวจ "ขนาดภาพ" ไม่ได้ เพราะเซิร์ฟเวอร์ไม่เห็น
   * ตัวไฟล์ในเส้นทางนี้ — ฝั่งเบราว์เซอร์จึงตรวจสัดส่วนก่อนขอปลายทาง (ดู PhotoUpload)
   * เป็นการช่วยให้คนอัปโหลดรู้ตัวก่อน ไม่ใช่ด่านความปลอดภัย ส่วนด่านจริงที่กันของ
   * แปลกปลอมคือ key ที่เซิร์ฟเวอร์เป็นคนตั้ง และ isPhotoKey() ตอนบันทึกลงฐานข้อมูล
   */
  const problem = validatePhotoFor(purpose, {
    mimeType: String(body.contentType ?? ''),
    size: Number(body.size) || 1,
  });
  if (problem) return badRequest(problem);

  try {
    const key = photoKey({ companyId: session.companyId, purpose, filename: body.filename });

    if (storageMode() !== 'r2') {
      // โหมดพัฒนา (เก็บไฟล์ในเครื่อง) — ไม่มี presigned URL ให้ ใช้ปลายทางเดิมแทน
      return ok({ mode: 'local', key, url: photoUrl(key), uploadUrl: null });
    }

    return ok({
      mode: 'r2',
      key,
      url: photoUrl(key),
      method: 'PUT',
      uploadUrl: presignR2('PUT', key, { expiresIn: 900 }),
      headers: body.contentType ? { 'content-type': String(body.contentType) } : {},
      // เผื่อบัคเก็ตยังไม่ได้ตั้ง CORS ให้โดเมนนี้ — ส่งผ่านเซิร์ฟเวอร์เราแทน
      // (ดู lib/upload-client.js) ทางนี้ยังต้องผ่าน Cloudflare จึงเป็นทางสำรองเท่านั้น
      fallbackUrl: `/api/files/upload?key=${encodeURIComponent(key)}`,
    });
  } catch (err) {
    return routeError('[api/uploads/photo/target POST]', err);
  }
}
