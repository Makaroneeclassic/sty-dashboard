'use client';

import Link from 'next/link';
import * as Icons from 'lucide-react';
import { Card } from '@/components/ui';
import { formatBaht } from '@/lib/thai';

/**
 * ภาพรวมรายรับ–ต้นทุนของทุกสายธุรกิจ
 *
 * ตอบคำถามที่เจ้าของถามบ่อยที่สุดในหน้าเดียว: "เดือนนี้ธุรกิจไหนทำเงินได้เท่าไร
 * และเหลือเท่าไร" — เดิมต้องเปิดทีละหน้าธุรกิจแล้วจำตัวเลขมาเทียบเอง
 *
 * แถบสัดส่วนใช้รายรับเป็นตัวตั้ง ธุรกิจที่ทำเงินได้มากที่สุดจึงเห็นได้โดยไม่ต้องอ่านเลข
 * และธุรกิจที่ยังไม่ได้บันทึกต้นทุนแสดงเป็นขีด ไม่ใช่ 0 เพื่อไม่ให้เข้าใจผิดว่ากำไรเต็ม
 */
export default function BusinessSummary({ data, periodLabel }) {
  const { rows, totals } = data;
  if (!rows?.length) return null;

  const maxRevenue = Math.max(1, ...rows.map((r) => r.revenue));

  return (
    <Card
      title="ภาพรวมธุรกิจทั้งหมด"
      action={<span className="text-xs text-[var(--color-ink-muted)]">{periodLabel}</span>}
    >
      <div className="space-y-3">
        {rows.map((row) => {
          const Icon = Icons[row.icon] ?? Icons.Briefcase;
          return (
            <div key={row.slug} className="rounded-lg border border-[var(--color-line)] p-3">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <span
                  className="w-8 h-8 rounded-lg grid place-items-center shrink-0"
                  style={{ background: `${row.colorHex}1a`, color: row.colorHex }}
                >
                  <Icon size={16} />
                </span>
                <span className="min-w-0 flex-1">
                  {row.href ? (
                    <Link href={row.href} className="text-sm font-semibold hover:text-[var(--color-brand)]">
                      {row.name}
                    </Link>
                  ) : (
                    <span className="text-sm font-semibold">{row.name}</span>
                  )}
                  <span className="block text-xs text-[var(--color-ink-muted)]">
                    {row.error ?? `${row.jobs} งาน`}
                  </span>
                </span>

                {row.margin != null ? (
                  <span
                    className={`badge ${row.margin >= 20 ? 'badge-ok' : row.margin >= 0 ? 'badge-warn' : 'badge-danger'}`}
                    title="กำไรขั้นต้นเทียบกับรายรับ"
                  >
                    {row.margin}%
                  </span>
                ) : null}
              </div>

              {/* แถบสัดส่วนรายรับ พร้อมส่วนที่เป็นต้นทุนซ้อนอยู่ข้างใน */}
              <div className="h-2 rounded-full bg-[var(--color-surface-muted)] overflow-hidden mb-2">
                <div
                  className="h-full rounded-full relative"
                  style={{
                    width: `${Math.max(2, (row.revenue / maxRevenue) * 100)}%`,
                    background: row.colorHex,
                  }}
                >
                  {row.cost != null && row.revenue > 0 ? (
                    <span
                      className="absolute inset-y-0 start-0 bg-black/30"
                      style={{ width: `${Math.min(100, (row.cost / row.revenue) * 100)}%` }}
                    />
                  ) : null}
                </div>
              </div>

              <dl className="grid grid-cols-3 gap-2 text-sm">
                <Figure label="รายรับ" value={formatBaht(row.revenue, { decimals: 0 })} />
                <Figure
                  label="ต้นทุน"
                  value={row.cost == null ? '—' : formatBaht(row.cost, { decimals: 0 })}
                  hint={row.cost == null ? 'ยังไม่ได้บันทึก' : null}
                />
                <Figure
                  label="กำไร"
                  value={row.profit == null ? '—' : formatBaht(row.profit, { decimals: 0 })}
                  tone={row.profit == null ? null : row.profit >= 0 ? 'ok' : 'danger'}
                />
              </dl>
            </div>
          );
        })}

        {/* ---- รวมทุกธุรกิจ ---- */}
        <div className="rounded-lg bg-[var(--color-surface-muted)] p-3">
          <dl className="grid grid-cols-3 gap-2 text-sm">
            <Figure label="รายรับรวม" value={formatBaht(totals.revenue, { decimals: 0 })} strong />
            <Figure label="ต้นทุนรวม" value={formatBaht(totals.cost, { decimals: 0 })} strong />
            <Figure
              label="กำไรรวม"
              value={formatBaht(totals.profit, { decimals: 0 })}
              tone={totals.profit >= 0 ? 'ok' : 'danger'}
              strong
            />
          </dl>
          {!totals.costComplete ? (
            <p className="text-xs text-[var(--color-ink-muted)] mt-2">
              กำไรรวมนับเฉพาะธุรกิจที่บันทึกต้นทุนไว้แล้ว — ธุรกิจที่ขึ้นขีดยังไม่ถูกนำมาหัก
            </p>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

function Figure({ label, value, hint, tone, strong }) {
  const color = tone === 'ok' ? 'text-[var(--color-ok)]' : tone === 'danger' ? 'text-[var(--color-danger)]' : '';
  return (
    <div>
      <dt className="text-xs text-[var(--color-ink-muted)]">{label}</dt>
      <dd className={`tnum ${strong ? 'text-base font-bold' : 'font-medium'} ${color}`}>{value}</dd>
      {hint ? <dd className="text-[0.6875rem] text-[var(--color-ink-muted)]">{hint}</dd> : null}
    </div>
  );
}
