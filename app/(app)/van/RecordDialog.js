'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, X } from 'lucide-react';

/**
 * ฟอร์มในกล่องลอย ใช้ร่วมกันสำหรับเพิ่ม/แก้ไข รถ · คนขับ · ลูกค้า
 *
 * สามอย่างนี้ต่างกันแค่รายชื่อช่องกับปลายทางที่ส่ง — เขียนเป็นสามฟอร์มแยกจะได้
 * โค้ดที่เหมือนกัน 90% สามชุด แล้วเวลาแก้เรื่องเดียว (เช่นการแสดง error) ต้องแก้สามที่
 *
 * ช่องถูกประกาศเป็นข้อมูล ไม่ใช่ JSX — หน้าเรียกจึงอ่านง่ายว่าฟอร์มมีอะไรบ้าง
 */
export default function RecordDialog({ open, title, description, fields, initial, endpoint, method = 'POST', onClose, onSaved }) {
  const router = useRouter();
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const base = {};
    for (const field of fields) base[field.key] = initial?.[field.key] ?? field.default ?? '';
    setForm(base);
  }, [open, fields, initial]);

  if (!open) return null;

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success('บันทึกแล้ว');
      onSaved?.(data);
      onClose();
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div>
            <h3 className="font-semibold">{title}</h3>
            {description ? <p className="text-xs text-[var(--color-ink-muted)]">{description}</p> : null}
          </div>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 grid gap-4 sm:grid-cols-2">
          {fields.map((field) => (
            <div key={field.key} className={`field ${field.wide ? 'sm:col-span-2' : ''}`}>
              <label className="label" htmlFor={`f-${field.key}`}>
                {field.label} {field.required ? <span className="text-[var(--color-danger)]">*</span> : null}
              </label>

              {field.type === 'select' ? (
                <select id={`f-${field.key}`} className="select" value={form[field.key] ?? ''} onChange={set(field.key)}>
                  {(field.options ?? []).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : field.type === 'textarea' ? (
                <textarea
                  id={`f-${field.key}`}
                  className="textarea"
                  rows={2}
                  value={form[field.key] ?? ''}
                  onChange={set(field.key)}
                />
              ) : (
                <input
                  id={`f-${field.key}`}
                  type={field.type ?? 'text'}
                  className={`input ${field.type === 'number' ? 'tnum text-end' : ''}`}
                  value={form[field.key] ?? ''}
                  onChange={set(field.key)}
                  placeholder={field.placeholder}
                  required={field.required}
                  min={field.type === 'number' ? (field.min ?? 0) : undefined}
                  step={field.step}
                  autoComplete={field.autoComplete ?? 'off'}
                />
              )}

              {field.hint ? <p className="hint">{field.hint}</p> : null}
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)]">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก
          </button>
        </div>
      </form>
    </div>
  );
}
