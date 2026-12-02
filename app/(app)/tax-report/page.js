import Link from 'next/link';
import { getSession } from '@/lib/session';
import { buildTaxReport } from '@/lib/tax-report';
import { formatBaht } from '@/lib/thai';
import { PageHeader, Stat } from '@/components/ui';
import MonthPicker from '@/components/MonthPicker';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'รายงานภาษีซื้อ-ขาย' };

const d = (v) => (v ? new Date(v).toLocaleDateString('th-TH', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
const m = (n) => Number(n ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const branch = (b) => (b === '00000' ? 'สนญ.' : b ?? '');

export default async function TaxReportPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  const r = await buildTaxReport(session.companyId, sp.month);
  const monthLabel = new Date(`${r.month}-01T00:00:00Z`).toLocaleDateString('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <div className="space-y-5">
      <PageHeader
        title="รายงานภาษีซื้อ-ขาย"
        description={`ประกอบการยื่น ภ.พ.30 เดือน${monthLabel} — ตัวเลขจากยอดที่บันทึกบนเอกสาร ตรวจทานกับผู้ทำบัญชีก่อนยื่น`}
        actions={<MonthPicker value={r.month} />}
      />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="ภาษีขาย (ตามใบกำกับ)" value={formatBaht(r.totals.salesVat)} sub={`มูลค่า ${formatBaht(r.totals.salesBase, { decimals: 0 })}`} icon="ArrowUpRight" />
        <Stat label="ภาษีในใบเสร็จที่ไม่ได้ออกใบกำกับ" value={formatBaht(r.receipts.vat)} sub={`${r.receipts.count} ใบ · ยอดขาย ${formatBaht(r.receipts.total, { decimals: 0 })}`} icon="ReceiptText" tone="info" />
        <Stat label="ภาษีซื้อ" value={formatBaht(r.totals.purchaseVat)} sub={`มูลค่า ${formatBaht(r.totals.purchaseBase, { decimals: 0 })}`} icon="ArrowDownLeft" tone="violet" />
        <Stat
          label={r.totals.payable >= 0 ? 'ภาษีที่ต้องชำระ' : 'ภาษีชำระเกิน'}
          value={formatBaht(Math.abs(r.totals.payable))}
          sub="ขาย + ใบเสร็จ − ซื้อ"
          icon="Landmark"
          tone={r.totals.payable >= 0 ? 'warn' : 'ok'}
        />
      </div>

      <TaxTable
        title="รายงานภาษีขาย"
        kind="sales"
        month={r.month}
        rows={r.sales}
        base={r.totals.salesBase}
        vat={r.totals.salesVat}
        empty="ไม่มีใบกำกับภาษีขายในเดือนนี้"
        linkOf={(row) => `/sales/${row.id}`}
      />
      <TaxTable
        title="รายงานภาษีซื้อ"
        kind="purchase"
        month={r.month}
        rows={r.purchases}
        base={r.totals.purchaseBase}
        vat={r.totals.purchaseVat}
        empty="ไม่มีใบกำกับภาษีซื้อในเดือนนี้"
        linkOf={(row) => `/purchases/${row.id}`}
      />
      <p className="text-xs text-[var(--color-ink-muted)]">
        ภาษีซื้อนับตามวันที่ในใบกำกับภาษีของผู้ขาย (ถ้าไม่ได้กรอกใช้วันที่รับของ) · ใบลดหนี้แสดงเป็นยอดติดลบ · เอกสารที่ยกเลิกไม่นับ
      </p>
    </div>
  );
}

function TaxTable({ title, kind, month, rows, base, vat, empty, linkOf }) {
  return (
    <div className="card">
      <div className="card-header flex flex-wrap items-center justify-between gap-2">
        <h3 className="card-title">
          {title} ({rows.length} ใบ)
        </h3>
        <a href={`/api/tax-report?month=${month}&kind=${kind}`} className="btn btn-ghost btn-sm border border-[var(--color-line)]">
          ดาวน์โหลด CSV
        </a>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th className="w-12">#</th>
              <th>วันที่</th>
              <th>เลขที่ใบกำกับ</th>
              <th>{kind === 'sales' ? 'ผู้ซื้อ' : 'ผู้ขาย'}</th>
              <th className="hidden md:table-cell">เลขผู้เสียภาษี</th>
              <th className="text-end">มูลค่า</th>
              <th className="text-end">VAT</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="text-center text-[var(--color-ink-muted)] py-6">
                  {empty}
                </td>
              </tr>
            ) : (
              rows.map((row, i) => (
                <tr key={row.id}>
                  <td className="tnum text-xs text-[var(--color-ink-muted)]">{i + 1}</td>
                  <td className="tnum text-xs whitespace-nowrap">{d(row.date)}</td>
                  <td className="tnum whitespace-nowrap">
                    <Link href={linkOf(row)} className="hover:underline">{row.docNumber}</Link>
                    {row.docType === 'credit_note' ? <span className="badge badge-warn ms-1">ใบลดหนี้</span> : null}
                  </td>
                  <td>{row.name}</td>
                  <td className="hidden md:table-cell tnum text-xs">
                    {row.taxId ?? <span className="text-[var(--color-danger)]">ไม่มี</span>} {branch(row.branch)}
                  </td>
                  <td className={`text-end tnum ${row.base < 0 ? 'text-[var(--color-danger)]' : ''}`}>{m(row.base)}</td>
                  <td className={`text-end tnum ${row.vat < 0 ? 'text-[var(--color-danger)]' : ''}`}>{m(row.vat)}</td>
                </tr>
              ))
            )}
          </tbody>
          {rows.length ? (
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={5} className="text-end">รวม</td>
                <td className="text-end tnum">{m(base)}</td>
                <td className="text-end tnum">{m(vat)}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </div>
  );
}
