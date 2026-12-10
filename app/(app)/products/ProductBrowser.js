'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import Link from 'next/link';
import { Barcode, LoaderCircle, Plus, Printer, ScanBarcode, Trash2 } from 'lucide-react';
import { formatBaht } from '@/lib/thai';
import { TAX_TYPES } from '@/lib/shop';
import useBarcodeScanner from '@/components/useBarcodeScanner';
import CameraScanButton from '@/components/CameraScanButton';
import { Dialog, Field, SearchBox, ServerPager, apiJson, useQueryUpdater } from '@/components/ShopKit';

/**
 * หน้าสินค้า — ช่องยิงบาร์โค้ด + ตารางค้นหา + กล่องรายละเอียด/แก้ไข
 *
 * ช่องยิงบาร์โค้ดแยกจากช่องค้นหา: เครื่องยิงแบบคีย์บอร์ดพิมพ์รหัสรวดเดียวแล้วกด Enter
 * ให้เอง ถ้าใช้ช่องเดียวกับช่องค้นด้วยชื่อ ตารางจะกระพริบตามทุกตัวอักษรที่ยิงเข้ามา
 * ช่องนี้จึงรอ Enter แล้วหาแบบตรงตัวเท่านั้น เจอแล้วเปิดสินค้าและล้างช่องรอยิงตัวถัดไป
 */
export default function ProductBrowser({ items, total, page, pageSize, q, groupId, groups, canManage, showCost }) {
  const { update, pending } = useQueryUpdater();
  const [openId, setOpenId] = useState(null);
  const [creating, setCreating] = useState(false);

  return (
    <div className="space-y-4">
      <ScanBar onFound={(item) => setOpenId(item.id)} onFallbackSearch={(text) => update({ q: text })} />

      <div className="card">
        <div className="card-header flex flex-wrap items-center justify-between gap-2">
          <h3 className="card-title flex items-center gap-3">
            รายการสินค้า
            <Link href="/products/labels" className="btn btn-ghost btn-sm border border-[var(--color-line)]">
              <Printer size={14} /> พิมพ์ฉลาก
            </Link>
            {canManage ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
                <Plus size={14} /> เพิ่มสินค้า
              </button>
            ) : null}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="select h-9 w-56"
              value={groupId}
              onChange={(e) => update({ group: e.target.value })}
              aria-label="กรองตามกลุ่มสินค้า"
            >
              <option value="">ทุกกลุ่ม / ผู้จำหน่าย</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <SearchBox value={q} onSearch={(text) => update({ q: text })} placeholder="ค้นชื่อ รหัส หรือบาร์โค้ด" className="w-64" />
          </div>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>รหัสสินค้า</th>
                <th>ชื่อสินค้า</th>
                <th className="hidden md:table-cell">กลุ่ม</th>
                <th>หน่วย</th>
                <th className="text-end">ราคาขาย</th>
                {showCost ? <th className="text-end hidden sm:table-cell">ต้นทุน</th> : null}
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={showCost ? 6 : 5} className="text-center text-[var(--color-ink-muted)] py-8">
                    {q || groupId ? 'ไม่พบสินค้าที่ตรงกับการค้นหา' : 'ยังไม่มีสินค้า'}
                  </td>
                </tr>
              ) : (
                items.map((it) => (
                  <tr key={it.id} className="cursor-pointer hover:bg-[var(--color-surface-muted)]" onClick={() => setOpenId(it.id)}>
                    <td className="tnum whitespace-nowrap">{it.sku}</td>
                    <td>
                      <div className="font-medium">{it.name}</div>
                      {it.barcodes?.some((b) => b.barcode !== it.sku) ? (
                        <div className="text-xs text-[var(--color-ink-muted)] tnum">
                          <Barcode size={11} className="inline me-1" />
                          {it.barcodes.map((b) => b.barcode).join(', ')}
                        </div>
                      ) : null}
                    </td>
                    <td className="hidden md:table-cell text-xs text-[var(--color-ink-muted)]">
                      {it.group?.parent?.name ? <div>{it.group.parent.name}</div> : null}
                      {it.group?.name ?? '—'}
                    </td>
                    <td>{it.unit}</td>
                    <td className="text-end tnum whitespace-nowrap">
                      {Number(it.salePrice) > 0 ? formatBaht(it.salePrice) : <span className="badge badge-warn">ไม่มีราคา</span>}
                    </td>
                    {showCost ? (
                      <td className="text-end tnum hidden sm:table-cell text-[var(--color-ink-muted)]">
                        {it.unitCost != null ? formatBaht(it.unitCost) : '—'}
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <ServerPager page={page} pageSize={pageSize} total={total} pending={pending} onChange={(p) => update({ page: p })} />
      </div>

      {creating ? (
        <NewProductDialog
          groups={groups}
          showCost={showCost}
          onClose={() => setCreating(false)}
          onCreated={(item) => {
            setCreating(false);
            setOpenId(item.id);
          }}
        />
      ) : null}

      {openId ? (
        <ProductDialog
          id={openId}
          groups={groups}
          canManage={canManage}
          showCost={showCost}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </div>
  );
}

function ScanBar({ onFound, onFallbackSearch }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function lookup(raw) {
    const text = String(raw ?? '').trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/products/lookup?code=${encodeURIComponent(text)}`);
      if (res.status === 404) {
        toast.error(`ไม่พบบาร์โค้ด/รหัส ${text} — ค้นด้วยข้อความแทน`);
        onFallbackSearch(text);
      } else {
        const data = await apiJson(res);
        onFound(data.item);
      }
      setCode('');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  // เครื่องที่ไม่ส่ง Enter ต่อท้าย และการยิงตอนที่ไม่ได้คลิกช่องนี้ไว้
  useBarcodeScanner({ onScan: lookup, inputRef });

  function scan(e) {
    e.preventDefault();
    lookup(code);
  }

  return (
    <form onSubmit={scan} className="card">
      <div className="card-body flex flex-wrap items-center gap-3">
        <span className="w-10 h-10 rounded-xl grid place-items-center bg-[var(--color-brand-soft)] text-[var(--color-brand)] shrink-0">
          {busy ? <LoaderCircle size={20} className="animate-spin" /> : <ScanBarcode size={20} />}
        </span>
        <input
          ref={inputRef}
          className="input h-11 flex-1 min-w-[14rem] text-lg tnum"
          placeholder="ยิงบาร์โค้ดได้เลย หรือพิมพ์รหัสสินค้าแล้วกด Enter"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="off"
          inputMode="text"
          aria-label="ช่องยิงบาร์โค้ด"
        />
        <CameraScanButton
          onDetect={(code) => {
            setCode(code);
            lookup(code);
          }}
          className="btn btn-secondary h-11 px-3"
          title="สแกนด้วยกล้อง"
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !code.trim()}>
          ค้นหา
        </button>
      </div>
    </form>
  );
}

function ProductDialog({ id, groups, canManage, showCost, onClose }) {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [newBarcode, setNewBarcode] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await apiJson(await fetch(`/api/products/${id}`));
      setData(d);
      const it = d.item;
      setForm({
        name: it.name ?? '',
        unit: it.unit ?? '',
        salePrice: it.salePrice ?? '',
        legalPrice: it.legalPrice ?? '',
        unitCost: it.unitCost ?? '',
        taxType: it.taxType ?? 'V',
        groupId: it.groupId ?? '',
        reorderPoint: it.reorderPoint ?? 0,
      });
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
      const body = { ...form };
      if (!showCost) delete body.unitCost;
      await apiJson(
        await fetch(`/api/products/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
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

  async function addBarcode(e) {
    e.preventDefault();
    if (!newBarcode.trim()) return;
    try {
      await apiJson(
        await fetch(`/api/products/${id}/barcodes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: newBarcode }),
        })
      );
      setNewBarcode('');
      toast.success('เพิ่มบาร์โค้ดแล้ว');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function removeBarcode(barcodeId) {
    try {
      await apiJson(await fetch(`/api/products/${id}/barcodes?id=${barcodeId}`, { method: 'DELETE' }));
      load();
    } catch (err) {
      toast.error(err.message);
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

  const it = data.item;
  const groupPath = it.group ? [it.group.parent?.name, it.group.name].filter(Boolean).join(' › ') : '—';

  return (
    <Dialog
      wide
      title={it.name}
      subtitle={
        <span className="tnum">
          {it.sku} · {groupPath} · {TAX_TYPES[it.taxType] ?? it.taxType}
          {it.tracksStock ? '' : ' · ไม่ตัดสต็อก'}
        </span>
      }
      onClose={onClose}
      footer={
        canManage ? (
          <>
            <Link href={`/products/labels?add=${it.id}`} className="btn btn-ghost btn-sm me-auto">
              <Printer size={14} /> พิมพ์ฉลาก
            </Link>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              ปิด
            </button>
            <button type="submit" form="product-form" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก
            </button>
          </>
        ) : (
          <Link href={`/products/labels?add=${it.id}`} className="btn btn-ghost btn-sm">
            <Printer size={14} /> พิมพ์ฉลาก
          </Link>
        )
      }
    >
      <div className="space-y-5">
        <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
          <Info label="ราคาขาย" value={Number(it.salePrice) > 0 ? formatBaht(it.salePrice) : 'ไม่มีราคา'} />
          {showCost ? <Info label="ต้นทุนเฉลี่ย" value={it.unitCost != null ? formatBaht(it.unitCost) : '—'} /> : null}
          <Info label="หน่วย" value={it.unit} />
          <Info label="คงเหลือ (ระบบนี้)" value={`${Number(it.quantity).toLocaleString('th-TH')} ${it.unit}`} hint="ตัดตามการขาย/รับของ" />
        </div>

        <section>
          <h4 className="text-sm font-semibold mb-2">บาร์โค้ด</h4>
          <div className="flex flex-wrap gap-2">
            {it.barcodes.map((b) => (
              <span key={b.id} className="badge badge-neutral tnum gap-1.5">
                <Barcode size={12} /> {b.barcode}
                {canManage ? (
                  <button type="button" onClick={() => removeBarcode(b.id)} aria-label={`เอาบาร์โค้ด ${b.barcode} ออก`}>
                    <Trash2 size={11} />
                  </button>
                ) : null}
              </span>
            ))}
            {it.barcodes.length === 0 ? <span className="text-xs text-[var(--color-ink-muted)]">ยังไม่มีบาร์โค้ด</span> : null}
          </div>
          {canManage ? (
            <form onSubmit={addBarcode} className="mt-2 flex gap-2 max-w-md">
              <input
                className="input h-9 tnum flex-1"
                placeholder="ยิงบาร์โค้ดใหม่ที่นี่"
                value={newBarcode}
                onChange={(e) => setNewBarcode(e.target.value)}
              />
              <button type="submit" className="btn btn-secondary btn-sm" disabled={!newBarcode.trim()}>
                <Plus size={14} /> เพิ่ม
              </button>
            </form>
          ) : null}
        </section>

        {canManage ? (
          <form id="product-form" onSubmit={save} className="space-y-3">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="ชื่อสินค้า" className="sm:col-span-2">
                <input className="input" value={form.name} onChange={set('name')} required />
              </Field>
              <Field label="หน่วยนับ">
                <input className="input" value={form.unit} onChange={set('unit')} />
              </Field>
              <Field label="ราคาขาย (รวม VAT)">
                <input type="number" min="0" step="0.01" className="input tnum text-end" value={form.salePrice} onChange={set('salePrice')} />
              </Field>
              {showCost ? (
                <Field label="ต้นทุนเฉลี่ย">
                  <input type="number" min="0" step="0.01" className="input tnum text-end" value={form.unitCost} onChange={set('unitCost')} />
                </Field>
              ) : null}
              <Field label="ภาษี">
                <select className="select" value={form.taxType} onChange={set('taxType')}>
                  {Object.entries(TAX_TYPES).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="กลุ่มสินค้า" className="sm:col-span-2">
                <select className="select" value={form.groupId} onChange={set('groupId')}>
                  <option value="">— ไม่ระบุ —</option>
                  {groups.map((g) => (
                    <optgroup key={g.id} label={g.name}>
                      <option value={g.id}>{g.name} (ทั้งกลุ่ม)</option>
                      {g.children.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </Field>
              <Field label="จุดสั่งซื้อซ้ำ" hint="ต่ำกว่านี้ถือว่าใกล้หมด">
                <input type="number" min="0" step="0.01" className="input tnum text-end" value={form.reorderPoint} onChange={set('reorderPoint')} />
              </Field>
            </div>
          </form>
        ) : null}

        <section>
          <h4 className="text-sm font-semibold mb-2">ราคาล่าสุดที่ขายให้ลูกค้า</h4>
          {data.lastPrices.length === 0 ? (
            <p className="text-xs text-[var(--color-ink-muted)]">ยังไม่มีประวัติ</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>ลูกค้า</th>
                    <th>วันที่</th>
                    <th className="text-end">ราคา</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lastPrices.map((lp) => (
                    <tr key={lp.id}>
                      <td>
                        <span className="tnum text-xs text-[var(--color-ink-muted)] me-2">{lp.partner.code}</span>
                        {lp.partner.name}
                      </td>
                      <td className="tnum text-xs">
                        {lp.lastDate ? new Date(lp.lastDate).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' }) : '—'}
                      </td>
                      <td className="text-end tnum">{formatBaht(lp.lastPrice)}</td>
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

function Info({ label, value, hint }) {
  return (
    <div className="rounded-lg border border-[var(--color-line)] px-3 py-2">
      <div className="text-xs text-[var(--color-ink-muted)]">{label}</div>
      <div className="font-semibold tnum">{value}</div>
      {hint ? <div className="text-[10px] text-[var(--color-ink-muted)]">{hint}</div> : null}
    </div>
  );
}

function NewProductDialog({ groups, showCost, onClose, onCreated }) {
  const router = useRouter();
  const [form, setForm] = useState({ groupId: '', prefix: '', name: '', unit: 'ชิ้น', salePrice: '', unitCost: '', barcode: '', taxType: 'V' });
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
      router.refresh();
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
