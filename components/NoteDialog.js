'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Bell, BellOff, LoaderCircle, Trash2, X } from 'lucide-react';
import { NOTE_COLORS, REMIND_OPTIONS } from '@/lib/calendar-note';
import { formatDateTh } from '@/lib/thai';

/**
 * เพิ่ม/แก้ไขโน้ตส่วนตัวบนปฏิทิน
 *
 * ช่องแจ้งเตือน Telegram จะถูกปิดไว้ถ้ายังไม่ได้ผูกบอท พร้อมลิงก์ไปหน้าโปรไฟล์ —
 * ดีกว่าปล่อยให้ติ๊กได้แล้วเจอ error ตอนกดบันทึก ซึ่งผู้ใช้จะไม่รู้ว่าต้องไปทำอะไรต่อ
 */
export default function NoteDialog({ open, date, note, telegramReady, onClose, onSaved, onDeleted }) {
  const [form, setForm] = useState(() => emptyForm(date));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(
      note
        ? {
            noteDate: String(note.noteDate).slice(0, 10),
            startTime: note.startTime ?? '',
            title: note.title,
            detail: note.detail ?? '',
            colorHex: note.colorHex ?? NOTE_COLORS[0],
            remindTelegram: Boolean(note.remindTelegram),
            remindMinutes: note.remindMinutes ?? 30,
          }
        : emptyForm(date)
    );
  }, [open, note, date]);

  if (!open) return null;

  const set = (key) => (e) =>
    setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(note ? `/api/calendar/notes/${note.id}` : '/api/calendar/notes', {
        method: note ? 'PATCH' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกโน้ตไม่สำเร็จ');
        return;
      }
      toast.success(note ? 'แก้ไขโน้ตแล้ว' : 'เพิ่มโน้ตแล้ว');
      onSaved?.(data.note);
      onClose();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!note || !confirm(`ลบโน้ต "${note.title}"?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/calendar/notes/${note.id}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 204) {
        toast.error('ลบโน้ตไม่สำเร็จ');
        return;
      }
      toast.success('ลบโน้ตแล้ว');
      onDeleted?.(note.id);
      onClose();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <form
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)]">
          <div>
            <h3 className="font-semibold">{note ? 'แก้ไขโน้ต' : 'เพิ่มโน้ตส่วนตัว'}</h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {formatDateTh(form.noteDate, { long: true })} · เห็นเฉพาะคุณคนเดียว
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="field">
            <label className="label" htmlFor="note-title">
              หัวข้อ <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              id="note-title"
              className="input"
              value={form.title}
              onChange={set('title')}
              placeholder="เช่น นัดหมอ 10 โมง · ส่งงานลูกค้า"
              required
              autoFocus
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="field">
              <label className="label" htmlFor="note-date">
                วันที่
              </label>
              <input id="note-date" type="date" className="input" value={form.noteDate} onChange={set('noteDate')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="note-time">
                เวลา
              </label>
              <input id="note-time" type="time" className="input" value={form.startTime} onChange={set('startTime')} />
              <p className="hint">เว้นว่าง = ทั้งวัน</p>
            </div>
          </div>

          <div className="field">
            <label className="label" htmlFor="note-detail">
              รายละเอียด
            </label>
            <textarea id="note-detail" className="textarea" rows={2} value={form.detail} onChange={set('detail')} />
          </div>

          <div className="field">
            <span className="label">สี</span>
            <div className="flex gap-2">
              {NOTE_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, colorHex: color }))}
                  className={`w-7 h-7 rounded-full transition-transform ${
                    form.colorHex === color ? 'ring-2 ring-offset-2 ring-[var(--color-ink)] scale-110' : ''
                  }`}
                  style={{ background: color }}
                  aria-label={`เลือกสี ${color}`}
                  aria-pressed={form.colorHex === color}
                />
              ))}
            </div>
          </div>

          {/* ---- แจ้งเตือน Telegram ---- */}
          <div className="rounded-xl border border-[var(--color-line)] p-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={form.remindTelegram}
                onChange={set('remindTelegram')}
                disabled={!telegramReady}
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  {form.remindTelegram ? <Bell size={14} /> : <BellOff size={14} />}
                  แจ้งเตือนไปยัง Telegram ส่วนตัว
                </span>
                {telegramReady ? (
                  <span className="block text-xs text-[var(--color-ink-muted)]">
                    ส่งเข้าบอทของคุณเอง ไม่ผ่านกลุ่มของบริษัท
                  </span>
                ) : (
                  <span className="block text-xs text-[var(--color-warn)]">
                    ยังไม่ได้เชื่อมต่อ Telegram — ตั้งค่าได้ที่หน้า{' '}
                    <a href="/profile" className="underline">
                      ข้อมูลของฉัน
                    </a>
                  </span>
                )}
              </span>
            </label>

            {form.remindTelegram ? (
              <div className="field mt-3 mb-0">
                <label className="label" htmlFor="note-remind">
                  เตือนเมื่อไหร่
                </label>
                <select id="note-remind" className="select" value={form.remindMinutes} onChange={set('remindMinutes')}>
                  {REMIND_OPTIONS.map((o) => (
                    <option key={o.minutes} value={o.minutes}>
                      {o.label}
                    </option>
                  ))}
                </select>
                {form.startTime ? null : (
                  <p className="hint">โน้ตทั้งวันจะนับจากเวลา 09:00 ของวันนั้น</p>
                )}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-[var(--color-line)]">
          {note ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm text-[var(--color-danger)]"
              onClick={remove}
              disabled={busy}
            >
              <Trash2 size={14} /> ลบโน้ต
            </button>
          ) : (
            <span />
          )}
          <span className="flex gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              ยกเลิก
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !form.title.trim()}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก
            </button>
          </span>
        </div>
      </form>
    </div>
  );
}

function emptyForm(date) {
  return {
    noteDate: date ?? new Date().toISOString().slice(0, 10),
    startTime: '',
    title: '',
    detail: '',
    colorHex: NOTE_COLORS[0],
    remindTelegram: false,
    remindMinutes: 30,
  };
}
