/**
 * GET /api/tax-report?month=YYYY-MM&kind=sales|purchase — ดาวน์โหลดรายงานภาษีขาย/ซื้อเป็น CSV
 */

import { authorize } from '@/lib/session';
import { buildTaxReport, TAX_COLUMNS } from '@/lib/tax-report';
import { toCsv, csvResponse } from '@/lib/csv';
import { writeAudit } from '@/lib/audit';
import { routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'tax.report');
  if (response) return response;
  const { searchParams } = new URL(request.url);
  const kind = searchParams.get('kind') === 'purchase' ? 'purchase' : 'sales';
  try {
    const report = await buildTaxReport(session.companyId, searchParams.get('month'));
    const rows = (kind === 'sales' ? report.sales : report.purchases).map((r, i) => ({ ...r, no: i + 1 }));
    writeAudit({ session, action: 'data.export', entityType: 'export', after: { type: `tax-${kind}`, month: report.month, rows: rows.length }, request }).catch(() => {});
    return csvResponse(toCsv(rows, TAX_COLUMNS(kind)), `รายงานภาษี${kind === 'sales' ? 'ขาย' : 'ซื้อ'}-${report.month}.csv`);
  } catch (err) {
    return routeError('[api/tax-report GET]', err);
  }
}
