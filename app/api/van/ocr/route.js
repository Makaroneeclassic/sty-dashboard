/**
 * POST /api/van/ocr — อ่านเลขไมล์จากรูปหน้าปัดรถด้วย AI
 *
 * รับรูปเป็น body ตรง ๆ เหมือน /api/cash-advance/ocr เพื่อไม่ต้องแปลง base64 สองรอบ
 *
 * เลขที่ได้เป็น **ค่าตั้งต้นให้คนยืนยัน** — ฟอร์มเติมให้อัตโนมัติแต่คนขับแก้ได้เสมอ
 * และค่าที่ AI อ่านได้ถูกเก็บแยกช่องกับค่าที่คนยืนยัน (startMileageOcr / startMileage)
 * เพื่อให้ย้อนดูได้ว่าเคยอ่านผิดตรงไหน
 */

import { authorize } from '@/lib/session';
import { readOdometer } from '@/lib/ai/ocr';
import { ok, badRequest, fail, routeError } from '@/lib/json';

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
const MAX_MB = 10;

export async function POST(request) {
  const { session, response } = await authorize(request, 'van.manage');
  if (response) return response;

  const mimeType = (request.headers.get('content-type') ?? '').split(';')[0].trim();
  if (!ALLOWED.includes(mimeType)) {
    return badRequest('รองรับเฉพาะรูปภาพ (JPEG, PNG, WebP, HEIC)');
  }

  try {
    const buffer = Buffer.from(await request.arrayBuffer());
    if (buffer.byteLength === 0) return badRequest('ไม่พบไฟล์รูป');
    if (buffer.byteLength > MAX_MB * 1024 * 1024) {
      return badRequest(`รูปใหญ่เกิน ${MAX_MB} MB — ถ่ายใหม่ด้วยความละเอียดต่ำลง`);
    }

    const result = await readOdometer(buffer, mimeType);
    if (result.error) {
      // อ่านไม่ได้ไม่ใช่ความผิดของผู้ใช้และไม่ใช่ระบบพัง — 502 บอกหน้าจอว่าให้กรอกเองได้เลย
      return fail(result.error, 502);
    }

    return ok({ result, by: session.name });
  } catch (err) {
    return routeError('[api/van/ocr POST]', err);
  }
}

export const maxDuration = 60;
