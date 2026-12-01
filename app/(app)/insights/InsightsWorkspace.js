'use client';

import { useState, useTransition, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  BrainCircuit,
  LoaderCircle,
  RefreshCw,
  CircleStop,
  TriangleAlert,
  CircleCheck,
  Eye,
  Lightbulb,
  Megaphone,
  Scissors,
  Wallet,
  Settings2,
  CircleHelp,
  Clock,
  Printer,
  CalendarRange,
} from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import {
  RevenueExpenseChart,
  ProfitChart,
  MarginChart,
  SharePie,
  BusinessStackChart,
} from '@/components/FinancialCharts';
import { formatBaht, formatDateTimeTh } from '@/lib/thai';
import { AREA_LABELS, HEALTH_LABELS } from '@/lib/ai/insight-labels';

const TABS = [
  { key: 'group', label: 'ภาพรวมธุรกิจ', icon: BrainCircuit },
  { key: 'business', label: 'เลือกธุรกิจแยก', icon: Settings2 },
  { key: 'finance', label: 'วิเคราะห์การเงิน', icon: Wallet },
];

const RANGES = [3, 6, 12, 24];
const MAX_RANGE_MONTHS = 36; // ตรงกับ lib/financial.js

const MONTHS_TH = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const keyToDate = (key) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1);
};
/** จำนวนเดือนนับรวมหัวท้าย เช่น 2026-01 ถึง 2026-03 = 3 */
const monthsBetween = (fromKey, toKey) => {
  const a = keyToDate(fromKey);
  const b = keyToDate(toKey);
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + 1;
};

/** เดือนให้เลือก ใหม่สุดอยู่บน ย้อนหลัง 5 ปี — ปีแสดงเป็น พ.ศ. */
function monthOptions(years = 5) {
  const now = new Date();
  return Array.from({ length: years * 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return { key: monthKey(d), label: `${MONTHS_TH[d.getMonth()]} ${d.getFullYear() + 543}` };
  });
}

/** ลำดับหมวดข้อเสนอแนะบนหน้า — ตรงตามที่ผู้ใช้ขอ: ดำเนินงาน การตลาด ลดต้นทุน แล้วการเงิน */
const AREA_ORDER = ['operations', 'marketing', 'cost', 'finance', 'other'];

const AREA_ICON = {
  operations: Settings2,
  marketing: Megaphone,
  cost: Scissors,
  finance: Wallet,
  other: Lightbulb,
};

const IMPACT_RANK = { high: 0, medium: 1, low: 2 };
const IMPACT_LABEL = { high: 'ผลมาก', medium: 'ผลปานกลาง', low: 'ผลน้อย' };
const EFFORT_LABEL = { low: 'ทำง่าย', medium: 'ใช้แรงปานกลาง', high: 'ใช้แรงมาก' };
const HORIZON_LABEL = { now: 'ทำทันที', '30d': 'ภายใน 30 วัน', quarter: 'ภายในไตรมาส' };
const SEVERITY_LABEL = { high: 'สำคัญมาก', medium: 'ควรดู', low: 'เล็กน้อย' };

/**
 * พื้นที่ทำงานของหน้าวิเคราะห์ธุรกิจ
 *
 * แท็บ ช่วงเดือน และสายธุรกิจอยู่ใน URL ไม่ใช่ใน state — การกดเปลี่ยนจึงให้
 * เซิร์ฟเวอร์ส่งทั้งตัวเลขและผลวิเคราะห์ที่เก็บไว้ของมุมมองนั้นมาพร้อมกัน ถ้าเก็บใน
 * state จะต้องมี API ชุดที่สองคำนวณตัวเลขเดิมซ้ำ แล้วผลที่เก็บไว้ก็ยังตามมุมมองไม่ทัน
 *
 * ผลวิเคราะห์ที่กดใหม่ในรอบนี้ (`fresh`) ชนะของที่โหลดมากับหน้า — แต่เก็บแยกกัน
 * เพราะพอสลับแท็บแล้วหน้าโหลดใหม่ ของสด ๆ ของมุมมองก่อนต้องไม่ติดมาแสดงผิดที่
 */
export default function InsightsWorkspace({ data }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(null);
  const abortRef = useRef(null);

  const { mode, months, end, slug, financial, business, lines, lineTrend = [], companyCount, companyName, cached } = data;
  const options = useMemo(() => monthOptions(), []);
  const currentKey = options[0].key;
  const range = financial.range ?? { from: currentKey, to: currentKey };
  // ช่วงกำหนดเอง = ไม่ตรงกับปุ่มลัดใด ๆ (ปุ่มลัดคือ N เดือนที่จบเดือนนี้)
  const custom = Boolean(end) || !RANGES.includes(months);
  const [picking, setPicking] = useState(custom);
  const [draft, setDraft] = useState({ from: range.from, to: range.to });
  const rangeLabel = `${range.fromLabel ?? range.from} – ${range.toLabel ?? range.to}`;

  const shown = fresh ?? cached ?? null;
  const insight = shown?.insight ?? null;
  const line = lines.find((l) => l.slug === slug) ?? null;

  /** เปลี่ยนมุมมองผ่าน URL — ลิงก์ที่ส่งต่อกันจึงเปิดได้สิ่งเดิม */
  function go(next) {
    const params = new URLSearchParams({
      mode: next.mode ?? mode,
      months: String(next.months ?? months),
    });
    // ปุ่มลัดช่วงเดือนส่ง end: null มา = กลับไปจบที่เดือนนี้
    const nextEnd = next.end !== undefined ? next.end : end;
    if (nextEnd) params.set('end', nextEnd);
    const nextSlug = next.slug ?? slug;
    if ((next.mode ?? mode) === 'business' && nextSlug) params.set('slug', nextSlug);

    setFresh(null);
    startTransition(() => router.push(`/insights?${params}`, { scroll: false }));
  }

  async function run() {
    // ยกเลิกคำขอก่อนหน้าที่อาจค้างอยู่ ไม่ให้สองคำตอบแข่งกันลงจอ
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);

    try {
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          scope: mode,
          months,
          end,
          businessSlug: mode === 'business' ? slug : undefined,
        }),
        signal: controller.signal,
      });
      const body = await res.json();

      // ข้อมูลไม่พอ ไม่ใช่ความผิดพลาด — บอกด้วยน้ำเสียงต่างจากตอนระบบล้ม
      if (res.status === 422) {
        toast(body.error, { icon: '📭' });
        return;
      }
      if (!res.ok) {
        toast.error(body.error ?? 'วิเคราะห์ไม่สำเร็จ');
        return;
      }

      setFresh({
        insight: body.insight,
        model: body.model,
        generatedAt: body.generatedAt,
        stale: false,
      });
      toast.success('วิเคราะห์เสร็จแล้ว');
    } catch (err) {
      if (err?.name !== 'AbortError') toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  /**
   * เลือกเดือนแล้วมีผลทันที — เดิมต้องกด "ดูช่วงนี้" อีกครั้ง คนที่เลือกเดือนแล้วกด
   * "วิเคราะห์" เลยได้บทวิเคราะห์ของช่วงเดิม (12 เดือน) โดยไม่รู้ตัว
   */
  function pickRange(next) {
    setDraft(next);
    if (next.from > next.to) return; // บอกใต้ช่องเลือกแล้ว รอให้แก้อีกฝั่ง
    const span = monthsBetween(next.from, next.to);
    if (span > MAX_RANGE_MONTHS) {
      toast.error(`เลือกได้ไม่เกิน ${MAX_RANGE_MONTHS} เดือนต่อครั้ง`);
      return;
    }
    go({ months: span, end: next.to === currentKey ? null : next.to });
  }

  const { summary, trend, byBusiness, byCategory, companies } = financial;
  const hasData = summary.revenue > 0 || summary.expense > 0;

  const scopeLabel = companyName ?? (companyCount > 1 ? `ทั้งเครือ ${companyCount} บริษัท` : 'บริษัทของคุณ');

  return (
    <div className="insights-print space-y-5">
      {/* ---- แท็บสามมุมมอง ----
          บนมือถือเรียงเป็นตารางสามช่อง ไม่ใช่แถบเลื่อน — แถบเลื่อนซ่อนแท็บหลังไว้
          นอกจอ คนที่เพิ่งเปิดหน้าจึงไม่รู้ว่ามีให้เลือกอีก (แบบเดียวกับหน้าหม้อโปรด) */}
      {/* ---- หัวรายงานตอนพิมพ์ — บนจอมีแท็บและตัวเลือกบอกอยู่แล้ว แต่กระดาษไม่มี
          คนที่ได้รับแผ่นพิมพ์ต้องรู้ว่าเป็นมุมมองไหน ของบริษัทอะไร ช่วงเดือนไหน ---- */}
      <div className="print-only">
        <h2 className="text-lg font-semibold">
          {TABS.find((t) => t.key === mode)?.label}
          {mode === 'business' && line ? ` — ${line.name}` : ''}
        </h2>
        <p className="text-sm">
          {scopeLabel} · ช่วง {rangeLabel} ({months} เดือน)
        </p>
        <p className="text-xs text-[var(--color-ink-muted)]" suppressHydrationWarning>พิมพ์เมื่อ {formatDateTimeTh(new Date())}</p>
      </div>

      <div className="no-print grid grid-cols-3 gap-2 sm:flex sm:items-center sm:gap-1 sm:border-b sm:border-[var(--color-line)]">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = mode === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => go({ mode: t.key })}
              disabled={pending}
              className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2.5 text-xs font-medium leading-tight text-center sm:flex-row sm:gap-1.5 sm:rounded-none sm:border-x-0 sm:border-t-0 sm:border-b-2 sm:-mb-px sm:px-3 sm:py-2 sm:text-sm sm:whitespace-nowrap ${
                active
                  ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)] text-[var(--color-brand)] sm:bg-transparent'
                  : 'border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] sm:border-transparent sm:bg-transparent'
              }`}
            >
              <Icon size={18} className="shrink-0 sm:size-[15px]" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* ---- ตัวเลือกช่วงเดือน · สายธุรกิจ · ปุ่มวิเคราะห์ ---- */}
      <div className="no-print flex flex-wrap items-center gap-3">
        <div className="flex gap-1">
          {RANGES.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setPicking(false);
                go({ months: m, end: null });
              }}
              disabled={pending}
              className={`px-3 py-1.5 text-sm rounded-md ${
                !custom && !picking && months === m
                  ? 'bg-[var(--color-brand)] text-white font-medium'
                  : 'text-[var(--color-ink-soft)] hover:bg-[var(--color-surface-muted)]'
              }`}
            >
              {m} เดือน
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setDraft({ from: range.from, to: range.to });
              setPicking((v) => !v || custom);
            }}
            disabled={pending}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-md ${
              custom || picking
                ? 'bg-[var(--color-brand)] text-white font-medium'
                : 'text-[var(--color-ink-soft)] hover:bg-[var(--color-surface-muted)]'
            }`}
          >
            <CalendarRange size={15} /> กำหนดเอง
          </button>
        </div>

        {picking ? (
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="select"
              style={{ width: 'auto' }}
              value={draft.from}
              onChange={(e) => pickRange({ ...draft, from: e.target.value })}
              disabled={pending}
              aria-label="ตั้งแต่เดือน"
            >
              {options.some((o) => o.key === draft.from) ? null : <option value={draft.from}>{draft.from}</option>}
              {options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className="text-sm text-[var(--color-ink-muted)]">ถึง</span>
            <select
              className="select"
              style={{ width: 'auto' }}
              value={draft.to}
              onChange={(e) => pickRange({ ...draft, to: e.target.value })}
              disabled={pending}
              aria-label="ถึงเดือน"
            >
              {options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
            {draft.from > draft.to ? (
              <span className="text-xs text-[var(--color-danger)]">เดือนเริ่มต้องไม่หลังเดือนสิ้นสุด</span>
            ) : null}
          </div>
        ) : null}

        {mode === 'business' ? (
          lines.length > 0 ? (
            <select
              className="select"
              style={{ width: 'auto' }}
              value={slug ?? ''}
              onChange={(e) => go({ slug: e.target.value })}
              disabled={pending}
              aria-label="เลือกสายธุรกิจ"
            >
              {lines.map((l) => (
                <option key={l.slug} value={l.slug}>
                  {l.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-sm text-[var(--color-ink-muted)]">ยังไม่มีสายธุรกิจที่เปิดใช้งาน</span>
          )
        ) : null}

        <span className="text-xs text-[var(--color-ink-muted)]">
          {pending ? 'กำลังโหลด…' : `ขอบเขต: ${scopeLabel} · ${rangeLabel}`}
        </span>

        <div className="ms-auto flex items-center gap-2">
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => window.print()}
            type="button"
            disabled={pending || busy}
            title="พิมพ์ หรือเลือก “บันทึกเป็น PDF” ในหน้าต่างพิมพ์"
          >
            <Printer size={15} /> พิมพ์รายงาน
          </button>
          {busy ? (
            <button className="btn btn-ghost btn-sm" onClick={stop} type="button">
              <CircleStop size={15} /> หยุด
            </button>
          ) : null}
          <button
            className="btn btn-primary btn-sm"
            onClick={run}
            type="button"
            disabled={busy || pending || !hasData || (mode === 'business' && !slug)}
          >
            {busy ? (
              <LoaderCircle size={15} className="animate-spin" />
            ) : insight ? (
              <RefreshCw size={15} />
            ) : (
              <BrainCircuit size={15} />
            )}
            {busy ? 'กำลังวิเคราะห์…' : insight ? 'วิเคราะห์ใหม่' : 'วิเคราะห์ด้วย AI'}
          </button>
        </div>
      </div>

      {!hasData ? (
        <Card>
          <EmptyState
            icon="ChartNoAxesCombined"
            title="ยังไม่มีข้อมูลการเงินในช่วงนี้"
            description="เลือกช่วงเดือนที่กว้างขึ้น หรือบันทึกการรับชำระ ปิดงานทริปรถตู้ จ่ายใบเบิก แล้วตัวเลขจะขึ้นเอง — AI วิเคราะห์จากตัวเลขจริงเท่านั้น ไม่เดาแทน"
          />
        </Card>
      ) : (
        <>
          {/* ---- ตัวเลขที่ส่งให้ AI ---- */}
          <Figures
            mode={mode}
            months={months}
            summary={summary}
            trend={trend}
            byBusiness={byBusiness}
            byCategory={byCategory}
            companies={companies}
            business={business}
            line={line}
            lineTrend={lineTrend}
          />

          {/* ---- ผลวิเคราะห์ ---- */}
          {insight ? (
            <InsightReport insight={insight} meta={shown} busy={busy} />
          ) : (
            <Card>
              <EmptyState
                icon="BrainCircuit"
                title="ยังไม่ได้วิเคราะห์มุมมองนี้"
                description={`กดปุ่ม "วิเคราะห์ด้วย AI" แล้วระบบจะส่งตัวเลขชุดข้างบนนี้ให้โมเดลตีความ พร้อมข้อเสนอแนะแยกหมวดการดำเนินงาน การตลาด การลดต้นทุน และการเงิน · ตัวเลขทุกตัวมาจากฐานข้อมูล โมเดลไม่ได้คิดเลขเอง`}
              />
            </Card>
          )}
        </>
      )}

      {/* ข้อจำกัดทางบัญชีสามข้อ — ชุดเดียวกับหน้า /financial และกับที่ส่งเข้า prompt
          ตัวเลขชุดเดียวกันต้องมาพร้อมข้อจำกัดชุดเดียวกัน ไม่ว่าใครเป็นคนสรุป */}
      <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
        <strong>รายรับนับตามเกณฑ์คงค้าง</strong> — นับในเดือนที่ให้บริการ/ส่งมอบงาน (ก่อน VAT) มัดจำของงานที่ยังไม่เกิดเป็นหนี้สิน ·
        <strong> รายจ่ายนับตอนเงินออก</strong> — ใบเบิกนับเมื่อจ่าย เงินทดรองนับเมื่อโอน ใบขอซื้อนับเมื่อสั่งซื้อ/โอนเงิน เงินเดือนนับเมื่อปิดรอบ ·
        รายงานนี้เป็นรายงานบริหารจากข้อมูลปฏิบัติการ ไม่ใช่งบการเงินที่ยื่นสรรพากร
      </p>
    </div>
  );
}

// ---------- ตัวเลขประกอบ ------------------------------------------------------

/**
 * ตัวเลขชุดเดียวกับที่ส่งเข้า prompt — วางข้างคำวิเคราะห์เพื่อให้ตรวจทานได้
 *
 * นี่คือวิธีจับโมเดลที่พูดตัวเลขผิด ซึ่งเป็นความผิดพลาดที่อันตรายที่สุดของหน้านี้
 * ถ้าคำวิเคราะห์อ้างกำไรที่ไม่ตรงกับกราฟข้าง ๆ คนอ่านเห็นทันทีโดยไม่ต้องเปิดหน้าอื่น
 */
function Figures({ mode, months, summary, trend, byBusiness, byCategory, companies, business, line, lineTrend = [] }) {
  const row = line ? business.rows.find((r) => r.slug === line.slug) : null;

  /**
   * โหมดธุรกิจแยก — แสดงเฉพาะสายที่เลือก
   *
   * เดิมขึ้นตัวเลขทั้งเครือ กราฟทุกสาย และตารางเทียบทุกสายไว้ใต้การ์ดของสายนี้
   * คนที่เลือกดู "thenext vip" อย่างเดียวจึงเห็นธุรกิจอื่นปนมาเต็มหน้า
   */
  if (mode === 'business') {
    if (!row) return null;
    return (
      <div className="space-y-5">
        <Card title={`${row.name} — ${months} เดือน`}>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Kpi label="รายรับ" value={row.revenue} />
            <Kpi
              label="ต้นทุน"
              value={row.cost}
              note={
                row.cost == null
                  ? 'ยังไม่บันทึกต้นทุน'
                  : row.allocatedCost > 0
                    ? `งานโดยตรง ${formatBaht(row.directCost ?? 0, { decimals: 0 })} + ใบเบิก/ทดรอง/จัดซื้อ ${formatBaht(row.allocatedCost, { decimals: 0 })}`
                    : null
              }
            />
            <Kpi
              label="กำไร"
              value={row.profit}
              danger={(row.profit ?? 0) < 0}
              note={row.profit == null ? 'คำนวณไม่ได้เพราะไม่มีต้นทุน' : null}
            />
            <Kpi label="จำนวนงาน" value={row.jobs} plain suffix=" งาน" />
          </div>
          {row.error ? (
            <p className="mt-3 text-xs text-[var(--color-danger)]">อ่านข้อมูลสายธุรกิจนี้ไม่สำเร็จ: {row.error}</p>
          ) : null}
        </Card>

        {lineTrend.length > 1 ? (
          <Card title="รายรับเทียบต้นทุนรายเดือน">
            <RevenueExpenseChart data={lineTrend.map((m) => ({ ...m, expense: m.cost ?? 0 }))} />
          </Card>
        ) : null}

        <Card title="รายเดือน" bodyClass="">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>เดือน</th>
                  <th className="num">รายรับ</th>
                  <th className="num">ต้นทุน</th>
                  <th className="num">กำไร</th>
                  <th className="num">จำนวนงาน</th>
                </tr>
              </thead>
              <tbody>
                {lineTrend.map((m) => (
                  <tr key={m.key}>
                    <td>{m.label}</td>
                    <td className="num tnum">{formatBaht(m.revenue, { decimals: 0 })}</td>
                    <td className="num tnum">{m.cost == null ? '—' : formatBaht(m.cost, { decimals: 0 })}</td>
                    <td className={`num tnum ${(m.profit ?? 0) < 0 ? 'text-[var(--color-danger)]' : ''}`}>
                      {m.profit == null ? '—' : formatBaht(m.profit, { decimals: 0 })}
                    </td>
                    <td className="num tnum">{m.jobs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Kpi label={`รายรับ ${months} เดือน`} value={summary.revenue} />
        <Kpi label={`รายจ่าย ${months} เดือน`} value={summary.expense} />
        <Kpi label="กำไรสุทธิ" value={summary.profit} danger={summary.profit < 0} />
        <Kpi label="อัตรากำไร" value={summary.margin} suffix="%" danger={(summary.margin ?? 0) < 0} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card title="รายรับเทียบรายจ่าย">
          <RevenueExpenseChart data={trend} />
        </Card>
        <Card title="กำไรสุทธิรายเดือน">
          <ProfitChart data={trend} />
        </Card>
      </div>

      {/* โหมดการเงินเจาะลึกขึ้น: อัตรากำไรรายเดือนและค่าใช้จ่ายแยกหมวด
          โหมดภาพรวมเน้นว่าเงินมาจากธุรกิจไหน */}
      {mode === 'finance' ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="อัตรากำไรรายเดือน">
            <MarginChart data={trend} />
          </Card>
          <Card title={`ค่าใช้จ่ายแยกหมวด (${months} เดือน)`}>
            {byCategory.length > 0 ? (
              <SharePie data={byCategory} />
            ) : (
              <EmptyState icon="PieChart" title="ยังไม่มีค่าใช้จ่ายบันทึกไว้" />
            )}
          </Card>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="รายรับแยกตามสายธุรกิจรายเดือน">
            {byBusiness.length > 0 ? (
              <BusinessStackChart data={trend} />
            ) : (
              <EmptyState icon="Building2" title="ยังไม่มีรายรับ" />
            )}
          </Card>
          <Card title={`สัดส่วนรายรับตามสายธุรกิจ (${months} เดือน)`}>
            {byBusiness.length > 0 ? (
              <SharePie data={byBusiness} />
            ) : (
              <EmptyState icon="PieChart" title="ยังไม่มีรายรับ" />
            )}
          </Card>
        </div>
      )}

      {/* งบแยกนิติบุคคล — ตารางที่ทำให้เห็นว่าบริษัทไหนแบกใคร ซึ่งยอดรวมกลบไว้
          ขึ้นเฉพาะตอนดูทั้งเครือ (financialOverview คืน null เมื่อมีบริษัทเดียว) */}
      {companies ? <CompanyTable data={companies} months={months} /> : null}

      <Card title={`กำไร–ต้นทุนรายสายธุรกิจ (${months} เดือน)`}>
        <BusinessTable business={business} />
      </Card>
    </div>
  );
}

function CompanyTable({ data, months }) {
  return (
    <Card title="งบแยกตามบริษัท" action={<span className="text-xs text-[var(--color-ink-muted)]">{months} เดือน</span>}>
      <div className="table-wrap -mx-4 -mb-4">
        <table className="table">
          <thead>
            <tr>
              <th>บริษัท</th>
              <th className="num">รายรับ</th>
              <th className="num">รายจ่าย</th>
              <th className="num">กำไร</th>
              <th className="num">อัตรากำไร</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id ?? r.code}>
                <td>
                  <span className="font-medium">{r.code}</span>
                  <span className="block text-xs text-[var(--color-ink-muted)]">{r.name}</span>
                </td>
                <td className="num tnum">{formatBaht(r.revenue, { decimals: 0 })}</td>
                <td className="num tnum">{formatBaht(r.expense, { decimals: 0 })}</td>
                <td className={`num tnum font-semibold ${r.profit < 0 ? 'text-[var(--color-danger)]' : ''}`}>
                  {formatBaht(r.profit, { decimals: 0 })}
                </td>
                <td className={`num tnum ${(r.margin ?? 0) < 0 ? 'text-[var(--color-danger)]' : ''}`}>
                  {r.margin == null ? '—' : `${r.margin}%`}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="font-semibold">รวมทั้งเครือ</td>
              <td className="num tnum">{formatBaht(data.totals.revenue, { decimals: 0 })}</td>
              <td className="num tnum">{formatBaht(data.totals.expense, { decimals: 0 })}</td>
              <td className={`num tnum font-semibold ${data.totals.profit < 0 ? 'text-[var(--color-danger)]' : ''}`}>
                {formatBaht(data.totals.profit, { decimals: 0 })}
              </td>
              <td className="num tnum">{data.totals.margin == null ? '—' : `${data.totals.margin}%`}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

/**
 * ตารางรายสายธุรกิจ — แยก "ยังไม่บันทึกต้นทุน" ออกจาก "ต้นทุนศูนย์" ให้ชัด
 *
 * ถ้าแสดง cost: null เป็น 0 สายที่ยังไม่ลงต้นทุน (เช่าสถานที่ไม่มีคอลัมน์ต้นทุนเลย)
 * จะกลายเป็นธุรกิจกำไร 100% ที่ดีที่สุดในเครือ ซึ่งผิดและชวนให้ตัดสินใจผิด
 */
function BusinessTable({ business }) {
  const { rows, totals } = business;
  if (!rows.length) return <EmptyState icon="Building2" title="ยังไม่มีสายธุรกิจที่เปิดใช้งาน" />;

  return (
    <>
      <div className="table-wrap -mx-4">
        <table className="table">
          <thead>
            <tr>
              <th>สายธุรกิจ</th>
              <th className="num">รายรับ</th>
              <th className="num">ต้นทุน</th>
              <th className="num">กำไร</th>
              <th className="num">อัตรากำไร</th>
              <th className="num">งาน</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.slug}>
                <td className="whitespace-nowrap">
                  <span className="inline-flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full" style={{ background: r.colorHex ?? '#94A3B8' }} />
                    {r.name}
                  </span>
                </td>
                <td className="num tnum">{formatBaht(r.revenue, { decimals: 0 })}</td>
                <td className="num tnum">
                  {r.cost == null ? (
                    <span className="text-[var(--color-warn)]">ยังไม่บันทึกต้นทุน</span>
                  ) : (
                    <>
                      {formatBaht(r.cost, { decimals: 0 })}
                      {r.allocatedCost > 0 ? (
                        <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">
                          รวมใบเบิก/ทดรอง/จัดซื้อ {formatBaht(r.allocatedCost, { decimals: 0 })}
                        </span>
                      ) : null}
                    </>
                  )}
                </td>
                <td className={`num tnum font-semibold ${(r.profit ?? 0) < 0 ? 'text-[var(--color-danger)]' : ''}`}>
                  {r.profit == null ? '—' : formatBaht(r.profit, { decimals: 0 })}
                </td>
                <td className={`num tnum ${(r.margin ?? 0) < 0 ? 'text-[var(--color-danger)]' : ''}`}>
                  {r.margin == null ? '—' : `${r.margin}%`}
                </td>
                <td className="num tnum">{r.jobs}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="font-semibold">รวม</td>
              <td className="num tnum">{formatBaht(totals.revenue, { decimals: 0 })}</td>
              <td className="num tnum">{formatBaht(totals.cost, { decimals: 0 })}</td>
              <td className={`num tnum font-semibold ${totals.profit < 0 ? 'text-[var(--color-danger)]' : ''}`}>
                {formatBaht(totals.profit, { decimals: 0 })}
              </td>
              <td className="num">—</td>
              <td className="num tnum">{totals.jobs}</td>
            </tr>
            {/* ค่าใช้จ่ายที่ไม่ได้เป็นของสายใด — หักจากกำไรรวมของทุกสายก่อนเป็นกำไรของบริษัท */}
            {business.overhead?.office > 0 || business.overhead?.unassigned > 0 ? (
              <>
                <tr className="text-[var(--color-ink-soft)]">
                  <td>หัก ค่าใช้จ่ายทั่วไปภายในออฟฟิศ</td>
                  <td />
                  <td className="num tnum">{formatBaht(business.overhead.office, { decimals: 0 })}</td>
                  <td className="num tnum">−{formatBaht(business.overhead.office, { decimals: 0 })}</td>
                  <td colSpan={2} />
                </tr>
                {business.overhead.unassigned > 0 ? (
                  <tr className="text-[var(--color-warn)]">
                    <td>หัก ค่าใช้จ่ายที่ยังไม่ระบุธุรกิจ</td>
                    <td />
                    <td className="num tnum">{formatBaht(business.overhead.unassigned, { decimals: 0 })}</td>
                    <td className="num tnum">−{formatBaht(business.overhead.unassigned, { decimals: 0 })}</td>
                    <td colSpan={2} className="text-xs">ระบุธุรกิจที่หน้าใบเบิก/ทดรอง/ขอซื้อ</td>
                  </tr>
                ) : null}
                <tr className="font-semibold">
                  <td>กำไรหลังหักค่าใช้จ่ายส่วนกลาง</td>
                  <td />
                  <td />
                  <td className="num tnum">
                    {formatBaht(totals.profit - business.overhead.office - business.overhead.unassigned, { decimals: 0 })}
                  </td>
                  <td colSpan={2} />
                </tr>
              </>
            ) : null}
          </tfoot>
        </table>
      </div>

      {!totals.costComplete ? (
        <p className="mt-3 text-xs text-[var(--color-warn)] flex items-start gap-1.5">
          <TriangleAlert size={14} className="shrink-0 mt-0.5" />
          <span>
            กำไรรวมของตารางนี้สูงกว่าความจริง เพราะยังมีสายธุรกิจที่ไม่ได้บันทึกต้นทุน —{' '}
            {rows.filter((r) => r.cost == null).map((r) => r.name).join(' · ')} · AI ได้รับคำเตือนข้อนี้ไปด้วย
          </span>
        </p>
      ) : null}
    </>
  );
}

function Kpi({ label, value, suffix, note, danger, plain }) {
  return (
    <div className="card">
      <div className="card-body">
        <p className="text-xs text-[var(--color-ink-muted)]">{label}</p>
        <p className={`text-xl font-bold tnum mt-1 ${danger ? 'text-[var(--color-danger)]' : ''}`}>
          {value == null
            ? '—'
            : plain
              ? `${value}${suffix ?? ''}`
              : suffix === '%'
                ? `${value}%`
                : formatBaht(value, { decimals: 0 })}
        </p>
        {note ? <p className="text-xs text-[var(--color-warn)] mt-0.5">{note}</p> : null}
      </div>
    </div>
  );
}

// ---------- ผลวิเคราะห์ -------------------------------------------------------

/**
 * รายงานจากโมเดล — JSON มีโครงสร้าง ไม่ใช่ Markdown ก้อนเดียว
 *
 * เรียง findings ก่อน recommendations เพราะคนอ่านต้องเชื่อข้อสังเกตก่อนจะยอมทำ
 * ตามข้อเสนอแนะ และข้อเสนอแนะจัดกลุ่มตามหมวดแล้วเรียงตามผลกระทบ เพื่อให้
 * "สิ่งที่ควรทำก่อน" อยู่บนสุดของแต่ละหมวดโดยไม่ต้องอ่านทั้งรายการ
 */
function InsightReport({ insight, meta, busy }) {
  const grouped = useMemo(() => {
    const map = new Map();
    for (const r of insight.recommendations ?? []) {
      const area = AREA_ORDER.includes(r.area) ? r.area : 'other';
      if (!map.has(area)) map.set(area, []);
      map.get(area).push(r);
    }
    for (const list of map.values()) {
      list.sort((a, b) => (IMPACT_RANK[a.impact] ?? 3) - (IMPACT_RANK[b.impact] ?? 3));
    }
    return AREA_ORDER.filter((a) => map.has(a)).map((a) => [a, map.get(a)]);
  }, [insight]);

  const health = insight.health ?? 'watch';
  const HealthIcon = health === 'good' ? CircleCheck : health === 'risk' ? TriangleAlert : Eye;
  const healthClass =
    health === 'good'
      ? 'text-[var(--color-ok)] border-[var(--color-ok)]'
      : health === 'risk'
        ? 'text-[var(--color-danger)] border-[var(--color-danger)]'
        : 'text-[var(--color-warn)] border-[var(--color-warn)]';

  return (
    <div className={`space-y-5 ${busy ? 'opacity-60' : ''}`}>
      {/* ---- พาดหัว ---- */}
      <Card>
        <div className="flex items-start gap-3">
          <span
            className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${healthClass}`}
          >
            <HealthIcon size={14} /> {HEALTH_LABELS[health] ?? health}
          </span>
          <div className="min-w-0">
            <h3 className="text-base font-semibold leading-snug">{insight.headline}</h3>
            <p className="mt-1 text-sm text-[var(--color-ink-soft)] leading-relaxed">{insight.summary}</p>
          </div>
        </div>

        {/* ---- ที่มาของผล: รุ่น เวลา และคำเตือนเมื่อข้อมูลขยับไปแล้ว ---- */}
        <div className="mt-4 pt-3 border-t border-[var(--color-line)] text-xs text-[var(--color-ink-muted)] flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1">
            <Clock size={12} /> วิเคราะห์เมื่อ {formatDateTimeTh(meta.generatedAt)}
          </span>
          <span>รุ่น {meta.model}</span>
        </div>

        {meta.stale ? (
          <p className="mt-2 text-xs text-[var(--color-warn)] flex items-start gap-1.5">
            <TriangleAlert size={14} className="shrink-0 mt-0.5" />
            <span>
              ตัวเลขในระบบเปลี่ยนไปแล้วหลังการวิเคราะห์ครั้งนี้ — ข้อสรุปข้างบนอ้างข้อมูลชุดเก่า
              กด &ldquo;วิเคราะห์ใหม่&rdquo; เพื่อให้ตรงกับตัวเลขปัจจุบัน
            </span>
          </p>
        ) : null}
      </Card>

      {/* ---- ข้อสังเกต ---- */}
      {insight.findings?.length ? (
        <Card title="ข้อสังเกตจากตัวเลข">
          <ul className="space-y-3.5">
            {insight.findings.map((f, i) => (
              <li key={i} className="flex items-start gap-2.5">
                <span
                  className={`shrink-0 mt-1.5 w-2 h-2 rounded-full ${
                    f.severity === 'high'
                      ? 'bg-[var(--color-danger)]'
                      : f.severity === 'medium'
                        ? 'bg-[var(--color-warn)]'
                        : 'bg-[var(--color-ink-muted)]'
                  }`}
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {f.title}
                    <span className="ms-2 text-xs font-normal text-[var(--color-ink-muted)]">
                      {SEVERITY_LABEL[f.severity] ?? f.severity}
                    </span>
                  </p>
                  <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">{f.detail}</p>
                  {/* หลักฐานเป็นตัวเลขที่อ้าง — ให้ผู้อ่านย้อนตรวจกับตารางข้างบนได้ */}
                  {f.evidence ? (
                    <p className="mt-0.5 text-xs text-[var(--color-ink-muted)] tnum">อ้างจาก: {f.evidence}</p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* ---- ข้อเสนอแนะแยกหมวด ---- */}
      {grouped.length ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {grouped.map(([area, items]) => {
            const Icon = AREA_ICON[area] ?? Lightbulb;
            return (
              <Card
                key={area}
                title={
                  <span className="inline-flex items-center gap-2">
                    <Icon size={15} className="text-[var(--color-brand)]" /> {AREA_LABELS[area] ?? area}
                  </span>
                }
                action={<span className="text-xs text-[var(--color-ink-muted)]">{items.length} ข้อ</span>}
              >
                <ol className="space-y-3.5">
                  {items.map((r, i) => (
                    <li key={i}>
                      <p className="text-sm font-medium">{r.action}</p>
                      <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">{r.why}</p>
                      <p className="mt-1 flex flex-wrap gap-1.5">
                        <Chip tone={r.impact === 'high' ? 'brand' : undefined}>
                          {IMPACT_LABEL[r.impact] ?? r.impact}
                        </Chip>
                        <Chip>{EFFORT_LABEL[r.effort] ?? r.effort}</Chip>
                        <Chip tone={r.horizon === 'now' ? 'warn' : undefined}>
                          {HORIZON_LABEL[r.horizon] ?? r.horizon}
                        </Chip>
                      </p>
                    </li>
                  ))}
                </ol>
              </Card>
            );
          })}
        </div>
      ) : null}

      {/* ---- ความเสี่ยง และ ข้อมูลที่ขาด ---- */}
      <div className="grid gap-5 lg:grid-cols-2">
        {insight.risks?.length ? (
          <Card title="ความเสี่ยงที่ควรเฝ้าดู">
            <ul className="space-y-3">
              {insight.risks.map((r, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <TriangleAlert size={15} className="shrink-0 mt-0.5 text-[var(--color-warn)]" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{r.title}</p>
                    <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">{r.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {/* ข้อมูลที่ขาด = รายการสิ่งที่ควรไปเพิ่มการบันทึก มีค่ากับผู้บริหารจริง
            เพราะบอกว่ารอบหน้าจะวิเคราะห์ได้ลึกขึ้นถ้าลงข้อมูลตรงไหน */}
        {insight.dataGaps?.length ? (
          <Card title="ข้อมูลที่ยังขาด ทำให้วิเคราะห์ได้ไม่เต็มที่">
            <ul className="space-y-2">
              {insight.dataGaps.map((g, i) => (
                <li key={i} className="flex items-start gap-2.5 text-sm">
                  <CircleHelp size={15} className="shrink-0 mt-0.5 text-[var(--color-ink-muted)]" />
                  <span className="text-[var(--color-ink-soft)]">{g}</span>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

function Chip({ children, tone }) {
  const cls =
    tone === 'brand'
      ? 'bg-[var(--color-brand-soft)] text-[var(--color-brand)]'
      : tone === 'warn'
        ? 'bg-[var(--color-warn-soft,var(--color-surface-muted))] text-[var(--color-warn)]'
        : 'bg-[var(--color-surface-muted)] text-[var(--color-ink-soft)]';
  return <span className={`inline-block rounded px-1.5 py-0.5 text-[0.6875rem] font-medium ${cls}`}>{children}</span>;
}
