/** /api/cron/* อยู่นอกรั้ว session (ดู proxy.js) — ตรวจ CRON_SECRET ที่นี่ · คืน Response เมื่อไม่ผ่าน */
import { fail, unauthorized } from './json.js';

export function cronGuard(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return fail('ยังไม่ได้ตั้งค่า CRON_SECRET บนเซิร์ฟเวอร์', 503);
  const header = request.headers.get('authorization') ?? '';
  const provided = header.startsWith('Bearer ') ? header.slice(7) : request.headers.get('x-cron-secret');
  return provided === secret ? null : unauthorized();
}
