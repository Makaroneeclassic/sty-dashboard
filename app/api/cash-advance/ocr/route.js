/**
 * POST /api/cash-advance/ocr — อ่านยอดเงินและวันที่จากรูปบิลด้วย AI
 *
 * รับรูปเป็น body ตรง ๆ (ไม่ใช่ JSON) เพื่อไม่ต้องแปลงเป็น base64 สองรอบ
 * ส่ง content-type ของรูปมาด้วยตาม header ปกติ
 *
 * ค่าที่ได้เป็น **ค่าตั้งต้นให้คนตรวจ** ไม่ใช่ตัวเลขสุดท้าย — ฟอร์มจะเติมให้อัตโนมัติ
 * แต่ผู้ใช้ยังแก้ได้และต้องกดยืนยันเอง บิลที่ถ่ายเบลอหรือมีหลายยอดอ่านผิดได้เสมอ
 */

import { authorize } from '@/lib/session';
import { readReceipt } from '@/lib/ai/ocr';
import { ok, badRequest, fail, routeError } from '@/lib/json';

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
const MAX_MB = 10;

export async function POST(request) {
  const { session, response } = await authorize(request, 'advance.create');
  if (response) return response;

  const mimeType = (request.headers.get('content-type') ?? '').split(';')[0].trim();
  if (!ALLOWED.includes(mimeType)) {
    return badRequest('รองรับเฉพาะรูปภาพ (JPEG, PNG, WebP, HEIC) — ถ้าเป็น PDF กรุณากรอกเอง');
  }

  try {
    const buffer = Buffer.from(await request.arrayBuffer());
    if (buffer.byteLength === 0) return badRequest('ไม่พบไฟล์รูป');
    if (buffer.byteLength > MAX_MB * 1024 * 1024) {
      return badRequest(`รูปใหญ่เกิน ${MAX_MB} MB — ลองถ่ายใหม่ด้วยความละเอียดต่ำลง`);
    }

    const result = await readReceipt(buffer, mimeType);
    if (result.error) {
      // อ่านไม่ได้ไม่ใช่ความผิดของผู้ใช้และไม่ใช่ระบบพัง — เป็นข้อจำกัดของบริการภายนอก
      // 502 บอกหน้าจอว่า "ให้กรอกเองได้เลย" แทนที่จะให้ผู้ใช้ลองซ้ำไปเรื่อย ๆ
      return fail(result.error, 502);
    }

    return ok({ result, session: { by: session.name } });
  } catch (err) {
    return routeError('[api/cash-advance/ocr POST]', err);
  }
}

export const maxDuration = 60;
