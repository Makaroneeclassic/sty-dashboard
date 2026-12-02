'use client';

import { useState } from 'react';
import Link from 'next/link';
import * as Icons from 'lucide-react';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import {
  RevenueExpenseChart,
  ProfitChart,
  MarginChart,
  SharePie,
  HorizontalBars,
  BusinessStackChart,
} from '@/components/FinancialCharts';
import { formatBaht, formatDateTh } from '@/lib/thai';
import CompanySummary from '../CompanySummary';

/**
 * แดชบอร์ดการเงิน — รายรับ รายจ่าย กำไร ลูกหนี้ เจ้าหนี้ และสิ่งที่ควรรู้
 *
 * ช่วงเวลาเปลี่ยนได้ฝั่ง client โดยไม่โหลดหน้าใหม่ เพราะคนดูรายงานมักสลับ
 * 3/6/12 เดือนไปมาเพื่อเทียบ
 */
export default function FinancialDashboard({ initial, years = [] }) {
  const [data, setData] = useState(initial);
  const [months, setMonths] = useState(initial.months);
  // ปี ค.ศ. ที่เลือกดูทั้งปี — null = ช่วง "N เดือนล่าสุด"
  const [year, setYear] = useState(null);
  const [loading, setLoading] = useState(false);

  async function changeRange(next, pickedYear = null) {
    setMonths(next);
    setYear(pickedYear);
    setLoading(true);
    try {
      const qs = pickedYear ? `months=12&end=${pickedYear}-12` : `months=${next}`;
      const res = await fetch(`/api/financial?${qs}`);
      const body = await res.json();
      if (res.ok) setData(body);
    } finally {
      setLoading(false);
    }
  }

  const { summary, trend, byBusiness, byCategory, topCustomers, ar, ap, alerts, companies, deposits } = data;
  const cashIn = trend.reduce((s, t) => s + Number(t.cashIn ?? 0), 0);
  const hasData = summary.revenue > 0 || summary.expense > 0;

  return (
    <div className="space-y-5">
      {/* ---- ตัวเลือกช่วงเวลา ---- */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1">
          {[3, 6, 12, 24].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => changeRange(m)}
              className={`px-3 py-1.5 text-sm rounded-md ${
                !year && months === m
                  ? 'bg-[var(--color-brand)] text-white font-medium'
                  : 'text-[var(--color-ink-soft)] hover:bg-[var(--color-surface-muted)]'
              }`}
            >
              {m} เดือน
            </button>
          ))}
          {years.length ? <span className="mx-1 border-s border-[var(--color-line)]" aria-hidden /> : null}
          {years.map((y) => (
            <button
              key={y}
              type="button"
              onClick={() => changeRange(12, y)}
              className={`px-3 py-1.5 text-sm rounded-md ${
                year === y
                  ? 'bg-[var(--color-brand)] text-white font-medium'
                  : 'text-[var(--color-ink-soft)] hover:bg-[var(--color-surface-muted)]'
              }`}
            >
              ปี {y + 543}
            </button>
          ))}
        </div>
        <p className="text-xs text-[var(--color-ink-muted)]">
          {loading ? 'กำลังคำนวณ…' : `ข้อมูล ณ ${formatDateTh(data.generatedAt)}`}
        </p>
      </div>

      {/* ---- KPI ---- */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Kpi
          label={year ? `รายรับรวมปี ${year + 543}` : `รายรับรวม ${months} เดือน`}
          value={summary.revenue}
          change={summary.change.revenue}
          changeLabel="เดือนนี้เทียบเดือนก่อน"
          icon="TrendingUp"
          tone="ok"
          goodWhenUp
        />
        <Kpi
          label={year ? `รายจ่ายรวมปี ${year + 543}` : `รายจ่ายรวม ${months} เดือน`}
          value={summary.expense}
          change={summary.change.expense}
          changeLabel="เดือนนี้เทียบเดือนก่อน"
          icon="TrendingDown"
          tone="danger"
        />
        <Kpi
          label="กำไรสุทธิ"
          value={summary.profit}
          change={summary.change.profit}
          changeLabel="เดือนนี้เทียบเดือนก่อน"
          icon="Coins"
          tone={summary.profit >= 0 ? 'brand' : 'danger'}
          goodWhenUp
        />
        <Kpi
          label="อัตรากำไร"
          value={summary.margin}
          suffix="%"
          sub={summary.margin == null ? 'ยังไม่มีรายรับให้คิด' : `เดือนนี้ ${summary.thisMonth.margin ?? '-'}%`}
          icon="Percent"
          tone="info"
        />
      </div>

      {!hasData ? (
        <Card>
          <EmptyState
            icon="ChartNoAxesCombined"
            title="ยังไม่มีข้อมูลการเงินในช่วงนี้"
            description="ตัวเลขจะขึ้นเมื่อมีการขายสินค้า รับชำระเงินจากเอกสารขาย จ่ายใบเบิก หรือปิดรอบเงินเดือน"
          />
        </Card>
      ) : (
        <>
          {/* ---- แนวโน้ม ---- */}
          <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Card title="รายรับเทียบรายจ่าย">
              <RevenueExpenseChart data={trend} />
            </Card>
            <Card title="กำไรสุทธิรายเดือน">
              <ProfitChart data={trend} />
            </Card>
          </div>

          {/* ---- งบแยกตามนิติบุคคล ----
               อยู่ก่อนการแบ่งตามสายธุรกิจ เพราะเป็นการแบ่งที่ผูกกับการยื่นภาษีจริง
               ขึ้นเฉพาะเมื่อมีหลายบริษัทให้เทียบ */}
          {companies ? (
            <CompanySummary data={companies} periodLabel={year ? `ปี ${year + 543}` : `${months} เดือนล่าสุด`} />
          ) : null}

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="รายรับแยกตามสายธุรกิจ">
              {byBusiness.length > 0 ? (
                <BusinessStackChart data={trend} />
              ) : (
                <EmptyState icon="Building2" title="ยังไม่มีรายรับ" />
              )}
            </Card>
            <Card title="อัตรากำไรรายเดือน">
              <MarginChart data={trend} />
            </Card>
          </div>

          {/* ---- สัดส่วน ---- */}
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title={`ค่าใช้จ่ายแยกหมวด (${year ? `ปี ${year + 543}` : `${months} เดือน`})`}>
              {byCategory.length > 0 ? (
                <SharePie data={byCategory} />
              ) : (
                <EmptyState icon="PieChart" title="ยังไม่มีค่าใช้จ่ายบันทึกไว้" />
              )}
            </Card>
            <Card title={`รายรับแยกตามสายธุรกิจ (${year ? `ปี ${year + 543}` : `${months} เดือน`})`}>
              {byBusiness.length > 0 ? (
                <SharePie data={byBusiness} />
              ) : (
                <EmptyState icon="PieChart" title="ยังไม่มีรายรับ" />
              )}
            </Card>
          </div>

          {/* ---- ลูกหนี้ / เจ้าหนี้ ---- */}
          <div className="grid gap-5 lg:grid-cols-2">
            <Card
              title="ลูกหนี้การค้า (AR)"
              action={
                <span className="text-sm tnum font-semibold">
                  {formatBaht(ar.total, { decimals: 0 })}
                </span>
              }
            >
              {ar.count === 0 ? (
                <EmptyState icon="CircleCheck" title="เก็บเงินครบทุกใบแล้ว" />
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 mb-4 text-sm">
                    <Fact label="ใบที่ยังค้าง" value={`${ar.count} ใบ`} />
                    <Fact
                      label="เลยกำหนดชำระ"
                      value={`${formatBaht(ar.overdue, { decimals: 0 })} · ${ar.overdueCount} ใบ`}
                      tone={ar.overdue > 0 ? 'danger' : undefined}
                    />
                  </div>
                  <HorizontalBars data={ar.aging} height={Math.max(140, ar.aging.length * 40)} />

                  <div className="table-wrap mt-4 -mx-4 -mb-4">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>เลขที่</th>
                          <th>ลูกค้า</th>
                          <th className="num">ค้างชำระ</th>
                          <th>ครบกำหนด</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ar.top.map((inv) => (
                          <tr key={inv.id}>
                            <td className="tnum">
                              <Link href={`/sales/${inv.id}`} className="text-[var(--color-brand)]">
                                {inv.docNumber}
                              </Link>
                            </td>
                            <td className="max-w-40">
                              <span className="block truncate">{inv.customerName}</span>
                            </td>
                            <td className="num tnum font-medium">
                              {formatBaht(inv.outstanding, { decimals: 0 })}
                            </td>
                            <td className="text-xs whitespace-nowrap">
                              {inv.dueDate ? formatDateTh(inv.dueDate) : '-'}
                              {inv.overdueDays > 0 ? (
                                <span className="block text-[var(--color-danger)] font-medium">
                                  เลย {inv.overdueDays} วัน
                                </span>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Card>

            <div className="space-y-5">
              <Card
                title="ภาระที่อนุมัติแล้วรอจ่าย (AP)"
                action={
                  <span className="text-sm tnum font-semibold">
                    {formatBaht(ap.total, { decimals: 0 })}
                  </span>
                }
              >
                {ap.count === 0 ? (
                  <EmptyState icon="CircleCheck" title="ไม่มีรายการค้างจ่าย" />
                ) : (
                  <ul className="space-y-2.5 text-sm">
                    <ApRow
                      label="บิลผู้จำหน่ายค้างจ่าย"
                      href="/purchases?tab=unpaid"
                      amount={ap.supplier?.amount ?? 0}
                      count={ap.supplier?.count ?? 0}
                    />
                    <ApRow
                      label="ใบเบิกจ่ายรอจ่าย"
                      href="/finance"
                      amount={ap.expense.amount}
                      count={ap.expense.count}
                    />
                    <ApRow
                      label="เงินทดรองรอโอน"
                      href="/cash-advance"
                      amount={ap.advance.amount}
                      count={ap.advance.count}
                    />
                    <ApRow
                      label="ใบขอซื้อที่อนุมัติแล้ว รอสั่งซื้อ/โอนเงิน"
                      href="/purchase"
                      amount={ap.purchase.amount}
                      count={ap.purchase.count}
                    />
                  </ul>
                )}
              </Card>

              {/* มัดจำของงานที่ยังไม่เกิด — หนี้สินต่อลูกค้า ไม่ใช่รายได้ (เกณฑ์คงค้าง) */}
              <Card
                title="เงินรับล่วงหน้าจากลูกค้า (มัดจำ)"
                action={
                  <span className="text-sm tnum font-semibold">{formatBaht(deposits?.total ?? 0, { decimals: 0 })}</span>
                }
              >
                {!deposits?.count ? (
                  <p className="text-sm text-[var(--color-ink-muted)]">ไม่มีเงินมัดจำของงานที่ยังไม่ถึงวัน</p>
                ) : (
                  <>
                    <p className="text-xs text-[var(--color-ink-muted)] mb-2">
                      รับเงินแล้วแต่งานยังไม่เกิด {deposits.count} ใบ — บันทึกเป็นหนี้สิน จะกลายเป็นรายได้ในเดือนที่ทำงานจริง
                    </p>
                    <ul className="space-y-1.5 text-sm">
                      {deposits.items.map((d) => (
                        <li key={d.docId} className="flex justify-between gap-3">
                          <Link href={`/sales/${d.docId}`} className="text-[var(--color-brand)] hover:underline truncate">
                            {d.docNumber} · {d.customerName}
                          </Link>
                          <span className="tnum shrink-0">
                            {formatBaht(d.amount, { decimals: 0 })}
                            <span className="text-xs text-[var(--color-ink-muted)]"> · งาน {formatDateTh(d.recognizeOn)}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </Card>

              <Card title="ลูกค้าที่มียอดขายสูงสุด">
                {topCustomers.length > 0 ? (
                  <HorizontalBars
                    data={topCustomers.map((c, i) => ({ ...c, key: c.name, label: c.name, color: '#1D4ED8' }))}
                    height={Math.max(140, topCustomers.length * 38)}
                    labelKey="label"
                  />
                ) : (
                  <EmptyState icon="Users" title="ยังไม่มีการรับชำระ" />
                )}
              </Card>
            </div>
          </div>

          {/* ---- สิ่งที่ควรรู้ ---- */}
          {alerts.length > 0 ? (
            <Card title="สิ่งที่ควรรู้">
              <ul className="space-y-2.5">
                {alerts.map((a, i) => {
                  const Icon = Icons[a.icon] ?? Icons.Info;
                  const tone =
                    a.tone === 'danger'
                      ? 'text-[var(--color-danger)]'
                      : a.tone === 'warn'
                        ? 'text-[var(--color-warn)]'
                        : 'text-[var(--color-info)]';
                  return (
                    <li key={i} className="flex items-start gap-2.5">
                      <Icon size={16} className={`${tone} shrink-0 mt-0.5`} />
                      <span className="text-sm">
                        <span className="font-medium">{a.title}</span>
                        <span className="block text-[var(--color-ink-soft)]">{a.detail}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ) : null}
        </>
      )}

      <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
        <strong>รายรับนับตามเกณฑ์คงค้าง</strong> — นับในเดือนที่ให้บริการ/ส่งมอบงาน (ก่อน VAT) ไม่ใช่เดือนที่ได้เงิน
        · มัดจำที่รับก่อนวันงานเป็นเงินรับล่วงหน้า (หนี้สิน) · เงินสดรับจริงในช่วงนี้ {formatBaht(cashIn, { decimals: 0 })} ·
        <strong> รายจ่ายนับตอนเงินออก</strong> — ใบเบิกนับเมื่อจ่าย เงินทดรองนับเมื่อโอน ใบขอซื้อนับเมื่อสั่งซื้อ/โอนเงิน เงินเดือนนับเมื่อปิดรอบ ·
        รายงานนี้เป็นรายงานบริหารจากข้อมูลปฏิบัติการ ไม่ใช่งบการเงินที่ยื่นสรรพากร
      </p>
    </div>
  );
}

// ---------- ชิ้นส่วน ----------------------------------------------------------

function Kpi({ label, value, suffix, sub, change, changeLabel, icon, tone = 'brand', goodWhenUp }) {
  const Icon = Icons[icon] ?? Icons.Coins;
  const toneClass = {
    ok: 'text-[var(--color-ok)] bg-[var(--color-ok-soft,transparent)]',
    danger: 'text-[var(--color-danger)]',
    brand: 'text-[var(--color-brand)]',
    info: 'text-[var(--color-info)]',
  }[tone];

  // ขึ้นดีหรือลงดี ต่างกันตามตัวชี้วัด — รายจ่ายเพิ่มไม่ใช่เรื่องดี
  const good = change == null ? null : goodWhenUp ? change >= 0 : change <= 0;
  const ChangeIcon = change == null ? Minus : change > 0 ? TrendingUp : change < 0 ? TrendingDown : Minus;

  return (
    <div className="card">
      <div className="card-body">
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs text-[var(--color-ink-muted)]">{label}</p>
          <Icon size={16} className={toneClass} />
        </div>
        <p className={`text-xl font-bold tnum mt-1 ${value < 0 ? 'text-[var(--color-danger)]' : ''}`}>
          {value == null ? '-' : suffix === '%' ? `${value}%` : formatBaht(value, { decimals: 0 })}
        </p>
        {change != null ? (
          <p
            className={`text-xs flex items-center gap-1 mt-0.5 ${
              good ? 'text-[var(--color-ok)]' : 'text-[var(--color-danger)]'
            }`}
          >
            <ChangeIcon size={12} />
            <span className="tnum">
              {change > 0 ? '+' : ''}
              {change}%
            </span>
            <span className="text-[var(--color-ink-muted)]">{changeLabel}</span>
          </p>
        ) : sub ? (
          <p className="text-xs text-[var(--color-ink-muted)] mt-0.5">{sub}</p>
        ) : (
          <p className="text-xs text-[var(--color-ink-muted)] mt-0.5">เดือนก่อนไม่มียอดให้เทียบ</p>
        )}
      </div>
    </div>
  );
}

function Fact({ label, value, tone }) {
  return (
    <div>
      <p className="text-xs text-[var(--color-ink-muted)]">{label}</p>
      <p className={`tnum font-medium ${tone === 'danger' ? 'text-[var(--color-danger)]' : ''}`}>
        {value}
      </p>
    </div>
  );
}

function ApRow({ label, href, amount, count }) {
  return (
    <li className="flex items-center justify-between gap-3">
      <Link href={href} className="text-[var(--color-brand)] hover:underline">
        {label}
      </Link>
      <span className="text-end">
        <span className="block tnum font-medium">{formatBaht(amount, { decimals: 0 })}</span>
        <span className="block text-xs text-[var(--color-ink-muted)]">{count} รายการ</span>
      </span>
    </li>
  );
}
