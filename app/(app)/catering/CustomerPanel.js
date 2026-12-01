'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { LoaderCircle, Plus, Search, Trash2, X, Pencil, Phone } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import Pagination, { usePaged } from '@/components/Pagination';
import { formatBaht, formatDateTh } from '@/lib/thai';
import { CUSTOMER_TYPES, customerLabel } from '@/lib/catering-customer';

const EMPTY = {
  fullName: '',
  displayName: '',
  customerType: 'individual',
  phone: '',
  phoneAlt: '',
  email: '',
  lineId: '',
  taxId: '',
  isVatRegistered: false,
  notes: '',
};

/**
 * ทะเบียนลูกค้าหม้อโปรด — โครงเดียวกับลูกค้ารถตู้
 *
 * เก็บชื่อ เบอร์ ช่องทางติดต่อ และเลขผู้เสียภาษีไว้ที่เดียว เพื่อให้ตอนเปิดออเดอร์
 * เลือกจากรายชื่อได้แทนการพิมพ์ใหม่ทุกครั้ง — ชื่อที่พิมพ์ใหม่ทุกครั้งคือเหตุผลที่
 * รายงาน "ลูกค้าประจำ" ของระบบเดิมนับคนเดียวกันเป็นหลายคน
 */
export default function CustomerPanel({ canManage, onChanged }) {
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // null | {} (ใหม่) | customer
  const paged = usePaged(rows, undefined, q);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
      const res = await fetch(`/api/catering/customers${params}`);
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'โหลดรายชื่อลูกค้าไม่สำเร็จ');
        return;
      }
      setRows(body.customers ?? []);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    const timer = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, q]);

  async function remove(customer) {
    if (!confirm(`ปิดการใช้งานลูกค้า "${customerLabel(customer)}" ?\nประวัติออเดอร์เดิมยังอยู่ครบ`)) return;
    try {
      const res = await fetch(`/api/catering/customers/${customer.id}`, { method: 'DELETE' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ลบไม่สำเร็จ');
        return;
      }
      toast.success('ปิดการใช้งานลูกค้าแล้ว');
      load();
      onChanged?.();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-48">
          <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
          <input
            className="input ps-9"
            placeholder="ค้นหาชื่อลูกค้า เบอร์โทร หรือรหัสลูกค้า…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {canManage ? (
          <button className="btn btn-primary btn-sm" onClick={() => setEditing({ ...EMPTY })}>
            <Plus size={15} /> เพิ่มลูกค้า
          </button>
        ) : null}
      </div>

      <Card title={`ลูกค้า (${rows?.length ?? 0})`} bodyClass="">
        {loading ? (
          <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-6 justify-center">
            <LoaderCircle size={15} className="animate-spin" /> กำลังโหลด…
          </p>
        ) : !rows?.length ? (
          <EmptyState
            icon="Users"
            title={q ? 'ไม่พบลูกค้าที่ตรงกับคำค้น' : 'ยังไม่มีข้อมูลลูกค้า'}
            description={
              q
                ? 'ลองค้นด้วยเบอร์โทรแทน — บางรายบันทึกชื่อเล่นไว้'
                : 'เพิ่มลูกค้าไว้ล่วงหน้า หรือปล่อยให้ระบบเก็บให้อัตโนมัติเมื่อเปิดออเดอร์ใหม่'
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>ลูกค้า</th>
                  <th>ติดต่อ</th>
                  <th className="num">ออเดอร์</th>
                  <th className="num">ยอดสะสม</th>
                  <th>สั่งล่าสุด</th>
                  {canManage ? <th style={{ width: '6rem' }} /> : null}
                </tr>
              </thead>
              <tbody>
                {paged.slice.map((c) => (
                  <tr key={c.id}>
                    <td className="max-w-56">
                      <span className="block truncate font-medium">{customerLabel(c)}</span>
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        {c.customerCode}
                        {c.customerType === 'organization' ? ' · นิติบุคคล' : ''}
                        {c.taxId ? ` · ${c.taxId}` : ''}
                      </span>
                    </td>
                    <td className="text-sm">
                      <span className="block">{c.phone && c.phone !== '-' ? c.phone : '—'}</span>
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        {[c.lineId ? `LINE ${c.lineId}` : null, c.email].filter(Boolean).join(' · ') || ' '}
                      </span>
                    </td>
                    <td className="num tnum">{c.totalOrders ?? 0}</td>
                    <td className="num tnum">{formatBaht(c.lifetimeValue ?? 0, { decimals: 0 })}</td>
                    <td className="text-sm whitespace-nowrap">
                      {c.lastOrderAt ? formatDateTh(c.lastOrderAt) : '—'}
                    </td>
                    {canManage ? (
                      <td>
                        <div className="flex gap-1">
                          <button
                            className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-brand)]"
                            onClick={() => setEditing(c)}
                            aria-label={`แก้ไข ${customerLabel(c)}`}
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                            onClick={() => remove(c)}
                            aria-label={`ลบ ${customerLabel(c)}`}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          page={paged.page}
          pages={paged.pages}
          total={paged.total}
          onChange={paged.setPage}
          unit="ราย"
        />
      </Card>

      {editing ? (
        <CustomerDialog
          customer={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
            onChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}

// ---------- ฟอร์มเพิ่ม/แก้ไข ---------------------------------------------------

export function CustomerDialog({ customer, onClose, onSaved, title }) {
  const isNew = !customer?.id;
  const [form, setForm] = useState(() => ({ ...EMPTY, ...customer, phone: customer?.phone === '-' ? '' : (customer?.phone ?? '') }));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(event) {
    event.preventDefault();
    if (!form.fullName.trim()) {
      toast.error('กรุณากรอกชื่อลูกค้า');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(isNew ? '/api/catering/customers' : `/api/catering/customers/${customer.id}`, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(isNew ? 'เพิ่มลูกค้าแล้ว' : 'บันทึกข้อมูลลูกค้าแล้ว');
      onSaved?.(body.customer);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4" onMouseDown={onClose}>
      <div
        className="w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-xl bg-[var(--color-surface)] shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 p-5 border-b border-[var(--color-line)]">
          <div>
            <h3 className="font-semibold">{title ?? (isNew ? 'เพิ่มลูกค้า' : 'แก้ไขข้อมูลลูกค้า')}</h3>
            <p className="text-sm text-[var(--color-ink-soft)]">
              {isNew ? 'กรอกอย่างน้อยชื่อลูกค้า ที่เหลือเติมทีหลังได้' : customer.customerCode}
            </p>
          </div>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={submit} className="p-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="field sm:col-span-2">
              <label className="label" htmlFor="cc-name">
                ชื่อลูกค้า <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input id="cc-name" className="input" value={form.fullName} onChange={set('fullName')} required />
            </div>
            <div className="field">
              <label className="label" htmlFor="cc-display">ชื่อที่ใช้เรียก</label>
              <input
                id="cc-display"
                className="input"
                placeholder="เช่น ร้านป้าแดง / คุณเอ"
                value={form.displayName ?? ''}
                onChange={set('displayName')}
              />
              <p className="hint">เว้นว่าง = ใช้ชื่อด้านบน</p>
            </div>
            <div className="field">
              <label className="label" htmlFor="cc-type">ประเภท</label>
              <select id="cc-type" className="select" value={form.customerType} onChange={set('customerType')}>
                {CUSTOMER_TYPES.map((t) => (
                  <option key={t.key} value={t.key}>{t.label}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="cc-phone">เบอร์โทร</label>
              <input id="cc-phone" className="input" value={form.phone ?? ''} onChange={set('phone')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="cc-phone2">เบอร์สำรอง</label>
              <input id="cc-phone2" className="input" value={form.phoneAlt ?? ''} onChange={set('phoneAlt')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="cc-line">LINE ID</label>
              <input id="cc-line" className="input" value={form.lineId ?? ''} onChange={set('lineId')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="cc-email">อีเมล</label>
              <input id="cc-email" type="email" className="input" value={form.email ?? ''} onChange={set('email')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="cc-tax">เลขประจำตัวผู้เสียภาษี</label>
              <input id="cc-tax" className="input tnum" maxLength={13} value={form.taxId ?? ''} onChange={set('taxId')} />
            </div>
            <label className="flex items-center gap-2 text-sm self-end pb-2">
              <input
                type="checkbox"
                className="w-4 h-4 accent-[var(--color-brand)]"
                checked={Boolean(form.isVatRegistered)}
                onChange={(e) => setForm((f) => ({ ...f, isVatRegistered: e.target.checked }))}
              />
              จดทะเบียน VAT
            </label>
            <div className="field sm:col-span-2">
              <label className="label" htmlFor="cc-notes">บันทึกภายใน</label>
              <textarea
                id="cc-notes"
                className="textarea"
                placeholder="เช่น ไม่กินเผ็ด · ส่งก่อน 10 โมงเสมอ · จ่ายเงินสดหน้างาน"
                value={form.notes ?? ''}
                onChange={set('notes')}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              ยกเลิก
            </button>
            <button className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Phone size={15} />}
              {isNew ? 'เพิ่มลูกค้า' : 'บันทึก'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
