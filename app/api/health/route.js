/**
 * GET /api/health — ใช้ให้ Dokploy / load balancer ตรวจว่าแอปยังทำงานและต่อฐานข้อมูลได้
 * เปิดโดยไม่ต้องล็อกอิน (อยู่ในรายชื่อ public ของ proxy.js) และไม่คืนข้อมูลภายในใด ๆ
 */

import { prisma } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return Response.json({ ok: true, db: 'up' });
  } catch {
    return Response.json({ ok: false, db: 'down' }, { status: 503 });
  }
}
