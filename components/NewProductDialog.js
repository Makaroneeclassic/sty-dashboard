'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, Plus } from 'lucide-react';
import { TAX_TYPES } from '@/lib/shop';
import { Dialog, Field, apiJson } from '@/components/ShopKit';

/**
 * กล่องเพิ่มสินค้าใหม่ — ใช้ทั้งหน้าสินค้าและหน้ารับสินค้า (สินค้าใหม่จากใบขอซื้อ)
 *
 * initial = ค่าตั้งต้น { name, unit } เช่นชื่อที่ผู้ขอพิมพ์ไว้ในใบขอซื้อ
 * refreshOnCreate = false เมื่อหน้าที่เปิดกล่องเก็บข้อมูลที่ยังไม่บันทึกไว้ (ฟอร์มรับสินค้า)
 */
export default function NewProductDialog({ groups, showCost, onClose, onCreated, initial = null, refreshOnCreate = true }) {
  const router = useRouter();
  const [form, setForm] = useState({ groupId: '', prefix: '', name: initial?.name ?? '', unit: initial?.unit || 'ชิ้น', salePrice: '', unitCost: '', barcode: '', taxType: 'V' });
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // ตัวย่อตั้งต้นมาจากกลุ่มแม่ (ผู้จำหน่าย) ของกลุ่มที่เลือก — แก้ทับได้
  const prefixOfGroup = useMemo(() => {
    const m = new Map();
    for (const g of groups) {
      m.set(g.id, g.codePrefix ?? '');
      for (const c of g.children) m.set(c.id, g.codePrefix ?? '');
    }
    return m;
  }, [groups]);

  useEffect(() => {
    const p = form.prefix.trim().toUpperCase();
    if (!/^[A-Z]{2,4}$/.test(p)) {
      setPreview('');
      return undefined;
    }
    const t = setTimeout(() => {
      fetch(`/api/products/next-code?prefix=${p}`)
        .then(apiJson)
        .then((d) => setPreview(d.sku))
        .catch(() => setPreview(''));
    }, 250);
    return () => clearTimeout(t);
  }, [form.prefix]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { ...form, prefix: form.prefix.trim().toUpperCase() };
      if (!showCost) delete body.unitCost;
      const { item } = await apiJson(await fetch('/api/products', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
      toast.success(`เพิ่ม ${item.sku} แล้ว`);
      if (refreshOnCreate) router.refresh();
      onCreated(item);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="เพิ่มสินค้าใหม่"
      subtitle="ระบบออกรหัสต่อจากเลขล่าสุดของตัวย่อผู้จำหน่าย และใช้รหัสเป็นบาร์โค้ดให้ (พิมพ์ฉลากได้ทันที)"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>ยกเลิก</button>
          <button type="submit" form="new-product" className="btn btn-primary btn-sm" disabled={busy}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Plus size={14} />} บันทึก
          </button>
        </>
      }
    >
      <form id="new-product" onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <Field label="กลุ่ม / ผู้จำหน่าย" className="sm:col-span-2">
          <select
            className="select"
            value={form.groupId}
            onChange={(e) => {
              const id = e.target.value;
              setForm((f) => ({ ...f, groupId: id, prefix: prefixOfGroup.get(id) || f.prefix }));
            }}
          >
            <option value="">— เลือกกลุ่ม —</option>
            {groups.map((g) => (
              <optgroup key={g.id} label={g.name}>
                <option value={g.id}>{g.name} (ทั้งกลุ่ม)</option>
                {g.children.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </Field>
        <Field label="ตัวย่อในรหัส" hint={preview ? `รหัสที่จะได้: ${preview}` : 'ตัวอักษรอังกฤษ 2–4 ตัว เช่น PRT'}>
          <input className="input tnum uppercase" maxLength={4} value={form.prefix} onChange={set('prefix')} required />
        </Field>
        <Field label="หน่วยนับ">
          <input className="input" value={form.unit} onChange={set('unit')} />
        </Field>
        <Field label="ชื่อสินค้า" className="sm:col-span-2">
          <input className="input" value={form.name} onChange={set('name')} required autoFocus />
        </Field>
        <Field label="ราคาขาย (รวม VAT)">
          <input type="number" min="0" step="0.01" className="input tnum text-end" value={form.salePrice} onChange={set('salePrice')} />
        </Field>
        {showCost ? (
          <Field label="ต้นทุน (ไม่รวม VAT)" hint="ปกติระบบคิดให้ตอนรับสินค้า">
            <input type="number" min="0" step="0.01" className="input tnum text-end" value={form.unitCost} onChange={set('unitCost')} />
          </Field>
        ) : null}
        <Field label="บาร์โค้ดของผู้ผลิต" hint="ว่าง = ใช้รหัสสินค้าเป็นบาร์โค้ด">
          <input className="input tnum" value={form.barcode} onChange={set('barcode')} placeholder="ยิงบาร์โค้ดบนกล่องได้" />
        </Field>
        <Field label="ภาษี">
          <select className="select" value={form.taxType} onChange={set('taxType')}>
            {Object.entries(TAX_TYPES).map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
        </Field>
      </form>
    </Dialog>
  );
}
