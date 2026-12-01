/**
 * POST /api/cron/daily-digest — สรุปสิ่งที่ต้องตามประจำวัน ส่งเข้ากลุ่ม LINE
 *
 * ตั้งให้ยิงวันละครั้งตอนเช้า (เช่น 08:30 น.):
 *
 *   curl -X POST https://<host>/api/cron/daily-digest \
 *        -H "authorization: Bearer $CRON_SECRET"
 *
 * ?dryRun=1  ดูว่าจะส่งอะไรบ้างโดยไม่ส่งจริง
 * ?company=<uuid>  รันเฉพาะบริษัทเดียว (ใช้ตอนทดสอบ)
 *
 * /api/cron/* อยู่นอกรั้ว session (ดู proxy.js) จึงต้องตรวจ CRON_SECRET เองที่นี่
 * และปฏิเสธเมื่อยังไม่ได้ตั้งค่า ไม่ใช่เปิดโล่งเมื่อไม่มีความลับ
 */

import { runDailyDigest } from '@/lib/daily-digest';
import { isUuid } from '@/lib/json';
import { fail, ok, unauthorized, routeError } from '@/lib/json';

export async function POST(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return fail('ยังไม่ได้ตั้งค่า CRON_SECRET บนเซิร์ฟเวอร์', 503);

  const header = request.headers.get('authorization') ?? '';
  const provided = header.startsWith('Bearer ') ? header.slice(7) : request.headers.get('x-cron-secret');
  if (provided !== secret) return unauthorized();

  const { searchParams } = new URL(request.url);
  const company = searchParams.get('company');

  try {
    return ok(
      await runDailyDigest({
        dryRun: searchParams.get('dryRun') === '1',
        companyId: company && isUuid(company) ? company : null,
      })
    );
  } catch (err) {
    return routeError('[api/cron/daily-digest POST]', err);
  }
}

export const maxDuration = 60;
