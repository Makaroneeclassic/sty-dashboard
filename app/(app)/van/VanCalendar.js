'use client';

import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatBaht, TZ } from '@/lib/thai';

const WEEKDAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

const STATUS_TONE = {
  PENDING: 'bg-[var(--color-warn-soft)] text-[var(--color-warn)]',
  CONFIRMED: 'bg-[var(--color-brand-soft)] text-[var(--color-brand)]',
  IN_PROGRESS: 'bg-[var(--color-info-soft)] text-[var(--color-info)]',
  COMPLETED: 'bg-[var(--color-ok-soft)] text-[var(--color-ok)]',
};

/**
 * ปฏิทินงานรถตู้
 *
 * งานหนึ่งงานกินหลายวัน (รับวันจันทร์ คืนวันพุธ) จึงถูกวางลงทุกวันที่คาบเกี่ยว
 * ไม่ใช่เฉพาะวันรับรถ — คนดูปฏิทินอยากรู้ว่า "วันพุธรถว่างไหม" ไม่ใช่ "วันพุธมีใครมารับรถ"
 *
 * เดือนที่แสดงเปลี่ยนได้ในเครื่องโดยไม่ต้องยิงเซิร์ฟเวอร์ใหม่ เพราะหน้าแม่ส่ง
 * รายการของช่วงกว้างมาแล้ว การกดเปลี่ยนเดือนไป–มาจึงทันที
 */
export default function VanCalendar({ bookings, showMoney = false }) {
  const [cursor, setCursor] = useState(() => startOfMonth(new Date()));
  const [selected, setSelected] = useState(null);

  const byDay = useMemo(() => {
    const map = new Map();
    for (const b of bookings) {
      const from = new Date(b.startAt);
      const to = new Date(b.endAt ?? b.startAt);
      for (let d = startOfDay(from); d <= to; d = new Date(d.getTime() + 86_400_000)) {
        const key = dayKey(d);
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(b);
      }
    }
    return map;
  }, [bookings]);

  const cells = useMemo(() => buildGrid(cursor), [cursor]);
  const todayKey = dayKey(new Date());
  const selectedItems = selected ? (byDay.get(selected) ?? []) : [];

  /**
   * สรุปเงินของเดือน — นับงานตามวันรับรถ (งานข้ามเดือนนับที่เดือนเริ่ม ไม่นับซ้ำสองเดือน)
   *
   * ต้นทุนรถตู้รู้ตอนรีวิวปิดงานเท่านั้น (ค่าน้ำมัน ทางด่วน ค่าคนขับจริง) ไม่มีตัวเลขประเมิน
   * ล่วงหน้าเหมือนหม้อโปรด กำไรจึงคิดเฉพาะงานที่ปิดแล้ว และบอกว่ายังเหลือกี่งาน —
   * เอามูลค่าทั้งเดือนลบต้นทุนเฉพาะงานที่ปิดจะได้กำไรที่สูงเกินจริง
   */
  const month = useMemo(() => {
    const rows = bookings.filter((b) => {
      const d = new Date(b.startAt);
      return d.getFullYear() === cursor.getFullYear() && d.getMonth() === cursor.getMonth();
    });
    const valueOf = (b) => Number(b.trip?.quotedTotal ?? b.amount ?? 0);
    const closed = rows.filter((b) => b.trip?.actualTotalCost != null);
    const closedValue = closed.reduce((s, b) => s + valueOf(b), 0);
    const cost = closed.reduce((s, b) => s + Number(b.trip.actualTotalCost ?? 0), 0);
    return {
      jobs: rows.length,
      value: rows.reduce((s, b) => s + valueOf(b), 0),
      cost,
      closed: closed.length,
      profit: closedValue - cost,
      margin: closedValue > 0 ? Math.round(((closedValue - cost) / closedValue) * 1000) / 10 : null,
    };
  }, [bookings, cursor]);

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-3">
        <button className="btn btn-ghost btn-sm px-2" onClick={() => setCursor(addMonths(cursor, -1))} aria-label="เดือนก่อนหน้า">
          <ChevronLeft size={16} />
        </button>
        <p className="font-semibold">
          {cursor.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' })}
        </p>
        <button className="btn btn-ghost btn-sm px-2" onClick={() => setCursor(addMonths(cursor, 1))} aria-label="เดือนถัดไป">
          <ChevronRight size={16} />
        </button>
      </div>

      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[var(--color-ink-soft)] mb-3">
        <span>
          งาน <span className="font-semibold text-[var(--color-ink)]">{month.jobs}</span> งาน
        </span>
        {showMoney ? (
          <>
            <span>
              มูลค่ารวม <span className="font-semibold text-[var(--color-ink)]">{formatBaht(month.value, { decimals: 0 })}</span>
            </span>
            <span>
              ต้นทุน <span className="font-semibold text-[var(--color-ink)]">{formatBaht(month.cost, { decimals: 0 })}</span>
              {month.jobs > month.closed ? (
                <span className="text-xs text-[var(--color-ink-muted)]"> (ปิดงานแล้ว {month.closed}/{month.jobs} งาน)</span>
              ) : null}
            </span>
            <span>
              กำไร{' '}
              <span className={`font-semibold ${month.profit < 0 ? 'text-[var(--color-danger)]' : 'text-[var(--color-ok)]'}`}>
                {formatBaht(month.profit, { decimals: 0 })}
              </span>
              {month.margin != null ? (
                <span className="text-xs text-[var(--color-ink-muted)]"> ({month.margin}% ของงานที่ปิดแล้ว)</span>
              ) : null}
            </span>
          </>
        ) : null}
      </p>

      <div className="grid grid-cols-7 gap-1 text-center text-xs text-[var(--color-ink-muted)] mb-1">
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {cells.map((date) => {
          const key = dayKey(date);
          const items = byDay.get(key) ?? [];
          const outside = date.getMonth() !== cursor.getMonth();
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSelected(items.length > 0 ? key : null)}
              className={`min-h-20 rounded-lg border p-1 text-start align-top transition-colors ${
                selected === key
                  ? 'border-[var(--color-brand)]'
                  : 'border-[var(--color-line)] hover:border-[var(--color-brand)]'
              } ${outside ? 'opacity-40' : ''}`}
            >
              <span
                className={`inline-grid place-items-center w-5 h-5 rounded-full text-[0.6875rem] tnum ${
                  key === todayKey ? 'bg-[var(--color-brand)] text-white' : 'text-[var(--color-ink-muted)]'
                }`}
              >
                {date.getDate()}
              </span>

              <span className="mt-0.5 block space-y-0.5">
                {items.slice(0, 2).map((b) => (
                  <span
                    key={b.id}
                    className={`block truncate rounded px-1 py-0.5 text-[0.625rem] ${
                      STATUS_TONE[b.status] ?? 'bg-[var(--color-surface-muted)]'
                    }`}
                  >
                    {b.customerName ?? 'ลูกค้า'}
                  </span>
                ))}
                {items.length > 2 ? (
                  <span className="block text-[0.625rem] text-[var(--color-ink-muted)]">
                    +{items.length - 2} งาน
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>

      {selected ? (
        <div className="mt-4 rounded-xl border border-[var(--color-line)] p-3">
          <p className="text-sm font-semibold mb-2">
            งานวันที่ {new Date(selected).toLocaleDateString('th-TH', { dateStyle: 'long' })} ({selectedItems.length})
          </p>
          <ul className="space-y-2">
            {selectedItems.map((b) => (
              <li key={b.id} className="text-sm">
                <span className="font-medium">{b.customerName ?? 'ลูกค้า'}</span>
                <span className="block text-xs text-[var(--color-ink-muted)]">
                  {timeText(b.startAt)} – {timeText(b.endAt)} · {b.carName ?? 'ยังไม่กำหนดรถ'} ·{' '}
                  {b.driverName ?? 'ยังไม่กำหนดคนขับ'}
                  {b.amount != null ? ` · ${formatBaht(b.amount, { decimals: 0 })}` : ''}
                </span>
                {b.location ? (
                  <span className="block text-xs text-[var(--color-ink-muted)] truncate">
                    รับที่ {b.location}
                    {b.dropoff ? ` → ${b.dropoff}` : ''}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-3 text-xs text-[var(--color-ink-muted)] text-center">
          กดวันที่มีงานเพื่อดูรายละเอียด — งานที่กินหลายวันจะขึ้นทุกวันที่ใช้รถ
        </p>
      )}
    </div>
  );
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function startOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addMonths(date, delta) {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

function dayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** 6 สัปดาห์เสมอ เพื่อให้ความสูงของปฏิทินไม่กระโดดตอนเปลี่ยนเดือน */
function buildGrid(cursor) {
  const first = startOfMonth(cursor);
  const start = new Date(first.getTime() - first.getDay() * 86_400_000);
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

/**
 * เวลาไทยเสมอ ไม่ว่าจะเรนเดอร์ที่เซิร์ฟเวอร์หรือในเบราว์เซอร์
 *
 * เดิมไม่ได้ระบุ timeZone จึงอ่านตามเครื่องที่รัน — ปฏิทินนี้เรนเดอร์ฝั่งเบราว์เซอร์
 * (เวลาไทย) ส่วนหน้าอื่นเรนเดอร์ฝั่งเซิร์ฟเวอร์ ถ้าเซิร์ฟเวอร์ตั้งเป็น UTC เวลา
 * ของงานเดียวกันจะไม่ตรงกันระหว่างสองที่ ต่างกัน 7 ชั่วโมง
 */
function timeText(value) {
  if (!value) return '-';
  return new Date(value).toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: TZ,
  });
}
