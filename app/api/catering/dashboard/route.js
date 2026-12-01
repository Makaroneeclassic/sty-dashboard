/**
 * GET /api/catering/dashboard — KPI, Kanban, ของใกล้หมดอายุ, ของเสีย, แนวโน้ม
 *
 * รวมทุกตัวเลขของหน้าแรกหม้อโปรดไว้ในคำขอเดียว — หน้าจอนี้รีเฟรชทุก 30 วินาที
 * ตอนครัวทำงาน การยิงห้าคำขอแยกกันทุกรอบจึงเปลืองโดยไม่จำเป็น
 */

import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import {
  getCateringKpi,
  getKanban,
  getExpiryAlerts,
  getWasteSummary,
  getMonthlyTrend,
  getTopCustomers,
} from '@/lib/catering';
import { ok, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'catering.view');
  if (response) return response;

  const scope = await viewScope(session, 'catering.view');
  const companyIds = scope.companyId ? [scope.companyId] : undefined;

  try {
    const [kpi, kanban, expiring, waste, trend, customers] = await Promise.all([
      getCateringKpi(companyIds),
      getKanban(companyIds),
      getExpiryAlerts({ companyIds, days: 7, limit: 8 }),
      getWasteSummary({ companyIds, days: 30 }),
      getMonthlyTrend(companyIds, 6),
      getTopCustomers({ companyIds, limit: 5 }),
    ]);

    return ok({ kpi, kanban, expiring, waste, trend, customers });
  } catch (err) {
    return routeError('[api/catering/dashboard GET]', err);
  }
}
