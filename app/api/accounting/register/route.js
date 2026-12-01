/**
 * GET /api/accounting/register?cat=sales&month=YYYY-MM | from=&to=
 *
 * ทะเบียนของหมวดเดียวเป็น CSV — ไฟล์เดียวกับที่อยู่ใน ZIP แต่ไม่ต้องรอโหลดไฟล์แนบ
 * ผู้ตรวจส่วนใหญ่เปิดทะเบียนใน Excel ก่อน แล้วค่อยดึงไฟล์แนบเฉพาะที่สงสัย
 */

import { authorize } from '@/lib/session';
import { toCsv, csvResponse } from '@/lib/csv';
import { writeAudit } from '@/lib/audit';
import { badRequest, forbidden, routeError } from '@/lib/json';
import { parseAccountingRange, ACCOUNTING_CATEGORIES } from '@/lib/accounting-shared';
import { allowedCategories, loadAccounting, registers } from '@/lib/accounting';

export async function GET(request) {
  const { session, response } = await authorize(request, 'accounting.view');
  if (response) return response;

  const sp = new URL(request.url).searchParams;
  const cat = sp.get('cat') ?? '';
  const meta = ACCOUNTING_CATEGORIES.find((c) => c.key === cat);
  if (!meta || cat === 'payee_ids') return badRequest('ไม่รู้จักหมวดนี้');
  if (!allowedCategories(session).some((c) => c.key === cat)) return forbidden();

  try {
    const range = parseAccountingRange(sp);
    const data = await loadAccounting(session, range, [cat]);
    const reg = registers(data).find((r) => r.category === cat);
    if (!reg) return badRequest('ไม่มีข้อมูลหมวดนี้');

    await writeAudit({
      session,
      action: 'data.export',
      entityType: 'export',
      after: { type: `accounting.${cat}`, rows: reg.rows.length, range: `${range.from}..${range.to}` },
      request,
    }).catch(() => {});

    const label = range.mode === 'month' ? range.month : `${range.from}_${range.to}`;
    return csvResponse(toCsv(reg.rows, reg.columns), reg.name.replace(/\.csv$/, `-${label}.csv`));
  } catch (err) {
    return routeError('[api/accounting/register GET]', err);
  }
}
