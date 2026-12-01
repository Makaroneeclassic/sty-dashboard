'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Plus, LoaderCircle, PackagePlus, Pencil, Search, Trash2, X } from 'lucide-react';
import PhotoUpload from '@/components/PhotoUpload';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import Pagination, { usePaged } from '@/components/Pagination';
import { MOVEMENTS, ITEM_TYPES, DEFAULT_ITEM_TYPE, validateMovement } from '@/lib/inventory';
import { photoUrl } from '@/lib/photos';
import { formatBaht } from '@/lib/thai';

/**
 * แผงจัดการคลัง — เพิ่มรายการใหม่ และบันทึกการเข้าออกของแต่ละรายการ
 *
 * แผงเคลื่อนไหวเปิดใต้แถวที่กด ไม่ใช่ modal — คนทำสต๊อกมักบันทึกหลายรายการติดกัน
 * การเด้ง modal ทุกครั้งทำให้เสียจังหวะและมองไม่เห็นยอดของรายการอื่น
 */
export default function InventoryBoard({
  items,
  canManage,
  canDelete,
  crossCompany,
  companies = [],
  defaultCompanyId = '',
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [moving, setMoving] = useState(null); // รายการที่กำลังบันทึกการเคลื่อนไหว
  const [editing, setEditing] = useState(null); // รายการที่กำลังแก้ข้อมูล
  const [type, setType] = useState('all');
  const [query, setQuery] = useState('');

  const visible = items.filter((i) => {
    if (type !== 'all' && (i.itemType ?? 'supply') !== type) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${i.sku} ${i.name} ${i.category ?? ''} ${i.location ?? ''}`.toLowerCase().includes(q);
  });

  const paged = usePaged(visible, undefined, `${type}|${query}`);

  const countOf = (key) => items.filter((i) => (i.itemType ?? 'supply') === key).length;

  return (
    <div className="space-y-4">
      {/* ---- แถบกรอง ---- */}
      <div className="flex flex-wrap items-center gap-2">
        {canManage ? (
          <button className="btn btn-primary btn-sm" onClick={() => setCreating((v) => !v)}>
            <Plus size={15} /> เพิ่มรายการในคลัง
          </button>
        ) : null}

        <div className="relative">
          <Search size={14} className="absolute start-2.5 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
          <input
            className="input h-9 ps-8 w-56"
            placeholder="ค้นหา SKU ชื่อ หมวด ที่เก็บ"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <span className="flex flex-wrap gap-1.5">
          <TypeChip active={type === 'all'} onClick={() => setType('all')} count={items.length}>
            ทั้งหมด
          </TypeChip>
          {Object.entries(ITEM_TYPES).map(([key, t]) => (
            <TypeChip key={key} active={type === key} onClick={() => setType(key)} count={countOf(key)}>
              {t.label}
            </TypeChip>
          ))}
        </span>
      </div>

      {creating ? (
        <CreateForm
          companies={companies}
          defaultCompanyId={defaultCompanyId}
          onDone={() => {
            setCreating(false);
            router.refresh();
          }}
        />
      ) : null}

      {/* ---- แก้ข้อมูลรายการ เปิดจากปุ่มดินสอในแถว ---- */}
      {editing ? (
        <EditDialog
          item={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); router.refresh(); }}
        />
      ) : null}

      {/* ---- ฟอร์มบันทึกของเข้า–ออก เปิดจากการกดแถวในตารางด้านล่าง ---- */}
      {moving ? (
        <MovementForm
          item={moving}
          onDone={() => { setMoving(null); router.refresh(); }}
          onCancel={() => setMoving(null)}
        />
      ) : null}

      {/* ---- รายการในคลัง ---- */}
      <div className="card">
        <div className="card-header flex flex-wrap items-center justify-between gap-2">
          <h3 className="card-title">รายการในคลัง ({visible.length})</h3>
          {canManage ? (
            <span className="text-xs text-[var(--color-ink-muted)]">
              กดที่แถวเพื่อบันทึกของเข้า–ออกของรายการนั้น
            </span>
          ) : null}
        </div>

        {visible.length === 0 ? (
          <div className="card-body">
            <p className="text-sm text-[var(--color-ink-muted)] text-center py-6">
              {items.length === 0 ? 'ยังไม่มีรายการในคลัง' : 'ไม่พบรายการที่ตรงกับตัวกรอง'}
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="w-14">รูป</th>
                  <th>SKU</th>
                  <th>ชื่อรายการ</th>
                  <th>ประเภท</th>
                  <th>หมวด</th>
                  {crossCompany ? <th>บริษัท</th> : null}
                  <th className="num">คงเหลือ</th>
                  <th className="num">จุดสั่งซื้อ</th>
                  <th className="num">ต้นทุน/หน่วย</th>
                  <th className="num">มูลค่า</th>
                  {canManage ? <th style={{ width: '3rem' }} /> : null}
                  {canDelete ? <th style={{ width: '2.5rem' }} /> : null}
                </tr>
              </thead>
              <tbody>
                {paged.slice.map((i) => {
                  const low = Number(i.quantity) <= Number(i.reorderPoint);
                  const t = ITEM_TYPES[i.itemType ?? 'supply'] ?? ITEM_TYPES.supply;
                  const active = moving?.id === i.id;
                  return (
                    <tr
                      key={i.id}
                      onClick={canManage ? () => setMoving(active ? null : i) : undefined}
                      className={`${canManage ? 'cursor-pointer hover:bg-[var(--color-surface-muted)]' : ''} ${
                        active ? 'bg-[var(--color-surface-muted)]' : ''
                      }`}
                    >
                      <td>
                        <ItemThumb item={i} />
                      </td>
                      <td className="tnum text-[var(--color-ink-muted)]">{i.sku}</td>
                      <td className="font-medium">{i.name}</td>
                      <td>
                        <span className={`badge ${t.tone}`}>{t.label}</span>
                      </td>
                      <td className="text-xs">{i.category ?? '-'}</td>
                      {crossCompany ? (
                        <td className="text-xs">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full" style={{ background: i.company?.colorHex }} />
                            {i.company?.code}
                          </span>
                        </td>
                      ) : null}
                      <td className="num tnum">
                        <span className={low ? 'text-[var(--color-danger)] font-semibold' : ''}>
                          {Number(i.quantity)} {i.unit}
                        </span>
                      </td>
                      <td className="num tnum text-[var(--color-ink-muted)]">{Number(i.reorderPoint)}</td>
                      <td className="num tnum">{i.unitCost ? formatBaht(i.unitCost, { decimals: 0 }) : '-'}</td>
                      <td className="num tnum">
                        {formatBaht(Number(i.quantity) * Number(i.unitCost ?? 0), { decimals: 0 })}
                      </td>
                      {canManage ? (
                        <td>
                          {/* กันไม่ให้การกดปุ่มนี้ไปเปิดฟอร์มของเข้า–ออกของแถวไปด้วย */}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm px-2"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditing(i);
                            }}
                            title={`แก้ไข ${i.name}`}
                            aria-label={`แก้ไข ${i.name}`}
                          >
                            <Pencil size={15} />
                          </button>
                        </td>
                      ) : null}
                      {canDelete ? (
                        // stopPropagation ที่ td เพราะทั้งกล่องยืนยันอยู่ในนี้ ไม่ใช่แค่ปุ่ม
                        <td className="text-end" onClick={(e) => e.stopPropagation()}>
                          <DeleteRecordButton type="inventory_item" id={i.id} name={i.name} />
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          page={paged.page}
          pages={paged.pages}
          total={paged.total}
          onChange={paged.setPage}
        />
      </div>
    </div>
  );
}

/** รูปย่อ — ช่องว่างมีกรอบจาง ๆ ไว้ ให้ความสูงของแถวเท่ากันทุกแถว */
function ItemThumb({ item }) {
  const url = photoUrl(item.imageKey);
  if (!url) {
    return <span className="block w-10 h-10 rounded-md border border-dashed border-[var(--color-line)]" aria-hidden />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={item.name} className="w-10 h-10 rounded-md object-cover border border-[var(--color-line)]" />;
}

function TypeChip({ active, onClick, count, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`btn btn-sm ${active ? 'btn-primary' : 'btn-ghost'}`}
    >
      {children}
      <span className="ms-1 text-xs tnum opacity-70">{count}</span>
    </button>
  );
}

function CreateForm({ onDone, companies = [], defaultCompanyId = '' }) {
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    companyId: defaultCompanyId,
    sku: '',
    name: '',
    unit: 'ชิ้น',
    itemType: DEFAULT_ITEM_TYPE,
    category: '',
    reorderPoint: 0,
    unitCost: '',
    location: '',
    imageKey: '',
  });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/inventory', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(`เพิ่ม ${data.item.sku} แล้ว — บันทึกของที่มีอยู่ผ่าน "รับเข้า"`);
      onDone();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-[var(--color-line)] p-4 space-y-4">
      <p className="text-sm font-semibold flex items-center gap-2">
        <PackagePlus size={16} /> รายการใหม่ในคลัง
      </p>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="รหัสสินค้า (SKU)" required>
          <input className="input" placeholder="CAM-SD128" value={form.sku} onChange={set('sku')} required />
        </Field>
        <Field label="ชื่อรายการ" required className="lg:col-span-2">
          <input className="input" value={form.name} onChange={set('name')} required />
        </Field>
        {/* เลือกได้เฉพาะคนที่เห็นหลายบริษัท — คนอื่นลงบริษัทตัวเองอยู่แล้ว
            ช่องที่มีตัวเลือกเดียวมีแต่ทำให้ฟอร์มยาวขึ้นเปล่า ๆ */}
        {companies.length > 1 ? (
          <Field label="ทรัพย์สินของบริษัท" required hint="ของชิ้นนี้ลงทะเบียนในนามบริษัทไหน">
            <select className="select" value={form.companyId} onChange={set('companyId')} required>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code ? `${c.code} · ${c.name}` : c.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        <Field label="ประเภทรายการ" hint={ITEM_TYPES[form.itemType]?.hint}>
          <select className="select" value={form.itemType} onChange={set('itemType')}>
            {Object.entries(ITEM_TYPES).map(([key, t]) => (
              <option key={key} value={key}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="หน่วยนับ">
          <input className="input" value={form.unit} onChange={set('unit')} />
        </Field>
        <Field label="หมวด">
          <input className="input" placeholder="อุปกรณ์ถ่ายทำ" value={form.category} onChange={set('category')} />
        </Field>
        <Field label="จุดสั่งซื้อซ้ำ" hint="ต่ำกว่านี้ระบบจะขึ้นเตือน">
          <input
            type="number"
            min="0"
            step="0.01"
            className="input tnum text-end"
            value={form.reorderPoint}
            onChange={set('reorderPoint')}
          />
        </Field>
        <Field label="ต้นทุนต่อหน่วยตั้งต้น" hint="ปล่อยว่างได้ ระบบจะคิดให้ตอนรับของเข้า">
          <input
            type="number"
            min="0"
            step="0.01"
            className="input tnum text-end"
            value={form.unitCost}
            onChange={set('unitCost')}
          />
        </Field>
        <Field label="ที่เก็บ" className="sm:col-span-2">
          <input className="input" placeholder="ชั้น 2 ห้องอุปกรณ์" value={form.location} onChange={set('location')} />
        </Field>

        <PhotoUpload
          purpose="inventory"
          label="รูปสินค้า"
          hint="ช่วยให้คนเบิกของหยิบถูกชิ้น — PNG, JPEG หรือ WebP ไม่เกิน 8 MB"
          value={form.imageKey}
          onChange={(next) => setForm((f) => ({ ...f, imageKey: next?.key ?? '' }))}
        />
      </div>

      <div className="flex justify-end">
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกรายการ
        </button>
      </div>
    </form>
  );
}

/**
 * แก้ข้อมูลรายการในคลัง
 *
 * **ไม่มีช่องแก้ยอดคงเหลือโดยตั้งใจ** — ยอดต้องมาจากการเคลื่อนไหวเสมอ ถ้านับแล้ว
 * ไม่ตรงให้ใช้ "ปรับยอดตามการนับจริง" ซึ่งบังคับให้ระบุเหตุผลและทิ้งร่องรอยไว้
 * คลังที่แก้ยอดได้ด้วยการพิมพ์ทับคือคลังที่ตรวจสอบย้อนหลังไม่ได้
 *
 * ต้นทุนต่อหน่วยแก้ได้ (บางทีราคาตั้งต้นกรอกผิดตั้งแต่แรก) แต่มีคำเตือนกำกับ
 * เพราะมันเปลี่ยนมูลค่าคลังทั้งก้อนทันที
 */
function EditDialog({ item, onClose, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const [form, setForm] = useState({
    sku: item.sku ?? '',
    name: item.name ?? '',
    itemType: item.itemType ?? DEFAULT_ITEM_TYPE,
    unit: item.unit ?? 'ชิ้น',
    category: item.category ?? '',
    reorderPoint: String(Number(item.reorderPoint ?? 0)),
    unitCost: item.unitCost == null ? '' : String(Number(item.unitCost)),
    location: item.location ?? '',
    imageKey: item.imageKey ?? '',
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const costChanged = String(Number(form.unitCost || 0)) !== String(Number(item.unitCost ?? 0));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/inventory/${item.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(`บันทึก ${data.item.sku} แล้ว`);
      onSaved();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!armed) {
      setArmed(true);
      setTimeout(() => setArmed(false), 4000);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/inventory/${item.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ลบไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'ลบแล้ว');
      onSaved();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
      setArmed(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl text-start"
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div className="min-w-0">
            <h3 className="font-semibold flex items-center gap-2">
              <Pencil size={16} /> แก้ไขรายการในคลัง
            </h3>
            <p className="text-xs text-[var(--color-ink-muted)] tnum">
              คงเหลือ {Number(item.quantity)} {item.unit} — แก้ยอดที่นี่ไม่ได้ ใช้ &ldquo;ปรับยอดตามการนับจริง&rdquo;
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="รหัสสินค้า (SKU)" required>
            <input className="input tnum" value={form.sku} onChange={set('sku')} required />
          </Field>
          <Field label="ชื่อรายการ" required className="lg:col-span-2">
            <input className="input" value={form.name} onChange={set('name')} required autoFocus />
          </Field>

          <Field label="ประเภทรายการ" hint={ITEM_TYPES[form.itemType]?.hint}>
            <select className="select" value={form.itemType} onChange={set('itemType')}>
              {Object.entries(ITEM_TYPES).map(([key, t]) => (
                <option key={key} value={key}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="หน่วยนับ">
            <input className="input" value={form.unit} onChange={set('unit')} />
          </Field>
          <Field label="หมวด">
            <input className="input" placeholder="อุปกรณ์ถ่ายทำ" value={form.category} onChange={set('category')} />
          </Field>

          <Field label="จุดสั่งซื้อซ้ำ" hint="ต่ำกว่านี้ระบบจะขึ้นเตือน">
            <input
              type="number"
              min="0"
              step="0.01"
              className="input tnum text-end"
              value={form.reorderPoint}
              onChange={set('reorderPoint')}
            />
          </Field>
          <Field
            label="ต้นทุนต่อหน่วย"
            hint={
              costChanged
                ? `เปลี่ยนแล้วมูลค่าคลังจะกลายเป็น ${formatBaht(Number(form.unitCost || 0) * Number(item.quantity), { decimals: 0 })}`
                : 'ปกติระบบคิดถัวเฉลี่ยให้เองตอนรับของเข้า'
            }
          >
            <input
              type="number"
              min="0"
              step="0.01"
              className="input tnum text-end"
              value={form.unitCost}
              onChange={set('unitCost')}
            />
          </Field>
          <Field label="ที่เก็บ">
            <input className="input" placeholder="ชั้น 2 ห้องอุปกรณ์" value={form.location} onChange={set('location')} />
          </Field>

          <div className="sm:col-span-2 lg:col-span-3">
            <PhotoUpload
              purpose="inventory"
              label="รูปสินค้า"
              hint="เปลี่ยนรูปได้ตลอด — PNG, JPEG หรือ WebP ไม่เกิน 8 MB"
              value={form.imageKey}
              url={photoUrl(form.imageKey)}
              onChange={(next) => setForm((f) => ({ ...f, imageKey: next?.key ?? '' }))}
            />
          </div>
        </div>

        <div className="sticky bottom-0 flex flex-wrap justify-between gap-2 px-5 py-3 border-t border-[var(--color-line)] bg-[var(--color-surface)]">
          <button
            type="button"
            className={`btn btn-sm ${armed ? 'btn-danger' : 'btn-ghost'}`}
            onClick={remove}
            disabled={busy}
          >
            <Trash2 size={14} /> {armed ? 'กดอีกครั้งเพื่อลบ' : 'เอาออกจากคลัง'}
          </button>
          <span className="flex gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              ยกเลิก
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกการแก้ไข
            </button>
          </span>
        </div>
      </form>
    </div>
  );
}

function MovementForm({ item, onDone, onCancel }) {
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ movement: 'receive', quantity: '', unitCost: '', reference: '', note: '' });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const def = MOVEMENTS[form.movement];
  const preview = previewOf(item, form);

  async function submit(event) {
    event.preventDefault();
    const invalid = validateMovement(form, item);
    if (invalid) {
      toast.error(invalid);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/inventory/${item.id}/movements`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(`${def.label} ${form.quantity} ${item.unit} — คงเหลือ ${Number(data.item.quantity)}`);
      onDone();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-[var(--color-line)] p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">
            {item.sku} · {item.name}
          </p>
          <p className="text-xs text-[var(--color-ink-muted)] tnum">
            คงเหลือตอนนี้ {Number(item.quantity)} {item.unit}
            {item.unitCost ? ` · ต้นทุน ${formatBaht(item.unitCost)}/${item.unit}` : ''}
          </p>
        </div>
        <button
          type="button"
          className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
          onClick={onCancel}
          aria-label="ปิด"
        >
          <X size={16} />
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {Object.entries(MOVEMENTS).map(([key, m]) => (
          <button
            key={key}
            type="button"
            className={`btn btn-sm ${form.movement === key ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setForm((f) => ({ ...f, movement: key }))}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="hint">{def.hint}</p>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={form.movement === 'adjust' ? `ยอดที่นับได้จริง (${item.unit})` : `จำนวน (${item.unit})`}
          required
        >
          <input
            type="number"
            min="0"
            step="0.01"
            className="input tnum text-end"
            value={form.quantity}
            onChange={set('quantity')}
            required
          />
          {preview != null ? (
            <p className="hint tnum">
              คงเหลือหลังบันทึก {preview} {item.unit}
            </p>
          ) : null}
        </Field>

        {def.needsCost ? (
          <Field label="ราคาต่อหน่วยที่ซื้อมา" hint="ระบบจะคิดต้นทุนถัวเฉลี่ยให้อัตโนมัติ">
            <input
              type="number"
              min="0"
              step="0.01"
              className="input tnum text-end"
              value={form.unitCost}
              onChange={set('unitCost')}
            />
          </Field>
        ) : null}

        <Field label="เอกสารอ้างอิง">
          <input
            className="input"
            placeholder="เลขที่ใบสั่งซื้อ / ใบเบิก"
            value={form.reference}
            onChange={set('reference')}
          />
        </Field>

        <Field
          label={`หมายเหตุ${def.requiresNote ? ' *' : ''}`}
          className={def.needsCost ? 'sm:col-span-2' : ''}
        >
          <input
            className="input"
            placeholder={def.requiresNote ? 'ระบุสาเหตุ' : 'ใครเบิก ไปใช้กับงานอะไร'}
            value={form.note}
            onChange={set('note')}
          />
        </Field>
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          ยกเลิก
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก{def.label}
        </button>
      </div>
    </form>
  );
}

/** ยอดคงเหลือที่จะเป็นหลังบันทึก — ให้ผู้ใช้เห็นก่อนกด */
function previewOf(item, form) {
  const qty = Number(form.quantity);
  if (!Number.isFinite(qty) || form.quantity === '') return null;
  const now = Number(item.quantity ?? 0);
  if (form.movement === 'adjust') return qty;
  return Math.round((now + MOVEMENTS[form.movement].sign * qty) * 100) / 100;
}

function Field({ label, hint, required, className = '', children }) {
  return (
    <div className={`field ${className}`}>
      <label className="label">
        {label} {required ? <span className="text-[var(--color-danger)]">*</span> : null}
      </label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}
