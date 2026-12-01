/**
 * GET /api/van/trend?months=12          — รายได้/กำไร/ค่าซ่อม รายเดือนตามช่วงที่เลือก
 * GET /api/van/trend?period=2026-08     — เจาะดูเดือนนั้นแบบรายวัน
 *
 * แยกเป็น API แทนที่จะส่งมาพร้อมหน้า เพราะช่วงเวลาที่ผู้ใช้อยากดูเปลี่ยนไปมาได้
 * และการดึงย้อนหลัง 24 เดือนมาทุกครั้งที่เปิดหน้ารถตู้เป็นการจ่ายล่วงหน้าให้กับ
 * สิ่งที่คนส่วนใหญ่ไม่ได้เปิดดู
 */

import { getSessionFromRequest } from '@/lib/session';
import { scopeOf, can } from '@/lib/rbac';
import { getMonthlyTrend, getMaintenanceTrend, getDailyBreakdown } from '@/lib/van';
import { badRequest, forbidden, ok, unauthorized, routeError } from '@/lib/json';

/** ช่วงเวลาที่เลือกได้ — กันไม่ให้ยิงขอย้อนหลังสิบปีจนฐานข้อมูลทำงานหนักโดยเปล่าประโยชน์ */
const ALLOWED_MONTHS = [3, 6, 12, 24];

export async function GET(request) {
  const session = await getSessionFromRequest(request);
  if (!session) return unauthorized();
  if (!can(session, 'van.view')) return forbidden();

  const { searchParams } = new URL(request.url);
  const companyIds = scopeOf(session, 'van.view') === 'all' ? undefined : session.companyId;

  try {
    const period = searchParams.get('period');
    if (period) {
      if (!/^\d{4}-\d{2}$/.test(period)) return badRequest('รูปแบบเดือนไม่ถูกต้อง (YYYY-MM)');
      return ok(await getDailyBreakdown(companyIds, period));
    }

    const requested = Number(searchParams.get('months')) || 6;
    const months = ALLOWED_MONTHS.includes(requested) ? requested : 6;

    const [trend, maintTrend] = await Promise.all([
      getMonthlyTrend(companyIds, months),
      getMaintenanceTrend(companyIds, months),
    ]);

    return ok({ months, trend, maintTrend });
  } catch (err) {
    return routeError('[api/van/trend GET]', err);
  }
}
