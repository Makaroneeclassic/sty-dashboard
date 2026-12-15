'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Landmark, LoaderCircle, Pencil, Plus, Star, Trash2, X } from 'lucide-react';

/**
 * บัญชีรับโอนของบริษัท (หลายบัญชี) — ตอนทำใบเสนอราคา/ใบแจ้งหนี้เลือกได้ว่าให้โอนเข้าบัญชีไหน
 * บัญชีหลัก (⭐) ใช้เป็นค่าเริ่มต้นของทุกเอกสาร รวมบิลจาก POS
 */
const EMPTY = { bankName: '', accountName: '', accountNo: '', branch: '', label: '' };

export default function BankAccountsCard({ companyId }) {
  const [accounts, setAccounts] = useState(null);
  const [editing, setEditing] = useState(null); // null | 'new' | account.id
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setAccounts(null);
    setEditing(null);
    fetch(`/api/companies/${companyId}/bank-accounts`)
      .then((r) => r.json())
      .then((d) => alive && setAccounts(d.accounts ?? []))
      .catch(() => alive && setAccounts([]));
    return () => {
      alive = false;
    };
  }, [companyId]);

  async function call(url, method, body) {
    setBusy(true);
    try {
      const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'บันทึกไม่สำเร็จ');
      const list = await (await fetch(`/api/companies/${companyId}/bank-accounts`)).json();
      setAccounts(list.accounts ?? []);
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(e) {
    e.preventDefault();
    const ok =
      editing === 'new'
        ? await call(`/api/companies/${companyId}/bank-accounts`, 'POST', form)
        : await call(`/api/companies/${companyId}/bank-accounts/${editing}`, 'PATCH', form);
    if (ok) {
      toast.success('บันทึกบัญชีแล้ว');
      setEditing(null);
    }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="sm:col-span-2 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="label mb-0 flex items-center gap-1.5">
          <Landmark size={14} /> บัญชีรับโอน (เลือกได้ตอนทำเอกสาร)
        </span>
        {editing !== 'new' ? (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setForm(EMPTY);
              setEditing('new');
            }}
          >
            <Plus size={14} /> เพิ่มบัญชี
          </button>
        ) : null}
      </div>

      {accounts === null ? (
        <LoaderCircle size={16} className="animate-spin text-[var(--color-ink-muted)]" />
      ) : accounts.length === 0 && editing !== 'new' ? (
        <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่มีบัญชี — กด &ldquo;เพิ่มบัญชี&rdquo;</p>
      ) : (
        <ul className="divide-y divide-[var(--color-line)] rounded-lg border border-[var(--color-line)]">
          {accounts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 text-sm">
                <div className="font-medium flex items-center gap-1.5">
                  {a.isDefault ? <Star size={13} className="text-[var(--color-warn)] fill-current" /> : null}
                  {a.bankName}
                  {a.branch ? <span className="text-[var(--color-ink-muted)] font-normal"> สาขา {a.branch}</span> : null}
                  {a.label ? <span className="badge badge-neutral text-[0.625rem] py-0">{a.label}</span> : null}
                  {a.isDefault ? <span className="badge badge-ok text-[0.625rem] py-0">บัญชีหลัก</span> : null}
                </div>
                <div className="text-xs text-[var(--color-ink-muted)]">
                  <span className="tnum">{a.accountNo}</span> · {a.accountName}
                </div>
              </div>
              <div className="flex gap-1">
                {!a.isDefault ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={async () => (await call(`/api/companies/${companyId}/bank-accounts/${a.id}`, 'PATCH', { isDefault: true })) && toast.success('ตั้งเป็นบัญชีหลักแล้ว')}
                  >
                    <Star size={13} /> ตั้งเป็นหลัก
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm px-2"
                  aria-label="แก้บัญชี"
                  onClick={() => {
                    setForm({ bankName: a.bankName, accountName: a.accountName, accountNo: a.accountNo, branch: a.branch ?? '', label: a.label ?? '' });
                    setEditing(a.id);
                  }}
                >
                  <Pencil size={13} />
                </button>
                {!a.isDefault ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm px-2 text-[var(--color-danger)]"
                    aria-label="ลบบัญชี"
                    disabled={busy}
                    onClick={async () => {
                      if (!confirm(`ลบบัญชี ${a.bankName} ${a.accountNo}? (เอกสารที่ออกไปแล้วยังแสดงบัญชีเดิม)`)) return;
                      if (await call(`/api/companies/${companyId}/bank-accounts/${a.id}`, 'DELETE')) toast.success('ลบบัญชีแล้ว');
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <div className="rounded-lg border border-[var(--color-brand)]/40 p-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="label">ธนาคาร *</span>
            <input className="input" value={form.bankName} onChange={set('bankName')} placeholder="เช่น กสิกรไทย" autoFocus />
          </label>
          <label className="text-sm">
            <span className="label">สาขา</span>
            <input className="input" value={form.branch} onChange={set('branch')} placeholder="ไม่บังคับ" />
          </label>
          <label className="text-sm">
            <span className="label">ชื่อบัญชี *</span>
            <input className="input" value={form.accountName} onChange={set('accountName')} />
          </label>
          <label className="text-sm">
            <span className="label">เลขที่บัญชี *</span>
            <input className="input tnum" value={form.accountNo} onChange={set('accountNo')} placeholder="xxx-x-xxxxx-x" />
          </label>
          <label className="text-sm sm:col-span-2">
            <span className="label">ป้ายเรียก (ไม่บังคับ)</span>
            <input className="input" value={form.label} onChange={set('label')} placeholder="เช่น บัญชีหน้าร้าน · บัญชีงานโครงการ" />
          </label>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
              <X size={14} /> ยกเลิก
            </button>
            {/* ปุ่มนี้อยู่ในฟอร์มข้อมูลบริษัท — ใช้ onClick ไม่ใช่ submit ไม่งั้นจะบันทึกฟอร์มใหญ่ไปด้วย */}
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกบัญชี
            </button>
          </div>
        </div>
      ) : null}
      <p className="hint">⭐ บัญชีหลัก = ค่าเริ่มต้นของทุกเอกสาร (รวมบิลจาก POS) · เปลี่ยนบัญชีได้ทีละใบตอนทำใบเสนอราคา/ใบแจ้งหนี้</p>
    </div>
  );
}
