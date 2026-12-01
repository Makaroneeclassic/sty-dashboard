'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Download, FileArchive, Printer, ReceiptText, LoaderCircle, ChevronLeft, ChevronRight } from 'lucide-react';
import { MAX_RANGE_DAYS, previousMonth, todayTh } from '@/lib/accounting-shared';

const MONTHS_TH = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

/** ย้อนหลัง 5 ปี ใหม่สุดอยู่บน — ปีเป็น พ.ศ. */
function monthOptions() {
  const out = [];
  let ym = todayTh().slice(0, 7);
  for (let i = 0; i < 60; i += 1) {
    const [y, m] = ym.split('-').map(Number);
    out.push({ key: ym, label: `${MONTHS_TH[m - 1]} ${y + 543}` });
    ym = previousMonth(ym);
  }
  return out;
}

function nextMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * แถบตัวเลือกของห้องผู้ตรวจบัญชี
 *
 * ตัวเลือกทั้งหมดถูกเขียนลง URL แล้วให้เซิร์ฟเวอร์คำนวณใหม่ — ปุ่มดาวน์โหลดจึงใช้
 * ช่วงและหมวดชุดเดียวกับตัวเลขที่เห็นบนจอเสมอ (อ่านจาก props ที่เซิร์ฟเวอร์ส่งมา
 * ไม่ใช่จาก state ที่ยังไม่ได้กด "ดูสรุป")
 */
export default function AccountingToolbar({ range, categories, allowed, fileCount, canPrintSales, scopeLabel }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const options = useMemo(() => monthOptions(), []);

  const [mode, setMode] = useState(range.mode);
  const [month, setMonth] = useState(range.month ?? range.fromMonth);
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [cats, setCats] = useState(categories);

  const query = (r = { mode, month, from, to }, c = cats) => {
    const p = new URLSearchParams();
    if (r.mode === 'month') p.set('month', r.month);
    else {
      p.set('from', r.from);
      p.set('to', r.to);
    }
    p.set('cats', c.join(','));
    return p.toString();
  };

  // ลิงก์ดาวน์โหลดผูกกับสิ่งที่แสดงอยู่ ไม่ใช่สิ่งที่กำลังแก้
  const applied = query(
    { mode: range.mode, month: range.month, from: range.from, to: range.to },
    categories
  );
  const dirty = applied !== query();

  function apply(next) {
    const r = { mode, month, from, to, ...next };
    if (r.mode === 'range') {
      if (!r.from || !r.to) return toast.error('กรุณาเลือกวันที่ให้ครบ');
      if (r.from > r.to) return toast.error('วันเริ่มต้องไม่หลังวันสิ้นสุด');
      const days = (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 + 1;
      if (days > MAX_RANGE_DAYS) return toast.error(`เลือกได้ไม่เกิน ${MAX_RANGE_DAYS} วันต่อครั้ง`);
    }
    if (cats.length === 0) return toast.error('เลือกอย่างน้อยหนึ่งหมวด');
    startTransition(() => router.push(`/accounting?${query(r)}`, { scroll: false }));
  }

  function shiftMonth(step) {
    const next = step < 0 ? previousMonth(month) : nextMonth(month);
    if (next > options[0].key) return;
    setMonth(next);
    apply({ mode: 'month', month: next });
  }

  const toggle = (key) => setCats((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]));

  return (
    <div className="card no-print">
      <div className="card-body space-y-4">
        {/* ---- ช่วงเวลา ---- */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex rounded-lg border border-[var(--color-line)] p-0.5">
            {[
              ['month', 'รายเดือน'],
              ['range', 'ช่วงวันที่'],
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setMode(k)}
                className={`px-3 py-1.5 text-sm rounded-md ${
                  mode === k ? 'bg-[var(--color-brand)] text-white font-medium' : 'text-[var(--color-ink-soft)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'month' ? (
            <div className="flex items-center gap-1">
              <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => shiftMonth(-1)} aria-label="เดือนก่อนหน้า">
                <ChevronLeft size={16} />
              </button>
              <select
                className="select"
                style={{ width: 'auto' }}
                value={month}
                onChange={(e) => {
                  setMonth(e.target.value);
                  apply({ mode: 'month', month: e.target.value });
                }}
                aria-label="เดือน"
              >
                {options.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-ghost btn-sm px-2 disabled:opacity-40"
                onClick={() => shiftMonth(1)}
                disabled={month >= options[0].key}
                aria-label="เดือนถัดไป"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <input type="date" className="input" style={{ width: 'auto' }} value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="ตั้งแต่วันที่" />
              <span className="text-sm text-[var(--color-ink-muted)]">ถึง</span>
              <input type="date" className="input" style={{ width: 'auto' }} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="ถึงวันที่" />
            </div>
          )}

          <span className="text-xs text-[var(--color-ink-muted)]">ขอบเขต: {scopeLabel}</span>
        </div>

        {/* ---- หมวด ---- */}
        <fieldset>
          <legend className="text-sm font-medium mb-2">หมวดเอกสาร</legend>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {allowed.map((c) => (
              <label key={c.key} className="flex items-start gap-2 text-sm rounded-lg border border-[var(--color-line)] px-3 py-2 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={cats.includes(c.key)} onChange={() => toggle(c.key)} />
                <span>
                  {c.label}
                  <span className="block text-xs text-[var(--color-ink-muted)]">{c.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {/* ---- การกระทำ ---- */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--color-line)]">
          <button type="button" className="btn btn-primary btn-sm mt-3" onClick={() => apply()} disabled={pending}>
            {pending ? <LoaderCircle size={15} className="animate-spin" /> : null}
            {dirty ? 'ดูสรุปตามตัวเลือกนี้' : 'คำนวณใหม่'}
          </button>

          <span className="mt-3 flex flex-wrap gap-2 ms-auto">
            {dirty ? (
              <span className="self-center text-xs text-[var(--color-warn)]">กด “ดูสรุป” ก่อน ปุ่มดาวน์โหลดใช้ตัวเลือกที่แสดงอยู่</span>
            ) : null}
            <a
              href={`/api/accounting/archive?${applied}`}
              className="btn btn-secondary btn-sm"
              onClick={() => toast('กำลังเตรียมไฟล์ ZIP — ชุดใหญ่อาจใช้เวลาหลายนาที', { icon: '📦' })}
            >
              <FileArchive size={15} /> ดาวน์โหลดเอกสารทั้งหมด (ZIP · {fileCount.toLocaleString('th-TH')} ไฟล์)
            </a>
            {canPrintSales ? (
              <a href={`/accounting/print?${applied}`} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
                <ReceiptText size={15} /> พิมพ์เอกสารขายทั้งชุด / PDF
              </a>
            ) : null}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}>
              <Printer size={15} /> พิมพ์หน้าสรุป
            </button>
          </span>
        </div>
        <p className="text-xs text-[var(--color-ink-muted)] flex items-center gap-1">
          <Download size={12} /> ZIP มีตัวเอกสารทุกใบเป็น PDF (ใบแจ้งหนี้/ใบกำกับภาษี · ใบเบิก · เงินทดรอง · ใบขอซื้อ · สรุปและสลิปเงินเดือน) + ไฟล์แนบจริงทุกใบ (ใบเสร็จ · สลิป · ใบ 50 ทวิ · สำเนาบัตร · สเตทเม้น) + ทะเบียน CSV และสรุปบัญชี แยกโฟลเดอร์ตามหมวด
        </p>
      </div>
    </div>
  );
}
