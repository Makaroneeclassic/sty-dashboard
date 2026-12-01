'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, ChevronLeft, ChevronRight, LoaderCircle, Pencil, Plus, RotateCcw } from 'lucide-react';
import { DAYS_TH_SHORT, formatMonthYearTh, toISODate, formatDateTh } from '@/lib/thai';
import NoteDialog from './NoteDialog';

/**
 * ปฏิทินหน้าแรก (§4.1).
 *
 * One month grid showing holidays, team leave and bookings together, because
 * the question staff actually ask is "can I take Thursday off?" — which needs
 * all three answers on the same square. Events arrive already flattened into
 * per-day entries from /api/calendar, so this component only lays them out.
 *
 * The grid always renders 6 rows. A month that fits in 5 would otherwise make
 * the page jump as you page through the year.
 */
export default function MonthCalendar({
  initialEvents = [],
  initialYear,
  initialMonth,
  filters = [],
  // โน้ตส่วนตัวเปิดใช้เฉพาะหน้าปฏิทินเต็ม — บนหน้าแรกปฏิทินเป็นแค่ภาพรวม
  notes: notesEnabled = false,
  telegramReady = false,
}) {
  const today = new Date();
  const [year, setYear] = useState(initialYear ?? today.getFullYear());
  const [month, setMonth] = useState(initialMonth ?? today.getMonth());
  const [events, setEvents] = useState(initialEvents);
  const [hidden, setHidden] = useState(() => new Set());
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(null);

  /** โน้ตของเดือนที่กำลังดู เก็บแยกจาก events เพราะต้องใช้ค่าเต็มตอนแก้ไข */
  const [notes, setNotes] = useState([]);
  const [dialog, setDialog] = useState(null); // {date, note}
  const [refreshKey, setRefreshKey] = useState(0);
  const flushedRef = useRef(false);

  const loadNotes = useCallback(() => {
    if (!notesEnabled) return;
    fetch(`/api/calendar/notes?year=${year}&month=${month + 1}`)
      .then((r) => (r.ok ? r.json() : { notes: [] }))
      .then((data) => setNotes(data.notes ?? []))
      .catch(() => setNotes([]));
  }, [notesEnabled, year, month]);

  /** โหลดทั้งเหตุการณ์และโน้ตใหม่ หลังเพิ่ม/แก้/ลบโน้ต */
  const refresh = useCallback(() => {
    setRefreshKey((k) => k + 1);
    loadNotes();
  }, [loadNotes]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  // ส่งการเตือนที่ค้างอยู่ของตัวเองครั้งเดียวตอนเปิดหน้า — ทำให้ระบบใช้ได้จริง
  // แม้ยังไม่ได้ตั้ง cron ไว้ (ดู lib/calendar-reminders.js)
  useEffect(() => {
    if (!notesEnabled || !telegramReady || flushedRef.current) return;
    flushedRef.current = true;
    fetch('/api/calendar/reminders', { method: 'POST' }).catch(() => {});
  }, [notesEnabled, telegramReady]);

  const isInitialView = year === (initialYear ?? today.getFullYear()) && month === (initialMonth ?? today.getMonth());

  useEffect(() => {
    // refreshKey > 0 แปลว่าเพิ่งแก้โน้ต จึงต้องโหลดใหม่แม้ยังอยู่เดือนเดิม
    if (isInitialView && events === initialEvents && refreshKey === 0) return;
    let cancelled = false;
    setLoading(true);
    fetch(`/api/calendar?year=${year}&month=${month + 1}`)
      .then((r) => (r.ok ? r.json() : { events: [] }))
      .then((data) => {
        if (!cancelled) setEvents(data.events ?? []);
      })
      .catch(() => {
        if (!cancelled) setEvents([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, month, refreshKey]);

  /** date string -> events on that date, filtered by the legend toggles. */
  const byDate = useMemo(() => {
    const map = new Map();
    for (const ev of events) {
      if (hidden.has(ev.kind)) continue;
      for (const d of ev.dates ?? [ev.date]) {
        if (!d) continue;
        if (!map.has(d)) map.set(d, []);
        map.get(d).push(ev);
      }
    }
    return map;
  }, [events, hidden]);

  const cells = useMemo(() => buildGrid(year, month), [year, month]);
  const todayIso = toISODate(today);

  function shift(delta) {
    const next = new Date(year, month + delta, 1);
    setYear(next.getFullYear());
    setMonth(next.getMonth());
    setSelected(null);
  }

  function toggleFilter(kind) {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  }

  return (
    <div className="card">
      <div className="card-header flex-wrap">
        <div className="flex items-center gap-1">
          <button className="btn btn-ghost btn-sm px-2" onClick={() => shift(-1)} aria-label="เดือนก่อนหน้า">
            <ChevronLeft size={16} />
          </button>
          <h3 className="card-title min-w-40 text-center">{formatMonthYearTh(year, month)}</h3>
          <button className="btn btn-ghost btn-sm px-2" onClick={() => shift(1)} aria-label="เดือนถัดไป">
            <ChevronRight size={16} />
          </button>
          {loading ? <LoaderCircle size={14} className="animate-spin text-[var(--color-ink-muted)] ms-1" /> : null}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {filters.map((f) => {
            const off = hidden.has(f.kind);
            return (
              <button
                key={f.kind}
                onClick={() => toggleFilter(f.kind)}
                className={`badge ${off ? 'badge-neutral' : ''} cursor-pointer select-none`}
                style={off ? undefined : { background: `${f.color}1f`, color: f.color }}
                title={off ? 'คลิกเพื่อแสดง' : 'คลิกเพื่อซ่อน'}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ background: off ? 'currentColor' : f.color }}
                />
                {f.label}
              </button>
            );
          })}
          {!isInitialView ? (
            <button
              className="btn btn-ghost btn-sm px-2"
              onClick={() => {
                setYear(today.getFullYear());
                setMonth(today.getMonth());
              }}
              title="กลับไปเดือนปัจจุบัน"
            >
              <RotateCcw size={14} />
            </button>
          ) : null}

          {notesEnabled ? (
            <button
              className="btn btn-primary btn-sm"
              onClick={() => setDialog({ date: selected ?? todayIso, note: null })}
            >
              <Plus size={14} /> เพิ่มโน้ต
            </button>
          ) : null}
        </div>
      </div>

      <div className="p-3">
        <div className="cal-grid">
          {DAYS_TH_SHORT.map((d, i) => (
            <div key={d} className="cal-head" style={i === 0 || i === 6 ? { color: 'var(--color-danger)' } : undefined}>
              {d}
            </div>
          ))}

          {cells.map((cell) => {
            const dayEvents = byDate.get(cell.iso) ?? [];
            const holiday = dayEvents.find((e) => e.kind === 'holiday');
            return (
              <button
                key={cell.iso}
                type="button"
                className="cal-cell text-start"
                data-outside={!cell.inMonth}
                data-weekend={cell.weekend}
                data-today={cell.iso === todayIso}
                data-holiday={Boolean(holiday)}
                // เปิดโน้ตอยู่ก็เลือกวันว่างได้ เพื่อกด "เพิ่มโน้ตวันนี้" ต่อ
                onClick={() => setSelected(notesEnabled || dayEvents.length ? cell.iso : null)}
              >
                <span className="cal-date">{cell.day}</span>
                {dayEvents.slice(0, 3).map((ev, i) => (
                  <span
                    key={`${ev.id}-${i}`}
                    className="cal-chip"
                    style={{ color: ev.color }}
                    title={ev.title}
                  >
                    {ev.title}
                  </span>
                ))}
                {dayEvents.length > 3 ? (
                  <span className="text-[0.625rem] text-[var(--color-ink-muted)] ps-1">
                    +{dayEvents.length - 3} รายการ
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {selected ? (
          <div className="mt-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-muted)] p-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className="text-sm font-semibold">{formatDateTh(selected, { long: true })}</p>
              {notesEnabled ? (
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => setDialog({ date: selected, note: null })}
                >
                  <Plus size={13} /> เพิ่มโน้ตวันนี้
                </button>
              ) : null}
            </div>
            <ul className="space-y-1.5">
              {(byDate.get(selected) ?? []).map((ev, i) => {
                // โน้ตของตัวเองกดแก้ไขได้ ส่วนเหตุการณ์อื่นเป็นข้อมูลอ่านอย่างเดียว
                const note = ev.kind === 'note' ? notes.find((n) => n.id === ev.noteId) : null;
                return (
                  <li key={`${ev.id}-detail-${i}`} className="flex items-start gap-2 text-sm">
                    <span className="mt-1.5 w-2 h-2 rounded-full shrink-0" style={{ background: ev.color }} />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{ev.title}</span>
                      {ev.subtitle ? (
                        <span className="text-[var(--color-ink-muted)]"> · {ev.subtitle}</span>
                      ) : null}
                      {note?.detail ? (
                        <span className="block text-xs text-[var(--color-ink-muted)]">{note.detail}</span>
                      ) : null}
                    </span>
                    {note?.remindTelegram ? (
                      <Bell size={12} className="mt-1 shrink-0 text-[var(--color-ink-muted)]" />
                    ) : null}
                    {note ? (
                      <button
                        className="p-1 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                        onClick={() => setDialog({ date: selected, note })}
                        aria-label={`แก้ไขโน้ต ${note.title}`}
                      >
                        <Pencil size={13} />
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>

      {notesEnabled ? (
        <NoteDialog
          open={Boolean(dialog)}
          date={dialog?.date}
          note={dialog?.note}
          telegramReady={telegramReady}
          onClose={() => setDialog(null)}
          onSaved={refresh}
          onDeleted={refresh}
        />
      ) : null}
    </div>
  );
}

/** Six weeks starting from the Sunday on or before the 1st. */
function buildGrid(year, month) {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - first.getDay());
  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    cells.push({
      iso: toISODate(d),
      day: d.getDate(),
      inMonth: d.getMonth() === month,
      weekend: d.getDay() === 0 || d.getDay() === 6,
    });
  }
  return cells;
}
