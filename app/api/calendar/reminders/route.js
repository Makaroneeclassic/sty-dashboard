/**
 * POST /api/calendar/reminders — ส่งการเตือนโน้ตของ "ตัวเอง" ที่ถึงเวลาแล้ว
 *
 * หน้าปฏิทินเรียกตอนเปิดหน้า ทำให้ระบบใช้งานได้แม้ยังไม่ได้ตั้ง cron —
 * เปิดปฏิทินเมื่อไหร่ การเตือนที่ค้างก็ถูกส่งตอนนั้น
 *
 * จำกัดที่โน้ตของผู้เรียกเสมอ ส่วนการส่งของทุกคนอยู่ที่ /api/cron/calendar-reminders
 * ซึ่งต้องมี CRON_SECRET — ไม่ให้ผู้ใช้คนเดียวสั่งยิงการเตือนของคนทั้งบริษัทได้
 */

import { authorize } from '@/lib/session';
import { dispatchReminders } from '@/lib/calendar-reminders';
import { ok, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'calendar.view');
  if (response) return response;

  const dryRun = new URL(request.url).searchParams.get('dryRun') === '1';

  try {
    return ok(await dispatchReminders({ userId: session.sub, dryRun }));
  } catch (err) {
    return routeError('[api/calendar/reminders POST]', err);
  }
}
