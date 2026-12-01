'use client';

import Link from 'next/link';
import { ArrowRight, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { Card } from '@/components/ui';
import { RevenueExpenseChart, SharePie } from '@/components/FinancialCharts';
import { formatBaht } from '@/lib/thai';

/**
 * สรุปการเงินย่อสำหรับหน้าแรก
 *
 * ตั้งใจให้สั้นกว่าหน้า /financial มาก — หน้าแรกมีของอย่างอื่นให้ดูด้วย
 * เอาเฉพาะสี่ตัวเลขที่ผู้บริหารถามบ่อยที่สุด กราฟแนวโน้ม และสัดส่วนค่าใช้จ่าย
 * ที่เหลือให้กดเข้าไปดูต่อ
 */
export default function FinancialSummary({ data }) {
  const { summary, trend, byCategory, ar, ap } = data;
  const hasData = summary.revenue > 0 || summary.expense > 0;

  return (
    <Card
      title="ภาพรวมการเงิน 6 เดือน"
      action={
        <Link
          href="/financial"
          className="text-sm text-[var(--color-brand)] font-medium inline-flex items-center gap-1"
        >
          ดูรายงานเต็ม <ArrowRight size={14} />
        </Link>
      }
    >
      {!hasData ? (
        <p className="text-sm text-[var(--color-ink-muted)] py-2">
          ยังไม่มีข้อมูลการเงินในช่วง 6 เดือนที่ผ่านมา — ตัวเลขจะขึ้นเมื่อมีการรับชำระเงิน
          ปิดงานทริป หรือปิดรอบเงินเดือน
        </p>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Metric
              label="รายรับ"
              value={summary.revenue}
              change={summary.change.revenue}
              goodWhenUp
            />
            <Metric label="รายจ่าย" value={summary.expense} change={summary.change.expense} />
            <Metric
              label="กำไรสุทธิ"
              value={summary.profit}
              change={summary.change.profit}
              goodWhenUp
              emphasis
            />
            <Metric
              label="ลูกหนี้ค้างชำระ"
              value={ar.total}
              sub={ar.overdueCount > 0 ? `เลยกำหนด ${ar.overdueCount} ใบ` : `${ar.count} ใบ`}
              danger={ar.overdue > 0}
            />
          </div>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div>
              <p className="text-xs text-[var(--color-ink-muted)] mb-1">รายรับเทียบรายจ่ายรายเดือน</p>
              <RevenueExpenseChart data={trend} height={200} />
            </div>
            <div>
              <p className="text-xs text-[var(--color-ink-muted)] mb-1">ค่าใช้จ่ายแยกหมวด</p>
              {byCategory.length > 0 ? (
                <SharePie data={byCategory} height={180} />
              ) : (
                <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่มีค่าใช้จ่ายบันทึกไว้</p>
              )}
            </div>
          </div>

          {ap.total > 0 ? (
            <p className="text-xs text-[var(--color-ink-muted)] pt-1 border-t border-[var(--color-line)]">
              อนุมัติแล้วรอจ่ายอีก{' '}
              <strong className="tnum text-[var(--color-ink)]">
                {formatBaht(ap.total, { decimals: 0 })}
              </strong>{' '}
              จาก {ap.count} รายการ (เบิกจ่าย · เงินทดรอง · จัดซื้อ)
            </p>
          ) : null}
        </div>
      )}
    </Card>
  );
}

function Metric({ label, value, change, sub, goodWhenUp, emphasis, danger }) {
  const good = change == null ? null : goodWhenUp ? change >= 0 : change <= 0;
  const Icon = change == null ? Minus : change > 0 ? TrendingUp : change < 0 ? TrendingDown : Minus;

  return (
    <div className="rounded-lg bg-[var(--color-surface-muted)] px-3 py-2.5">
      <p className="text-xs text-[var(--color-ink-muted)]">{label}</p>
      <p
        className={`font-bold tnum ${emphasis ? 'text-lg' : 'text-base'} ${
          value < 0 || danger ? 'text-[var(--color-danger)]' : ''
        }`}
      >
        {formatBaht(value, { decimals: 0 })}
      </p>
      {change != null ? (
        <p
          className={`text-xs flex items-center gap-0.5 ${
            good ? 'text-[var(--color-ok)]' : 'text-[var(--color-danger)]'
          }`}
        >
          <Icon size={11} />
          <span className="tnum">
            {change > 0 ? '+' : ''}
            {change}%
          </span>
          <span className="text-[var(--color-ink-muted)]">จากเดือนก่อน</span>
        </p>
      ) : sub ? (
        <p className="text-xs text-[var(--color-ink-muted)]">{sub}</p>
      ) : null}
    </div>
  );
}
