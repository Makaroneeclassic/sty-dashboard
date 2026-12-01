'use client';

import Link from 'next/link';
import { ArrowRight, TrendingUp, TrendingDown } from 'lucide-react';
import { Card } from '@/components/ui';
import { formatBaht } from '@/lib/thai';

/**
 * งบแยกตามนิติบุคคล — เงินเข้าบริษัทไหน และบริษัทไหนเหลือเท่าไร
 *
 * คู่กับ BusinessSummary ที่แบ่งตาม "สายธุรกิจ" — ตัวนั้นตอบว่าเงินมาจากธุรกิจไหน
 * ตัวนี้ตอบว่าเงินเข้านิติบุคคลไหน ซึ่งเป็นคนละคำถามและทั้งคู่สำคัญกับคนถือหลายบริษัท
 * เพราะงานของสายธุรกิจเดียวถูกเปิดในนามหลายบริษัทได้ (ทริปรถตู้เปิดในนามบริษัทที่
 * ออกใบให้ลูกค้า ไม่ใช่บริษัทที่จดสายธุรกิจไว้)
 *
 * เหตุผลที่ต้องมี: ยอดรวมของเครือกลบกันเอง — บริษัทที่ขาดทุนหายไปในกำไรก้อนเดียว
 * ตารางนี้ทำให้เห็นทันทีว่าใครแบกใคร และกำไรของแต่ละบริษัทต้องดูแยกอยู่แล้ว
 * เพราะเป็นคนละนิติบุคคลที่ยื่นภาษีแยกกัน (บางบริษัทจด VAT บางบริษัทไม่จด)
 */
export default function CompanySummary({ data, periodLabel }) {
  const { rows, totals } = data;
  if (!rows?.length) return null;

  // แถบสัดส่วนเทียบด้วยรายรับที่มากที่สุด ไม่ใช่ยอดรวม — บริษัทที่เล็กกว่าจึงยังเห็นแถบ
  const maxRevenue = Math.max(1, ...rows.map((r) => Math.abs(r.revenue)));

  return (
    <Card
      title="งบแยกตามบริษัท"
      action={
        <span className="flex items-center gap-3">
          <span className="text-xs text-[var(--color-ink-muted)]">{periodLabel}</span>
          <Link
            href="/financial"
            className="text-sm text-[var(--color-brand)] font-medium inline-flex items-center gap-1"
          >
            ดูรายงานเต็ม <ArrowRight size={14} />
          </Link>
        </span>
      }
    >
      <div className="space-y-3">
        {rows.map((row) => (
          <CompanyRow key={row.id} row={row} maxRevenue={maxRevenue} />
        ))}

        {/* ---- ยอดรวมของเครือ ----
             อยู่ล่างสุดเพราะเป็นผลลัพธ์ของแถวด้านบน ไม่ใช่หัวเรื่องของมัน */}
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-[var(--color-line)] pt-3">
          <span className="text-sm font-semibold">รวมทั้งเครือ {rows.length} บริษัท</span>
          <span className="flex flex-wrap items-baseline gap-x-4 gap-y-1 tnum">
            <Figure label="รายรับ" value={totals.revenue} />
            <Figure label="รายจ่าย" value={totals.expense} />
            <Figure label="กำไร" value={totals.profit} emphasis />
            {totals.margin != null ? (
              <span className="text-xs text-[var(--color-ink-muted)]">({totals.margin}%)</span>
            ) : null}
          </span>
        </div>
      </div>
    </Card>
  );
}

function CompanyRow({ row, maxRevenue }) {
  const loss = row.profit < 0;

  return (
    <div
      className={`rounded-lg border p-3 ${
        loss ? 'border-[var(--color-danger)]' : 'border-[var(--color-line)]'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2 mb-2">
        {/* จุดสีของบริษัท — ตัวเดียวกับที่ใช้ทั้งระบบ จำได้โดยไม่ต้องอ่านชื่อ */}
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{ background: row.colorHex }}
        />
        <span className="min-w-0 flex-1">
          <span className="text-sm font-semibold">{row.name}</span>
          <span className="block text-xs text-[var(--color-ink-muted)]">
            {row.code}
            {/* สถานะ VAT อยู่ตรงนี้เพราะมันเปลี่ยนวิธีอ่านตัวเลข — บริษัทที่ไม่จด VAT
                ไม่มีภาษีขายให้หัก รายรับที่เห็นจึงเทียบกับบริษัทที่จดตรง ๆ ไม่ได้ */}
            {' · '}
            {row.vatRegistered ? 'จด VAT' : 'ไม่จด VAT'}
          </span>
        </span>

        {row.margin != null ? (
          <span
            className={`badge ${
              row.margin >= 20 ? 'badge-ok' : row.margin >= 0 ? 'badge-warn' : 'badge-danger'
            }`}
            title="กำไรสุทธิเทียบกับรายรับ"
          >
            {row.margin}%
          </span>
        ) : null}
      </div>

      {/* แถบสัดส่วนรายรับ — เทียบขนาดระหว่างบริษัทได้โดยไม่ต้องอ่านเลข */}
      <div className="h-1.5 rounded-full bg-[var(--color-line)] overflow-hidden mb-2">
        <div
          className="h-full rounded-full"
          style={{
            width: `${Math.min(100, (Math.abs(row.revenue) / maxRevenue) * 100)}%`,
            background: row.colorHex,
          }}
        />
      </div>

      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 tnum">
        <Figure label="รายรับ" value={row.revenue} change={row.change?.revenue} />
        <Figure label="รายจ่าย" value={row.expense} />
        <Figure label="กำไร" value={row.profit} change={row.change?.profit} emphasis />
      </div>

      {loss ? (
        <p className="mt-2 text-xs text-[var(--color-danger)]">
          รายจ่ายมากกว่ารายรับ {formatBaht(Math.abs(row.profit), { decimals: 0 })} — ตัวเลขนี้
          ถูกกลบอยู่ในกำไรรวมของเครือ
        </p>
      ) : null}
    </div>
  );
}

/** ตัวเลขหนึ่งช่องพร้อมป้ายกำกับ และลูกศรบอกทิศเทียบเดือนก่อนถ้ามี */
function Figure({ label, value, change, emphasis = false }) {
  const negative = Number(value) < 0;
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="text-[0.6875rem] text-[var(--color-ink-muted)]">{label}</span>
      <span
        className={`text-sm ${emphasis ? 'font-semibold' : 'font-medium'} ${
          negative ? 'text-[var(--color-danger)]' : ''
        }`}
      >
        {formatBaht(value, { decimals: 0 })}
      </span>
      {change != null ? (
        <span
          className={`inline-flex items-center text-[0.6875rem] ${
            change >= 0 ? 'text-[var(--color-ok)]' : 'text-[var(--color-danger)]'
          }`}
          title="เทียบเดือนก่อน"
        >
          {change >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
          {Math.abs(change)}%
        </span>
      ) : null}
    </span>
  );
}
