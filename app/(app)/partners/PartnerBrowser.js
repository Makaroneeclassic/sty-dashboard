'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, MapPin, Plus } from 'lucide-react';
import { formatBaht } from '@/lib/thai';
import { PARTNER_TYPES, syncedFrom } from '@/lib/shop';
import { Dialog, Field, SearchBox, ServerPager, SyncedNotice, apiJson, useQueryUpdater } from '@/components/ShopKit';

const EMPTY = { name: '', taxId: '', taxBranch: '', phone: '', mobile: '', email: '', creditDays: '', note: '' };

export default function PartnerBrowser({ partners, total, page, pageSize, q, type, canManage }) {
  const { update, pending } = useQueryUpdater();
  const [openId, setOpenId] = useState(null);
  const [creating, setCreating] = useState(false);

  return (
    <div className="card">
      <div className="card-header flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {[['', 'ทั้งหมด'], ['customer', 'ลูกค้า'], ['supplier', 'ผู้จำหน่าย']].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`btn btn-sm ${type === key ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => update({ type: key })}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox value={q} onSearch={(text) => update({ q: text })} placeholder="ค้นชื่อ รหัส เลขภาษี หรือเบอร์โทร" className="w-64" />
          {canManage ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
              <Plus size={14} /> เพิ่มคู่ค้า
            </button>
          ) : null}
        </div>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>รหัส</th>
              <th>ชื่อ</th>
              <th className="hidden md:table-cell">เลขผู้เสียภาษี</th>
              <th className="hidden sm:table-cell">โทร</th>
              <th className="hidden lg:table-cell">ที่อยู่</th>
            </tr>
          </thead>
          <tbody>
            {partners.length === 0 ? (
              <tr>
                <td colSpan={5} className="text-center text-[var(--color-ink-muted)] py-8">
                  ไม่พบคู่ค้าที่ตรงกับการค้นหา
                </td>
              </tr>
            ) : (
              partners.map((p) => (
                <tr key={p.id} className="cursor-pointer hover:bg-[var(--color-surface-muted)]" onClick={() => setOpenId(p.id)}>
                  <td className="tnum whitespace-nowrap">
                    {p.code}
                    {!type ? <span className={`badge ${PARTNER_TYPES[p.type]?.tone} ms-2`}>{PARTNER_TYPES[p.type]?.label}</span> : null}
                  </td>
                  <td className="font-medium">{p.name}</td>
                  <td className="hidden md:table-cell tnum text-xs">
                    {p.taxId ?? '—'}
                    {p.taxId && p.taxBranch ? ` (${p.taxBranch === '00000' ? 'สนญ.' : p.taxBranch})` : ''}
                  </td>
                  <td className="hidden sm:table-cell tnum text-xs">{[p.phone, p.mobile].filter(Boolean).join(', ') || '—'}</td>
                  <td className="hidden lg:table-cell text-xs text-[var(--color-ink-muted)] max-w-xs truncate">
                    {p.addresses?.[0] ? [p.addresses[0].addressLine, p.addresses[0].province].filter(Boolean).join(' ') : '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <ServerPager page={page} pageSize={pageSize} total={total} pending={pending} unit="ราย" onChange={(p) => update({ page: p })} />

      {openId ? <PartnerDialog id={openId} canManage={canManage} onClose={() => setOpenId(null)} /> : null}
      {creating ? <CreatePartnerDialog defaultType={type || 'customer'} onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

function PartnerFields({ form, set }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="ชื่อ (ตามที่ออกบิล)" className="sm:col-span-2">
        <input className="input" value={form.name} onChange={set('name')} required />
      </Field>
      <Field label="เลขประจำตัวผู้เสียภาษี" hint="13 หลัก — เว้นว่างได้ถ้าเป็นบุคคลทั่วไป">
        <input className="input tnum" inputMode="numeric" value={form.taxId} onChange={set('taxId')} />
      </Field>
      <Field label="สาขา" hint="สำนักงานใหญ่ = 00000">
        <input className="input tnum" inputMode="numeric" value={form.taxBranch} onChange={set('taxBranch')} />
      </Field>
      <Field label="โทรศัพท์">
        <input className="input tnum" value={form.phone} onChange={set('phone')} />
      </Field>
      <Field label="มือถือ">
        <input className="input tnum" value={form.mobile} onChange={set('mobile')} />
      </Field>
      <Field label="อีเมล">
        <input type="email" className="input" value={form.email} onChange={set('email')} />
      </Field>
      <Field label="เครดิต (วัน)">
        <input type="number" min="0" max="365" className="input tnum text-end" value={form.creditDays} onChange={set('creditDays')} />
      </Field>
      <Field label="หมายเหตุ" className="sm:col-span-2">
        <textarea className="input min-h-16" value={form.note} onChange={set('note')} />
      </Field>
    </div>
  );
}

function PartnerDialog({ id, canManage, onClose }) {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await apiJson(await fetch(`/api/partners/${id}`));
      setData(d);
      setForm(Object.fromEntries(Object.keys(EMPTY).map((k) => [k, d.partner[k] ?? ''])));
    } catch (err) {
      toast.error(err.message);
      onClose();
    }
  }, [id, onClose]);

  useEffect(() => {
    load();
  }, [load]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiJson(
        await fetch(`/api/partners/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(form),
        })
      );
      toast.success('บันทึกแล้ว');
      router.refresh();
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!data || !form) {
    return (
      <Dialog title="กำลังโหลด…" onClose={onClose}>
        <div className="py-8 grid place-items-center">
          <LoaderCircle className="animate-spin" />
        </div>
      </Dialog>
    );
  }

  const p = data.partner;
  return (
    <Dialog
      wide
      title={p.name}
      subtitle={
        <span className="tnum">
          {p.code} · {PARTNER_TYPES[p.type]?.label}
          {p.creditDays ? ` · เครดิต ${p.creditDays} วัน` : ''}
        </span>
      }
      onClose={onClose}
      footer={
        canManage ? (
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              ปิด
            </button>
            <button type="submit" form="partner-form" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก
            </button>
          </>
        ) : null
      }
    >
      <div className="space-y-5">
        {p.addresses.length ? (
          <section className="space-y-2">
            <h4 className="text-sm font-semibold">ที่อยู่</h4>
            {p.addresses.map((a) => (
              <div key={a.id} className="flex gap-2 text-sm">
                <MapPin size={14} className="mt-1 shrink-0 text-[var(--color-ink-muted)]" />
                <div>
                  {a.name && a.name !== p.name ? <div className="font-medium">{a.name}</div> : null}
                  <div>{[a.addressLine, a.province, a.postalCode].filter(Boolean).join(' ') || '—'}</div>
                  <div className="text-xs text-[var(--color-ink-muted)]">
                    {a.kind === 'shipping' ? 'ที่อยู่ส่งของ' : a.isDefault ? 'ที่อยู่ออกบิล (หลัก)' : 'ที่อยู่อื่น'}
                    {a.contactName ? ` · ติดต่อ ${a.contactName}` : ''}
                    {a.phone ? ` · ${a.phone}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </section>
        ) : null}

        {canManage ? (
          <form id="partner-form" onSubmit={save} className="space-y-3">
            <SyncedNotice source={syncedFrom(p)} />
            <PartnerFields form={form} set={set} />
          </form>
        ) : (
          <dl className="grid gap-2 sm:grid-cols-2 text-sm">
            <div>เลขผู้เสียภาษี: <span className="tnum">{p.taxId ?? '—'}</span></div>
            <div>โทร: <span className="tnum">{[p.phone, p.mobile].filter(Boolean).join(', ') || '—'}</span></div>
          </dl>
        )}

        <section>
          <h4 className="text-sm font-semibold mb-2">สินค้าที่เคยซื้อ (ราคาล่าสุด)</h4>
          {data.lastPrices.length === 0 ? (
            <p className="text-xs text-[var(--color-ink-muted)]">ยังไม่มีประวัติ</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>สินค้า</th>
                    <th>วันที่</th>
                    <th className="text-end">ราคาที่ขาย</th>
                    <th className="text-end">ราคาหน้าร้าน</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lastPrices.map((lp) => (
                    <tr key={lp.id}>
                      <td>
                        <span className="tnum text-xs text-[var(--color-ink-muted)] me-2">{lp.item.sku}</span>
                        {lp.item.name}
                      </td>
                      <td className="tnum text-xs">
                        {lp.lastDate ? new Date(lp.lastDate).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' }) : '—'}
                      </td>
                      <td className="text-end tnum">{formatBaht(lp.lastPrice)}</td>
                      <td className="text-end tnum text-[var(--color-ink-muted)]">
                        {Number(lp.item.salePrice) > 0 ? formatBaht(lp.item.salePrice) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </Dialog>
  );
}

function CreatePartnerDialog({ defaultType, onClose }) {
  const router = useRouter();
  const [type, setType] = useState(defaultType);
  const [form, setForm] = useState(EMPTY);
  const [address, setAddress] = useState({ addressLine: '', province: '', postalCode: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setAddr = (k) => (e) => setAddress((a) => ({ ...a, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const { partner } = await apiJson(
        await fetch('/api/partners', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...form, type, address }),
        })
      );
      toast.success(`เพิ่ม ${partner.code} แล้ว`);
      router.refresh();
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="เพิ่มคู่ค้าใหม่"
      subtitle="ระบบออกรหัส CM-/SP- ต่อจากเลขล่าสุดให้เอง"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" form="create-partner" className="btn btn-primary btn-sm" disabled={busy}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก
          </button>
        </>
      }
    >
      <form id="create-partner" onSubmit={submit} className="space-y-4">
        <div className="flex gap-1">
          {['customer', 'supplier'].map((t) => (
            <button key={t} type="button" className={`btn btn-sm ${type === t ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setType(t)}>
              {PARTNER_TYPES[t].label}
            </button>
          ))}
        </div>
        <PartnerFields form={form} set={set} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="ที่อยู่ออกบิล" className="sm:col-span-3">
            <textarea className="input min-h-16" value={address.addressLine} onChange={setAddr('addressLine')} />
          </Field>
          <Field label="จังหวัด" className="sm:col-span-2">
            <input className="input" value={address.province} onChange={setAddr('province')} />
          </Field>
          <Field label="รหัสไปรษณีย์">
            <input className="input tnum" inputMode="numeric" value={address.postalCode} onChange={setAddr('postalCode')} />
          </Field>
        </div>
      </form>
    </Dialog>
  );
}
