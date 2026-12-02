/**
 * GET /api/financial?months=12[&end=YYYY-MM] — ภาพรวมการเงินทั้งชุด (end = เดือนสุดท้ายของช่วง ใช้ดูทั้งปี)
 *
 * ใช้สิทธิ์ payroll.view เป็นเกณฑ์ เพราะรายงานนี้รวมยอดเงินเดือนของทั้งบริษัท
 * เข้าไปด้วย ใครเห็นรายงานนี้ก็อนุมานเงินเดือนรวมได้ จึงต้องใช้สิทธิ์ระดับเดียวกัน
 */

import { authorize } from '@/lib/session';
import { currentCompanyView } from '@/lib/company-filter';
import { financialOverview, normaliseMonthRange } from '@/lib/financial';
import { ok, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'payroll.view');
  if (response) return response;

  const sp = new URL(request.url).searchParams;
  const { months, end } = normaliseMonthRange({ months: sp.get('months') ?? 12, end: sp.get('end') });

  try {
    /**
     * ขอบเขตเดียวกับหน้า /financial — อ่านบริษัทที่เลือกไว้บนแถบบนสุดจากคุกกี้
     * ถ้าใช้ scope เพียว ๆ ตัวเลขจะเด้งกลับเป็นยอดรวมของเครือทันทีที่ผู้ใช้สลับช่วง
     * เดือน (หน้าเรียก API นี้ใหม่) ทั้งที่ตัวเลือกยังค้างอยู่ที่บริษัทเดียว
     *
     * งบแยกนิติบุคคลเฉพาะตอนที่ดูทั้งเครือ — เลือกบริษัทเดียวแล้วตารางจะเหลือแถว
     * เดียวซ้ำกับยอดรวม (financialOverview ตัดให้เองเมื่อมีบริษัทเดียวอยู่แล้ว)
     */
    const view = await currentCompanyView(session, 'payroll.view');

    const data = await financialOverview(view.where, {
      months,
      end,
      byCompany: view.companies.length > 1 && !view.companyId,
    });
    return ok(data);
  } catch (err) {
    return routeError('[api/financial GET]', err);
  }
}
