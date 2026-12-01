'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { Check, Eye, EyeOff, KeyRound, LoaderCircle, X } from 'lucide-react';

const EMPTY = { currentPassword: '', newPassword: '', confirmPassword: '', signOutOthers: true };

/**
 * เปลี่ยนรหัสผ่านของตัวเอง
 *
 * ตรวจความแข็งแรงของรหัสให้เห็นสด ๆ ขณะพิมพ์ ด้วยกติกาชุดเดียวกับที่เซิร์ฟเวอร์ใช้
 * (lib/auth.js) — ผู้ใช้จะได้ไม่ต้องกดบันทึกเพื่อไปรู้ทีหลังว่าอะไรขาด
 * ส่วนการตัดสินจริงยังอยู่ที่เซิร์ฟเวอร์เสมอ ที่นี่แค่บอกล่วงหน้า
 */
export default function PasswordPanel() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [form, setForm] = useState(EMPTY);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const rules = [
    { ok: form.newPassword.length >= 8, label: 'ยาวอย่างน้อย 8 ตัวอักษร' },
    { ok: /[a-zA-Z]/.test(form.newPassword), label: 'มีตัวอักษรภาษาอังกฤษอย่างน้อย 1 ตัว' },
    { ok: /[0-9]/.test(form.newPassword), label: 'มีตัวเลขอย่างน้อย 1 ตัว' },
    {
      ok: form.newPassword.length > 0 && form.newPassword !== form.currentPassword,
      label: 'ไม่ซ้ำกับรหัสผ่านเดิม',
    },
    {
      ok: form.confirmPassword.length > 0 && form.newPassword === form.confirmPassword,
      label: 'ยืนยันรหัสผ่านตรงกัน',
    },
  ];
  const ready = rules.every((r) => r.ok) && form.currentPassword.length > 0;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/profile/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'เปลี่ยนรหัสผ่านไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว');
      setForm(EMPTY);
      setOpen(false);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <div className="card-header flex flex-wrap items-center justify-between gap-2">
        <h3 className="card-title flex items-center gap-2">
          <KeyRound size={16} /> รหัสผ่าน
        </h3>
        {!open ? (
          <button className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
            เปลี่ยนรหัสผ่าน
          </button>
        ) : null}
      </div>

      <div className="card-body">
        {!open ? (
          <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
            เปลี่ยนได้เองทุกเมื่อ — ต้องกรอกรหัสผ่านปัจจุบันเพื่อยืนยันตัวตนก่อน
            <br />
            ถ้าจำรหัสผ่านปัจจุบันไม่ได้ ให้ติดต่อผู้ดูแลระบบเพื่อตั้งรหัสใหม่ให้
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-4 max-w-md">
            <Field label="รหัสผ่านปัจจุบัน" required>
              <input
                type={show ? 'text' : 'password'}
                className="input"
                autoComplete="current-password"
                value={form.currentPassword}
                onChange={set('currentPassword')}
                required
                autoFocus
              />
            </Field>

            <Field label="รหัสผ่านใหม่" required>
              <div className="relative">
                <input
                  type={show ? 'text' : 'password'}
                  className="input pe-10"
                  autoComplete="new-password"
                  value={form.newPassword}
                  onChange={set('newPassword')}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                  aria-label={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                >
                  {show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>

            <Field label="ยืนยันรหัสผ่านใหม่" required>
              <input
                type={show ? 'text' : 'password'}
                className="input"
                autoComplete="new-password"
                value={form.confirmPassword}
                onChange={set('confirmPassword')}
                required
              />
            </Field>

            {/* เงื่อนไขที่ต้องผ่าน — ขึ้นเขียวทีละข้อขณะพิมพ์ */}
            <ul className="space-y-1">
              {rules.map((rule) => (
                <li
                  key={rule.label}
                  className={`flex items-center gap-1.5 text-xs ${
                    rule.ok ? 'text-[var(--color-ok)]' : 'text-[var(--color-ink-muted)]'
                  }`}
                >
                  {rule.ok ? <Check size={13} /> : <X size={13} />} {rule.label}
                </li>
              ))}
            </ul>

            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                className="w-4 h-4 mt-0.5 accent-[var(--color-brand)]"
                checked={form.signOutOthers}
                onChange={(e) => setForm((f) => ({ ...f, signOutOthers: e.target.checked }))}
              />
              <span>
                ออกจากระบบในอุปกรณ์อื่นทั้งหมด
                <span className="block text-xs text-[var(--color-ink-muted)] leading-relaxed">
                  แนะนำให้ติ๊กไว้ถ้าสงสัยว่ารหัสผ่านหลุด — เครื่องที่กำลังใช้อยู่นี้จะไม่ถูกตัด
                </span>
              </span>
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setForm(EMPTY);
                  setOpen(false);
                }}
              >
                ยกเลิก
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !ready}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกรหัสผ่านใหม่
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}

function Field({ label, required, children }) {
  return (
    <div className="field mb-0">
      <label className="label">
        {label} {required ? <span className="text-[var(--color-danger)]">*</span> : null}
      </label>
      {children}
    </div>
  );
}
