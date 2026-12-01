'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Building2, LoaderCircle, Plus, X } from 'lucide-react';
import { formatBaht } from '@/lib/thai';

const EMPTY = { name: '', description: '', capacity: '', hourlyRate: '', dailyRate: '', address: '' };

/**
 * เพิ่มสถานที่ให้เช่า
 *
 * ค่าเช่าใส่ทีหลังได้ — บางที่เพิ่งเปิดยังไม่ได้ตั้งราคา แต่ต้องมีชื่อไว้กันคิว
 * ก่อน ระบบจะคิดราคาให้อัตโนมัติตอนจองก็ต่อเมื่อมีอัตราอยู่แล้วเท่านั้น
 */
export default function VenueCreate() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(EMPTY);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(event) {
    event.preventDefault();
    if (!form.name.trim()) {
      toast.error('กรุณากรอกชื่อสถานที่');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/venue', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'venue', ...form }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'เพิ่มสถานที่ไม่สำเร็จ');
        return;
      }
      toast.success(`เพิ่ม ${data.venue.name} แล้ว`);
      setForm(EMPTY);
      setOpen(false);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
        <Plus size={15} /> เพิ่มสถานที่
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setOpen(false)}>
          <form
            onSubmit={submit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl text-start"
          >
            <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
              <h3 className="font-semibold flex items-center gap-2">
                <Building2 size={16} /> เพิ่มสถานที่ให้เช่า
              </h3>
              <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setOpen(false)} aria-label="ปิด">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 grid gap-4 sm:grid-cols-2">
              <Field label="ชื่อสถานที่" required wide>
                <input
                  className="input"
                  placeholder="เช่น ห้องจัดเลี้ยงชั้น 2"
                  value={form.name}
                  onChange={set('name')}
                  required
                  autoFocus
                />
              </Field>

              <Field label="รายละเอียด" wide>
                <textarea
                  className="textarea"
                  rows={2}
                  placeholder="สิ่งที่ลูกค้าถามบ่อย เช่น มีเครื่องเสียง ที่จอดรถ 10 คัน"
                  value={form.description}
                  onChange={set('description')}
                />
              </Field>

              <Field label="ความจุ (คน)" hint="ใช้เตือนตอนจองว่าแขกเกินที่รับได้">
                <input type="number" min="0" className="input tnum text-end" value={form.capacity} onChange={set('capacity')} />
              </Field>

              <Field label="ที่อยู่">
                <input className="input" value={form.address} onChange={set('address')} />
              </Field>

              <Field
                label="ค่าเช่ารายชั่วโมง (บาท)"
                hint={Number(form.hourlyRate) > 0 ? formatBaht(Number(form.hourlyRate)) : 'เว้นว่างได้'}
              >
                <input type="number" min="0" step="0.01" className="input tnum text-end" value={form.hourlyRate} onChange={set('hourlyRate')} />
              </Field>

              <Field
                label="ค่าเช่ารายวัน (บาท)"
                hint={Number(form.dailyRate) > 0 ? formatBaht(Number(form.dailyRate)) : 'เว้นว่างได้'}
              >
                <input type="number" min="0" step="0.01" className="input tnum text-end" value={form.dailyRate} onChange={set('dailyRate')} />
              </Field>
            </div>

            <div className="sticky bottom-0 flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)] bg-[var(--color-surface)]">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
                ยกเลิก
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} เพิ่มสถานที่
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}

function Field({ label, hint, required, wide, children }) {
  return (
    <div className={`field mb-0 ${wide ? 'sm:col-span-2' : ''}`}>
      <label className="label">
        {label} {required ? <span className="text-[var(--color-danger)]">*</span> : null}
      </label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}
