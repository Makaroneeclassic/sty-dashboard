/**
 * POST /api/cron/tiktok-content — รอบอัตโนมัติ 10:00 น.: เข้าคิวทุกหัวข้อที่เปิดสร้างอัตโนมัติ
 *
 * เรียกจากตัวจัดเวลา scripts/scheduler.mjs (pm2 app "office-cron") · ตอบทันทีหลังเข้าคิว
 * ตัวงานทำทีละงานผ่าน /api/cron/content-queue (ตัวจัดเวลาเรียกทุกนาที) และ after() ด้านล่าง
 * ยิงซ้ำในวันเดียวกันไม่เข้าคิวซ้ำ · ?company=<uuid> เฉพาะบริษัทเดียว (ทดสอบ)
 */
import { after } from 'next/server';
import { drain, enqueueDaily } from '@/lib/content-queue';
import { cronGuard } from '@/lib/cron-auth';
import { isUuid, ok, routeError } from '@/lib/json';

export const maxDuration = 900;

export async function POST(request) {
  const denied = cronGuard(request);
  if (denied) return denied;
  const company = new URL(request.url).searchParams.get('company');
  try {
    const res = await enqueueDaily({ companyId: company && isUuid(company) ? company : null });
    if (res.queued) after(() => drain({ budgetMs: 10 * 60_000 }).catch((err) => console.error('[cron/tiktok-content] drain', err)));
    return ok({ ...res, ranAt: new Date().toISOString() });
  } catch (err) {
    return routeError('[api/cron/tiktok-content POST]', err);
  }
}
