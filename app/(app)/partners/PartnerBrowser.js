'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, MapPin, Plus } from 'lucide-react';
import { formatBaht } from '@/lib/thai';
import { PARTNER_TYPES } from '@/lib/shop';
import { Dialog, Field, SearchBox, ServerPager, apiJson, useQueryUpdater } from '@/components/ShopKit';

const EMPTY = { name: '', taxId: '', taxBranch: '', phone: '', mobile: '', email: '', creditDays: '', note: '' };

export default function PartnerBrowser({ partners, total, page, pageSize, q, type, year, years = [], sort, canManage }) {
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
          <select className="select h-9 w-36" value={year ?? ''} onChange={(e) => update({ year: e.target.value })} aria-label="ปีของยอดซื้อขาย">
            <option value="">ยอดทุกปี</option>
            {years.map((y) => (
              <option key={y} value={y}>ยอดปี {y + 543}</option>
            ))}
          </select>
          <button
            type="button"
            className={`btn btn-sm ${sort === 'total' ? 'btn-primary' : 'btn-ghost border border-[var(--color-line)]'}`}
            onClick={() => update({ sort: sort === 'total' ? '' : 'total' })}
            title="เรียงตามยอดซื้อขายมากไปน้อย"
          >
            เรียงตามยอด
          </button>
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
              <th className="hidden xl:table-cell">ที่อยู่</th>
              <th className="text-end">{type === 'supplier' ? 'เราซื้อ' : type === 'customer' ? 'ซื้อจากเรา' : 'ยอดซื้อขาย'}</th>
            </tr>
          </thead>
          <tbody>
            {partners.length === 0 ? (
              <tr>
                <td colSpan={6} className="text-center text-[var(--color-ink-muted)] py-8">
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
                  <td className="hidden xl:table-cell text-xs text-[var(--color-ink-muted)] max-w-xs truncate">
                    {p.addresses?.[0] ? [p.addresses[0].addressLine, p.addresses[0].province].filter(Boolean).join(' ') : '—'}
                  </td>
                  <td className="text-end tnum whitespace-nowrap">
                    <StatCell stat={p.stats?.sales} />
                    <StatCell stat={p.stats?.purchases} buy />
                    {!p.stats?.sales && !p.stats?.purchases ? <span className="text-[var(--color-ink-muted)]">—</span> : null}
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

function StatCell({ stat, buy = false }) {
  if (!stat) return null;
  return (
    <div>
      <span className={buy ? 'text-[var(--color-violet)]' : ''}>{formatBaht(stat.total, { decimals: 0 })}</span>
      <div className="text-[10px] text-[var(--color-ink-muted)]">
        {buy ? 'เราซื้อ ' : ''}
        {stat.count} ใบ
      </div>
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
            <PartnerFields form={form} set={set} />
          </form>
        ) : (
          <dl className="grid gap-2 sm:grid-cols-2 text-sm">
            <div>เลขผู้เสียภาษี: <span className="tnum">{p.taxId ?? '—'}</span></div>
            <div>โทร: <span className="tnum">{[p.phone, p.mobile].filter(Boolean).join(', ') || '—'}</span></div>
          </dl>
        )}

        <PartnerStats partnerId={p.id} type={p.type} />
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

/** ยอดซื้อ/ขายต่อปี และสินค้าที่ซื้อ/ขายกับคู่ค้ารายนี้ */
function PartnerStats({ partnerId, type }) {
  const [year, setYear] = useState('');
  const [data, setData] = useState(null);
  const [kind, setKind] = useState(type === 'supplier' ? 'purchases' : 'sales');

  useEffect(() => {
    setData(null);
    fetch(`/api/partners/${partnerId}/stats${year ? `?year=${year}` : ''}`)
      .then(apiJson)
      .then(setData)
      .catch((err) => toast.error(err.message));
  }, [partnerId, year]);

  const stat = data?.[kind];
  const allYears = [...new Set([...(data?.sales?.years ?? []), ...(data?.purchases?.years ?? [])].map((y) => y.year))].sort((a, b) => b - a);
  const title = kind === 'purchases' ? 'เราซื้อจากร้านนี้' : 'ลูกค้ารายนี้ซื้อจากเรา';

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          {type === 'both' ? (
            [['sales', 'ขายให้'], ['purchases', 'ซื้อจาก']].map(([k, label]) => (
              <button key={k} type="button" className={`btn btn-sm ${kind === k ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setKind(k)}>
                {label}
              </button>
            ))
          ) : (
            <h4 className="text-sm font-semibold">{title}</h4>
          )}
        </div>
        <select className="select h-8 w-32 text-sm" value={year} onChange={(e) => setYear(e.target.value)}>
          <option value="">ทุกปี</option>
          {allYears.map((y) => (
            <option key={y} value={y}>ปี {y + 543}</option>
          ))}
        </select>
      </div>

      {!data ? (
        <div className="py-6 grid place-items-center"><LoaderCircle className="animate-spin" size={18} /></div>
      ) : !stat || !stat.years.length ? (
        <p className="text-xs text-[var(--color-ink-muted)]">ยังไม่มีประวัติ{kind === 'purchases' ? 'การซื้อ' : 'การขาย'}</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {stat.years.map((y) => (
              <button
                key={y.year}
                type="button"
                onClick={() => setYear(String(y.year) === year ? '' : String(y.year))}
                className={`rounded-lg border px-3 py-1.5 text-start ${String(y.year) === year ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)]' : 'border-[var(--color-line)]'}`}
              >
                <div className="text-[10px] text-[var(--color-ink-muted)]">ปี {y.year + 543} · {y.count} ใบ</div>
                <div className="font-semibold tnum">{formatBaht(y.total, { decimals: 0 })}</div>
              </button>
            ))}
          </div>
          <div className="text-sm">
            รวม{year ? `ปี ${Number(year) + 543}` : 'ทุกปี'} <b className="tnum">{formatBaht(stat.total)}</b> จาก {stat.count} ใบ · {stat.items.length} รายการสินค้า
          </div>
          <div className="table-wrap max-h-96 overflow-y-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>สินค้า</th>
                  <th className="text-end">จำนวน</th>
                  <th className="text-end">ยอดรวม</th>
                  <th className="text-end hidden sm:table-cell">ราคาล่าสุด</th>
                  <th className="hidden sm:table-cell">ล่าสุด</th>
                </tr>
              </thead>
              <tbody>
                {stat.items.map((it, i) => (
                  <tr key={`${it.itemId ?? it.name}-${i}`}>
                    <td>
                      <div>{it.name}</div>
                      {it.sku ? <div className="text-xs tnum text-[var(--color-ink-muted)]">{it.sku}</div> : null}
                    </td>
                    <td className="text-end tnum whitespace-nowrap">{Number(it.qty).toLocaleString('th-TH')} {it.unit}</td>
                    <td className="text-end tnum">{formatBaht(it.amount, { decimals: 0 })}</td>
                    <td className="text-end tnum hidden sm:table-cell">{it.lastPrice != null ? formatBaht(it.lastPrice) : '—'}</td>
                    <td className="tnum text-xs hidden sm:table-cell">
                      {it.last ? new Date(it.last).toLocaleDateString('th-TH', { timeZone: 'UTC', day: 'numeric', month: 'short', year: '2-digit' }) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
