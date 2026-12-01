/**
 * POST /api/cron/calendar-reminders — ส่งการเตือนโน้ตส่วนตัวของทุกคน
 *
 * สำหรับตัวตั้งเวลาภายนอก ยิงมาทุก 5–15 นาที:
 *
 *   curl -X POST https://<host>/api/cron/calendar-reminders \
 *        -H "authorization: Bearer $CRON_SECRET"
 *
 * /api/cron/* อยู่นอกรั้ว session (ดู proxy.js) เพราะตัวตั้งเวลาไม่มีคุกกี้ —
 * จึงต้องตรวจ CRON_SECRET เองที่นี่ และปฏิเสธทันทีถ้ายังไม่ได้ตั้งค่าไว้
 * ไม่ใช่เปิดโล่งเมื่อไม่มีความลับ
 */

import { dispatchReminders } from '@/lib/calendar-reminders';
import { fail, ok, unauthorized, routeError } from '@/lib/json';

export async function POST(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return fail('ยังไม่ได้ตั้งค่า CRON_SECRET บนเซิร์ฟเวอร์', 503);

  const header = request.headers.get('authorization') ?? '';
  const provided = header.startsWith('Bearer ') ? header.slice(7) : request.headers.get('x-cron-secret');
  if (provided !== secret) return unauthorized();

  const dryRun = new URL(request.url).searchParams.get('dryRun') === '1';

  try {
    return ok(await dispatchReminders({ dryRun }));
  } catch (err) {
    return routeError('[api/cron/calendar-reminders POST]', err);
  }
}
