'use client';

import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Wrench } from 'lucide-react';
import { Card } from '@/components/ui';
import { formatBaht } from '@/lib/thai';
import { thaiDayKey } from '@/lib/film-jobs';

const DAY_LABELS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const MONTHS_TH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const DAY = 86_400_000;

const TONE = {
  scheduled: 'bg-[var(--color-info-soft)] text-[var(--color-info)]',
  in_progress: 'bg-[var(--color-warn-soft)] text-[var(--color-warn)]',
  completed: 'bg-[var(--color-ok-soft)] text-[var(--color-ok)]',
  claim: 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]',
};

/**
 * ปฏิทินงานติดตั้ง (แบบปฏิทินจัดส่งของหม้อโปรด) — ทีมช่างต้องเห็นว่าวันไหนมีกี่งาน
 *
 * งานหลายวัน (มีวันคาดว่าเสร็จ) ขึ้นทุกวันในช่วงนั้น · นัดเข้าแก้งานเคลมขึ้นเป็นสีแดง
 * งานที่ยกเลิกไม่แสดง
 */
export default function FilmCalendar({ jobs, onOpen }) {
  const [cursor, setCursor] = useState(() => {
    const t = thaiDayKey(new Date());
    return { year: Number(t.slice(0, 4)), month: Number(t.slice(5, 7)) - 1 };
  });

  const byDay = useMemo(() => {
    const map = new Map();
    const push = (key, entry) => {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(entry);
    };
    for (const j of jobs) {
      if (j.status === 'cancelled') continue;
      const start = new Date(j.scheduledAt).getTime();
      const endKey = thaiDayKey(j.scheduledEndAt ?? j.scheduledAt);
      // เดินทีละวันตามวันที่ไทย (ไม่ใช่ทีละ 24 ชม. จากเวลานัด) — งานเสร็จเช้าวันถัดไปต้องขึ้นวันนั้นด้วย
      for (let t = start, n = 0; thaiDayKey(t) <= endKey && n < 31; t += DAY, n++) {
        push(thaiDayKey(t), { kind: j.status, job: j, time: n === 0 ? j.scheduledAt : null, label: j.customerName });
      }
      for (const c of j.claims ?? []) {
        if (c.scheduledAt && ['open', 'scheduled'].includes(c.status)) {
          push(thaiDayKey(c.scheduledAt), { kind: 'claim', job: j, time: c.scheduledAt, label: `เคลม · ${j.customerName}` });
        }
      }
    }
    for (const list of map.values()) list.sort((a, b) => String(a.time ?? '').localeCompare(String(b.time ?? '')));
    return map;
  }, [jobs]);

  const ym = `${cursor.year}-${String(cursor.month + 1).padStart(2, '0')}`;
  const first = new Date(Date.UTC(cursor.year, cursor.month, 1));
  const daysInMonth = new Date(Date.UTC(cursor.year, cursor.month + 1, 0)).getUTCDate();
  const cells = [...Array.from({ length: first.getUTCDay() }, () => null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  const todayKey = thaiDayKey(new Date());

  const monthJobs = jobs.filter((j) => j.status !== 'cancelled' && thaiDayKey(j.scheduledAt).startsWith(ym));
  const monthValue = monthJobs.reduce((s, j) => s + Number(j.amount ?? 0), 0);
  const monthSqft = monthJobs.reduce((s, j) => s + Number(j.totalSqft ?? 0), 0);
  const monthDone = monthJobs.filter((j) => j.status === 'completed').length;

  const shift = (delta) =>
    setCursor(({ year, month }) => {
      const d = new Date(Date.UTC(year, month + delta, 1));
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
    });

  const time = (v) => {
    if (!v) return '';
    const s = new Date(new Date(v).getTime() + 7 * 3600_000).toISOString().slice(11, 16);
    return s === '00:00' ? '' : `${s} `;
  };

  return (
    <Card
      title={`ปฏิทินงานติดตั้ง · ${MONTHS_TH[cursor.month]} ${cursor.year + 543}`}
      action={
        <div className="flex items-center gap-1">
          <button className="btn btn-ghost btn-sm px-2" onClick={() => shift(-1)} aria-label="เดือนก่อนหน้า">
            <ChevronLeft size={16} />
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              const t = thaiDayKey(new Date());
              setCursor({ year: Number(t.slice(0, 4)), month: Number(t.slice(5, 7)) - 1 });
            }}
          >
            เดือนนี้
          </button>
          <button className="btn btn-ghost btn-sm px-2" onClick={() => shift(1)} aria-label="เดือนถัดไป">
            <ChevronRight size={16} />
          </button>
        </div>
      }
    >
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[var(--color-ink-soft)] mb-3">
        <span className="inline-flex items-center gap-1.5">
          <Wrench size={14} /> งานติดตั้ง <span className="font-semibold text-[var(--color-ink)]">{monthJobs.length}</span> งาน (เสร็จ {monthDone})
        </span>
        <span>
          พื้นที่รวม <span className="font-semibold text-[var(--color-ink)] tnum">{Math.round(monthSqft).toLocaleString('th-TH')}</span> ตร.ฟ.
        </span>
        <span>
          มูลค่ารวม <span className="font-semibold text-[var(--color-ink)]">{formatBaht(monthValue, { decimals: 0 })}</span>
        </span>
        <span className="flex flex-wrap gap-2 text-xs">
          <span className={`rounded px-1.5 ${TONE.scheduled}`}>นัดแล้ว</span>
          <span className={`rounded px-1.5 ${TONE.in_progress}`}>กำลังติดตั้ง</span>
          <span className={`rounded px-1.5 ${TONE.completed}`}>เสร็จ</span>
          <span className={`rounded px-1.5 ${TONE.claim}`}>นัดแก้เคลม</span>
        </span>
      </p>

      <div className="table-wrap">
        <div className="min-w-[42rem]">
          <div className="grid grid-cols-7 gap-1 mb-1">
            {DAY_LABELS.map((d) => (
              <div key={d} className="text-center text-xs font-medium text-[var(--color-ink-muted)] py-1">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((day, index) => {
              if (day === null) return <div key={`pad-${index}`} />;
              const key = `${ym}-${String(day).padStart(2, '0')}`;
              const list = byDay.get(key) ?? [];
              const isToday = key === todayKey;
              return (
                <div key={key} className={`min-h-24 rounded-lg border p-1.5 ${isToday ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)]' : 'border-[var(--color-line)]'}`}>
                  <div className="flex items-baseline justify-between">
                    <span className={`text-xs tnum ${isToday ? 'font-bold text-[var(--color-brand)]' : 'text-[var(--color-ink-muted)]'}`}>{day}</span>
                    {list.length > 0 ? <span className="text-[0.625rem] tnum text-[var(--color-ink-muted)]">{list.length} งาน</span> : null}
                  </div>
                  <div className="mt-1 space-y-1">
                    {list.slice(0, 3).map((e, i) => (
                      <button
                        key={`${e.job.id}-${i}`}
                        type="button"
                        onClick={() => onOpen(e.job.id)}
                        className={`w-full text-start rounded px-1 py-0.5 text-[0.6875rem] leading-tight hover:opacity-80 ${TONE[e.kind] ?? TONE.scheduled}`}
                        title={`${e.job.jobNumber} · ${e.job.siteName ?? ''} · ${e.job.installerName ?? 'ยังไม่ระบุช่าง'}`}
                      >
                        <span className="tnum opacity-80">{time(e.time)}</span>
                        <span className="font-medium">{e.label}</span>
                      </button>
                    ))}
                    {list.length > 3 ? <p className="text-[0.625rem] text-[var(--color-ink-muted)] px-1">และอีก {list.length - 3} งาน</p> : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Card>
  );
}
