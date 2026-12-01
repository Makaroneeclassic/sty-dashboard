'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Plus, Trash2, LoaderCircle, CalendarPlus } from 'lucide-react';
import { formatDateTh, DAYS_TH, ceToBe, MONTHS_TH } from '@/lib/thai';

/**
 * Holiday list grouped by month, with an inline add form.
 *
 * Grouping by month rather than showing one long list is what makes gaps
 * visible — HR notices "there is nothing in ตุลาคม" far faster than they spot a
 * missing row in a 20-line table.
 */
export default function HolidayManager({ year, initialHolidays }) {
  const router = useRouter();
  const [holidays, setHolidays] = useState(initialHolidays);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    title: '',
    holidayDate: `${year}-01-01`,
    isPublic: true,
    isRecurring: false,
    note: '',
  });

  const byMonth = MONTHS_TH.map((name, index) => ({
    name,
    index,
    items: holidays.filter((h) => new Date(h.holidayDate).getUTCMonth() === index),
  }));

  async function addHoliday(event) {
    event.preventDefault();
    if (!form.title.trim()) {
      toast.error('กรุณากรอกชื่อวันหยุด');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/holidays', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        setBusy(false);
        return;
      }
      setHolidays((prev) =>
        [...prev, data.holiday].sort((a, b) => new Date(a.holidayDate) - new Date(b.holidayDate))
      );
      setForm({ ...form, title: '', note: '' });
      setAdding(false);
      toast.success('เพิ่มวันหยุดแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  async function removeHoliday(id, title) {
    if (!confirm(`ลบ "${title}" ออกจากปฏิทินวันหยุด?`)) return;
    const res = await fetch(`/api/holidays/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      toast.error(data.error ?? 'ลบไม่สำเร็จ');
      return;
    }
    setHolidays((prev) => prev.filter((h) => h.id !== id));
    toast.success('ลบวันหยุดแล้ว');
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <select
            className="select w-40"
            value={year}
            onChange={(e) => router.push(`/holidays?year=${e.target.value}`)}
          >
            {[year - 1, year, year + 1].map((y) => (
              <option key={y} value={y}>
                ปี พ.ศ. {ceToBe(y)}
              </option>
            ))}
          </select>
          <span className="text-sm text-[var(--color-ink-muted)]">
            ทั้งหมด {holidays.length} วัน
          </span>
        </div>

        <button className="btn btn-primary btn-sm" onClick={() => setAdding((v) => !v)}>
          <Plus size={15} /> เพิ่มวันหยุด
        </button>
      </div>

      {adding ? (
        <form onSubmit={addHoliday} className="card">
          <div className="card-body grid gap-4 sm:grid-cols-2">
            <div className="field sm:col-span-2">
              <label className="label" htmlFor="h-title">
                ชื่อวันหยุด <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input
                id="h-title"
                className="input"
                placeholder="เช่น วันหยุดพิเศษบริษัท / วันสงกรานต์"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                required
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="h-date">
                วันที่ <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input
                id="h-date"
                type="date"
                className="input"
                value={form.holidayDate}
                onChange={(e) => setForm({ ...form, holidayDate: e.target.value })}
                required
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="h-type">
                ประเภท
              </label>
              <select
                id="h-type"
                className="select"
                value={form.isPublic ? 'public' : 'company'}
                onChange={(e) => setForm({ ...form, isPublic: e.target.value === 'public' })}
              >
                <option value="public">วันหยุดราชการ</option>
                <option value="company">วันหยุดเฉพาะบริษัท</option>
              </select>
            </div>

            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input
                type="checkbox"
                className="w-4 h-4 accent-[var(--color-brand)]"
                checked={form.isRecurring}
                onChange={(e) => setForm({ ...form, isRecurring: e.target.checked })}
              />
              ซ้ำทุกปีในวันเดียวกัน (เช่น วันขึ้นปีใหม่, วันแรงงาน)
            </label>

            <div className="sm:col-span-2 flex justify-end gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>
                ยกเลิก
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? <LoaderCircle size={15} className="animate-spin" /> : <CalendarPlus size={15} />}
                บันทึก
              </button>
            </div>
          </div>
        </form>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {byMonth.map((m) => (
          <div key={m.index} className="card">
            <div className="card-header">
              <h3 className="card-title">{m.name}</h3>
              <span className="text-xs text-[var(--color-ink-muted)] tnum">{m.items.length} วัน</span>
            </div>
            <div className="card-body py-2">
              {m.items.length === 0 ? (
                <p className="text-xs text-[var(--color-ink-muted)] py-2">ไม่มีวันหยุดในเดือนนี้</p>
              ) : (
                <ul className="divide-y divide-[var(--color-line)]">
                  {m.items.map((h) => {
                    const date = new Date(h.holidayDate);
                    return (
                      <li key={h.id} className="flex items-start gap-2 py-2 group">
                        <span className="w-10 shrink-0 text-center">
                          <span className="block text-lg font-bold leading-none tnum">
                            {date.getUTCDate()}
                          </span>
                          <span className="block text-[0.625rem] text-[var(--color-ink-muted)]">
                            {DAYS_TH[date.getUTCDay()].slice(0, 2)}
                          </span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium leading-snug">{h.title}</span>
                          <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">
                            {h.isPublic ? 'วันหยุดราชการ' : 'วันหยุดบริษัท'}
                            {h.isRecurring ? ' · ซ้ำทุกปี' : ''}
                          </span>
                        </span>
                        <button
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)] transition-opacity"
                          onClick={() => removeHoliday(h.id, h.title)}
                          aria-label={`ลบ ${h.title}`}
                          title={`ลบ ${h.title}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        ))}
      </div>

      <p className="text-xs text-[var(--color-ink-muted)]">
        ตรวจสอบวันหยุดตามประกาศราชกิจจานุเบกษาทุกปี — วันหยุดตามปฏิทินจันทรคติ (มาฆบูชา วิสาขบูชา
        อาสาฬหบูชา เข้าพรรษา) เปลี่ยนวันที่ทุกปี จึงไม่ควรตั้งเป็น &quot;ซ้ำทุกปี&quot;
        · ข้อมูล ณ {formatDateTh(new Date())}
      </p>
    </div>
  );
}
