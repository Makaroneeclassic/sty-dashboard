'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { KeyRound, LoaderCircle, Plus, ShieldCheck, Timer, UserX, X } from 'lucide-react';
import { formatDateTh } from '@/lib/thai';

/**
 * บัญชีผู้ตรวจบัญชี — ผู้ตรวจจากภายนอกที่เข้ามาดูเอกสารตามรอบ
 *
 * บัญชีชนิดนี้ **อ่านได้อย่างเดียวทุกหน้า** และ **มีวันหมดอายุ** ซึ่งเป็นสองสิ่งที่
 * ทำให้ต่างจากการเปิดบัญชีพนักงานให้ผู้ตรวจใช้ชั่วคราว (ซึ่งมักลืมปิดทีหลัง)
 *
 * รหัสผ่านตั้งจากที่นี่แล้วบอกผู้ตรวจโดยตรง — ระบบไม่ส่งอีเมลให้เพราะยังไม่มีการ
 * ตั้งค่าอีเมลในทุกที่ติดตั้ง และรหัสผ่านที่ส่งทางอีเมลไม่ปลอดภัยกว่าการบอกปากเปล่า
 */
export default function AuditorAccounts({ canManage }) {
  const [rows, setRows] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ email: '', fullName: '', password: '', days: 90, companyId: '', note: '' });

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/auditors');
      if (!res.ok) return;
      const data = await res.json();
      setRows(data.auditors ?? []);
      setCompanies(data.companies ?? []);
      setForm((f) => ({ ...f, companyId: f.companyId || data.companies?.[0]?.id || '' }));
    } catch {
      /* การ์ดนี้ไม่สำคัญพอจะขึ้น toast รบกวน */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canManage) load();
    else setLoading(false);
  }, [canManage, load]);

  if (!canManage) return null;

  async function create(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/auditors', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'เปิดบัญชีไม่สำเร็จ');
        return;
      }
      toast.success(`เปิดบัญชีให้ ${data.auditor.fullName} แล้ว — แจ้งรหัสผ่านให้ผู้ตรวจโดยตรง`);
      setForm({ email: '', fullName: '', password: '', days: 90, companyId: companies[0]?.id ?? '', note: '' });
      setOpen(false);
      load();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  async function act(id, action, extra = {}) {
    try {
      const res = await fetch('/api/auditors', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, action, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ดำเนินการไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'บันทึกแล้ว');
      load();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    }
  }

  return (
    <section className="card">
      <div className="card-header flex flex-wrap items-center justify-between gap-2">
        <h3 className="card-title flex items-center gap-2">
          <ShieldCheck size={16} /> บัญชีผู้ตรวจบัญชี ({rows.length})
        </h3>
        <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
          <Plus size={15} /> เปิดบัญชีผู้ตรวจบัญชี
        </button>
      </div>

      <div className="card-body space-y-3">
        <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
          สำหรับผู้ตรวจสอบบัญชีจากภายนอกที่เข้ามาดูเอกสารตามรอบ — บัญชีชนิดนี้
          <strong>อ่านได้อย่างเดียวทุกหน้า</strong> (สร้าง แก้ อนุมัติ หรือลบอะไรไม่ได้เลย) และ
          <strong>หมดอายุเองตามวันที่กำหนด</strong> จึงไม่ต้องกลับมาตามปิดทีหลัง
          <br />
          เห็นได้: เอกสารขาย · เบิกจ่าย · เงินทดรอง · ใบขอซื้อ · เงินเดือน · คลังสินค้า ·
          ลงเวลา · บันทึกการใช้งานระบบ · ไม่เห็นหน้าตั้งค่าระบบ
        </p>

        {loading ? (
          <p className="text-sm text-[var(--color-ink-muted)] flex items-center gap-2">
            <LoaderCircle size={14} className="animate-spin" /> กำลังโหลด…
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่มีบัญชีผู้ตรวจบัญชี</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>ชื่อ / อีเมล</th>
                  <th>บริษัท</th>
                  <th>หมดอายุ</th>
                  <th>สถานะ</th>
                  <th>เข้าใช้ล่าสุด</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <span className="block font-medium">{a.fullName}</span>
                      <span className="block text-xs text-[var(--color-ink-muted)]">{a.email}</span>
                      {a.accountNote ? (
                        <span className="block text-xs text-[var(--color-ink-muted)]">{a.accountNote}</span>
                      ) : null}
                    </td>
                    <td className="text-xs">{a.company?.code}</td>
                    <td className="text-xs whitespace-nowrap">
                      {a.accessExpiresAt ? formatDateTh(a.accessExpiresAt) : 'ไม่จำกัด'}
                      {a.daysLeft != null ? (
                        <span
                          className={`block ${
                            a.expired
                              ? 'text-[var(--color-danger)] font-medium'
                              : a.daysLeft <= 7
                                ? 'text-[var(--color-warn)]'
                                : 'text-[var(--color-ink-muted)]'
                          }`}
                        >
                          {a.expired ? 'หมดอายุแล้ว' : `เหลือ ${a.daysLeft} วัน`}
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <span className={`badge ${a.usable ? 'badge-ok' : 'badge-neutral'}`}>
                        {a.usable ? 'ใช้งานได้' : a.status === 'suspended' ? 'ถูกระงับ' : 'หมดอายุ'}
                      </span>
                    </td>
                    <td className="text-xs text-[var(--color-ink-muted)] whitespace-nowrap">
                      {a.lastLoginAt ? formatDateTh(a.lastLoginAt) : 'ยังไม่เคยเข้า'}
                    </td>
                    <td>
                      <div className="flex items-center justify-end gap-1">
                        <IconAction
                          icon={Timer}
                          label="ต่ออายุอีก 90 วัน"
                          onClick={() => act(a.id, 'extend', { days: 90 })}
                        />
                        <IconAction
                          icon={KeyRound}
                          label="ตั้งรหัสผ่านใหม่"
                          onClick={() => {
                            const password = window.prompt(`ตั้งรหัสผ่านใหม่ให้ ${a.fullName}\n(อย่างน้อย 8 ตัว มีตัวอักษรและตัวเลข)`);
                            if (password) act(a.id, 'setPassword', { password });
                          }}
                        />
                        <IconAction
                          icon={UserX}
                          label={a.status === 'suspended' ? 'คืนสิทธิ์' : 'ปิดสิทธิ์ทันที'}
                          danger={a.status !== 'suspended'}
                          onClick={() => act(a.id, a.status === 'suspended' ? 'activate' : 'revoke')}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {open ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setOpen(false)}>
          <form
            onSubmit={create}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl text-start"
          >
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)]">
              <h3 className="font-semibold flex items-center gap-2">
                <ShieldCheck size={16} /> เปิดบัญชีผู้ตรวจบัญชี
              </h3>
              <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setOpen(false)} aria-label="ปิด">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 grid gap-4 sm:grid-cols-2">
              <Field label="ชื่อผู้ตรวจบัญชี" required wide>
                <input
                  className="input"
                  placeholder="เช่น คุณสมหญิง (สนง.สอบบัญชี ก.)"
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  required
                  autoFocus
                />
              </Field>

              <Field label="อีเมลสำหรับเข้าระบบ" required wide>
                <input
                  type="email"
                  className="input"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  required
                />
              </Field>

              <Field label="รหัสผ่านตั้งต้น" required hint="อย่างน้อย 8 ตัว มีตัวอักษรและตัวเลข">
                <input
                  className="input"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  required
                />
              </Field>

              <Field label="ให้เข้าได้กี่วัน" hint="ครบแล้วบัญชีปิดตัวเอง ต่ออายุทีหลังได้">
                <input
                  type="number"
                  min="1"
                  max="365"
                  className="input tnum text-end"
                  value={form.days}
                  onChange={(e) => setForm({ ...form, days: e.target.value })}
                />
              </Field>

              {companies.length > 1 ? (
                <Field label="บริษัทที่ให้ตรวจ" wide>
                  <select
                    className="select"
                    value={form.companyId}
                    onChange={(e) => setForm({ ...form, companyId: e.target.value })}
                  >
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}

              <Field label="หมายเหตุ" wide hint="เช่น รอบตรวจปี 2569 · สำนักงานสอบบัญชี…">
                <input
                  className="input"
                  value={form.note}
                  onChange={(e) => setForm({ ...form, note: e.target.value })}
                />
              </Field>
            </div>

            <div className="flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)]">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
                ยกเลิก
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} เปิดบัญชี
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </section>
  );
}

function IconAction({ icon: Icon, label, onClick, danger }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`p-1.5 rounded hover:bg-[var(--color-surface-muted)] ${
        danger ? 'text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]' : 'text-[var(--color-ink-muted)]'
      }`}
    >
      <Icon size={15} />
    </button>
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
