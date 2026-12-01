/**
 * POST /api/cron/content-queue — ทำงานในคิว AI คอนเทนต์จนคิวว่างหรือครบ ~90 วินาที
 *
 * ตัวจัดเวลา (scripts/scheduler.mjs) เรียกทุกนาที — เป็นตัวรับประกันว่างานในคิวเดินต่อเสมอ
 * แม้ after() ของคำขอที่เข้าคิวจะหลุด (แอปรีสตาร์ต) · งานค้างคืนเข้าคิวเองใน claimNext
 */
import { drain } from '@/lib/content-queue';
import { cronGuard } from '@/lib/cron-auth';
import { ok, routeError } from '@/lib/json';

export const maxDuration = 300;

export async function POST(request) {
  const denied = cronGuard(request);
  if (denied) return denied;
  try {
    return ok(await drain({ budgetMs: 90_000 }));
  } catch (err) {
    return routeError('[api/cron/content-queue POST]', err);
  }
}
