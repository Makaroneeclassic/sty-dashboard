import Link from 'next/link';
import { Download, FileText } from 'lucide-react';
import { Card, Stat, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTh } from '@/lib/thai';
import { parsePeriod } from '@/lib/payroll';

/**
 * หน้าเงินเดือนที่พนักงานทั่วไปเห็น — ดาวน์โหลดสลิปของตัวเองรายเดือนเท่านั้น
 *
 * ไม่แสดงเงินเดือนของใครทั้งนั้น ไม่มีปุ่มคำนวณ ไม่มียอดรวมบริษัท
 * และ**เห็นเฉพาะรอบที่ปิดแล้ว** เพราะรอบที่ยังเปิดอยู่ตัวเลขยังเปลี่ยนได้
 * การให้พนักงานเห็นตัวเลขที่ยังไม่นิ่งมีแต่ทำให้เกิดคำถามที่ตอบไม่ได้
 */
export default function MyPayslips({ slips }) {
  const latest = slips[0];
  const thisYear = new Date().getFullYear();
  const yearTotal = slips
    .filter((s) => s.period.period.startsWith(String(thisYear)))
    .reduce((sum, s) => sum + Number(s.netPay), 0);

  return (
    <div className="space-y-5">
      {slips.length > 0 ? (
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-3">
          <Stat
            label="สลิปล่าสุด"
            value={formatBaht(latest.netPay, { decimals: 0 })}
            sub={parsePeriod(latest.period.period)?.label ?? latest.period.period}
            icon="Banknote"
            tone="brand"
          />
          <Stat
            label={`รวมรับสุทธิปี ${thisYear + 543}`}
            value={formatBaht(yearTotal, { decimals: 0 })}
            sub={`${slips.filter((s) => s.period.period.startsWith(String(thisYear))).length} งวด`}
            icon="Coins"
            tone="ok"
          />
          <Stat
            label="สลิปทั้งหมด"
            value={slips.length}
            sub="ย้อนหลังได้ทุกงวดที่ปิดแล้ว"
            icon="FileText"
          />
        </div>
      ) : null}

      <Card title={`สลิปเงินเดือนของฉัน (${slips.length})`} bodyClass="">
        {slips.length === 0 ? (
          <EmptyState
            icon="FileText"
            title="ยังไม่มีสลิปเงินเดือน"
            description="สลิปจะขึ้นที่นี่หลังจากฝ่ายบุคคลปิดรอบเงินเดือนของเดือนนั้นแล้ว"
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>งวด</th>
                  <th>ช่วงที่คิด</th>
                  <th className="num">เงินได้รวม</th>
                  <th className="num">เงินหักรวม</th>
                  <th className="num">รับสุทธิ</th>
                  <th>วันที่จ่าย</th>
                  <th style={{ width: '10rem' }} />
                </tr>
              </thead>
              <tbody>
                {slips.map((s) => (
                  <tr key={s.id}>
                    <td className="font-medium whitespace-nowrap">
                      {parsePeriod(s.period.period)?.label ?? s.period.period}
                    </td>
                    <td className="text-xs whitespace-nowrap">
                      {formatDateTh(s.period.periodStart)} – {formatDateTh(s.period.periodEnd)}
                    </td>
                    <td className="num tnum">{formatBaht(s.grossPay, { decimals: 0 })}</td>
                    <td className="num tnum text-[var(--color-ink-muted)]">
                      {formatBaht(s.deductionTotal, { decimals: 0 })}
                    </td>
                    <td className="num tnum font-semibold">{formatBaht(s.netPay, { decimals: 0 })}</td>
                    <td className="text-xs whitespace-nowrap">
                      {s.period.paidAt ? formatDateTh(s.period.paidAt) : 'รอจ่าย'}
                    </td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <Link href={`/payroll/slip/${s.id}`} className="btn btn-ghost btn-sm">
                          <FileText size={14} /> เปิดดู
                        </Link>
                        <Link
                          href={`/payroll/slip/${s.id}?print=1`}
                          className="btn btn-secondary btn-sm"
                          title="เปิดแล้วกดพิมพ์ เลือกปลายทางเป็น Save as PDF"
                        >
                          <Download size={14} /> PDF
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
        สลิปจะขึ้นที่นี่เมื่อฝ่ายบุคคลปิดรอบเงินเดือนแล้ว ·
        การบันทึกเป็น PDF ทำผ่านกล่องพิมพ์ของเบราว์เซอร์ (เลือกปลายทางเป็น &ldquo;Save as PDF&rdquo;) ·
        ถ้าตัวเลขไม่ตรงกับที่เข้าใจ กรุณาติดต่อฝ่ายบุคคลก่อนถอนเงิน
      </p>
    </div>
  );
}
