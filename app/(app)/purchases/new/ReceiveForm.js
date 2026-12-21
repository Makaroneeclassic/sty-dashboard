'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Link2, LoaderCircle, PackagePlus, Plus, ScanBarcode, Search, Trash2, X } from 'lucide-react';
import { ProductOption, PartnerOption } from '@/components/LookupInput';
import useBarcodeScanner from '@/components/useBarcodeScanner';
import CameraScanButton from '@/components/CameraScanButton';
import PurchaseBillFiles, { uploadBillFiles } from '@/components/PurchaseBillFiles';
import NewProductDialog from '@/components/NewProductDialog';
import { Field, apiJson } from '@/components/ShopKit';
import { summarisePurchase, PURCHASE_PAY_METHODS } from '@/lib/goods-receipt';
import { useEffect } from 'react';

const money = (n) => Number(n ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
let seq = 0;

export default function ReceiveForm({ vatRegistered, vatRate, prefill = null, canCreateProduct = false, showCost = false, groups = [] }) {
  const router = useRouter();
  const [supplier, setSupplier] = useState(null);
  /** รูปบิลที่เลือกไว้ก่อนบันทึก — อัปโหลดหลังได้เลขที่ใบ */
  const [billFiles, setBillFiles] = useState([]);
  const [head, setHead] = useState({ supplierInvoiceNo: '', supplierInvoiceDate: todayIso(), issueDate: todayIso(), paymentTerm: 'credit', vatMode: vatRegistered ? 'exclusive' : 'none', discountAmount: '', note: prefill?.note ?? '', method: 'transfer', reference: '', dueDate: '', payToAccount: '' });
  // แก้วันครบกำหนดเองแล้ว — เปลี่ยนผู้จำหน่าย/วันที่รับของทีหลังก็ไม่คิดทับให้
  const [dueTouched, setDueTouched] = useState(false);
  // เปิดจากใบขอซื้อ — รายการตั้งต้นจากใบนั้น (หน้า /purchases/new?fromPr=)
  const [lines, setLines] = useState(() => (prefill?.lines ?? []).map((l) => ({ ...l, key: `p${(seq += 1)}`, discountAmount: 0 })));
  const [busy, setBusy] = useState(false);
  // สินค้าใหม่จากใบขอซื้อที่กำลังจัดการ: { key, mode: 'create' | 'link' }
  const [resolving, setResolving] = useState(null);
  const unresolved = lines.filter((l) => !l.itemId);
  const scanRef = useRef(null);
  const setH = (k) => (e) => setHead((h) => ({ ...h, [k]: e.target.value }));

  /** วันครบกำหนด = วันที่รับของ + เครดิตของผู้จำหน่าย (ค่าเริ่มต้น แก้ตามบิลจริงได้) */
  useEffect(() => {
    if (dueTouched || !head.issueDate) return;
    const days = supplier?.creditDays ?? 30;
    const due = new Date(`${head.issueDate}T00:00:00Z`);
    due.setUTCDate(due.getUTCDate() + days);
    setHead((h) => ({ ...h, dueDate: due.toISOString().slice(0, 10) }));
  }, [supplier, head.issueDate, dueTouched]);

  /** บัญชีที่เคยโอนจ่ายผู้จำหน่ายรายนี้ — เติมให้เมื่อช่องยังว่าง */
  useEffect(() => {
    if (!supplier?.id) return;
    let alive = true;
    fetch(`/api/purchases/pay-to?supplierId=${supplier.id}`)
      .then((r) => r.json())
      .then((d) => {
        if (alive && d?.payToAccount) setHead((h) => (h.payToAccount ? h : { ...h, payToAccount: d.payToAccount }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [supplier]);

  const addItem = useCallback((it) => {
    setLines((ls) => {
      const same = ls.find((l) => l.itemId === it.id);
      if (same) return ls.map((l) => (l === same ? { ...l, quantity: l.quantity + 1 } : l));
      // ราคาตั้งต้น = ต้นทุนเฉลี่ยล่าสุด (ไม่รวม VAT) — แก้ตามบิลจริง
      return [...ls, { key: `p${(seq += 1)}`, itemId: it.id, sku: it.sku, name: it.name, unit: it.unit, quantity: 1, unitPrice: it.unitCost != null ? Number(it.unitCost) : 0, discountAmount: 0 }];
    });
  }, []);

  const lookup = useCallback(
    async (code) => {
      try {
        const res = await fetch(`/api/products/lookup?code=${encodeURIComponent(String(code).trim())}`);
        if (res.status === 404) return toast.error(`ไม่พบสินค้ารหัส ${code}`);
        addItem((await apiJson(res)).item);
        if (scanRef.current) scanRef.current.value = '';
      } catch (err) {
        toast.error(err.message);
      }
    },
    [addItem]
  );
  useBarcodeScanner({ onScan: lookup, inputRef: scanRef });

  const setLine = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  /** สินค้าใหม่ได้รหัสแล้ว (สร้างใหม่หรือผูกกับที่มี) — คงจำนวน/ราคาที่กรอกไว้ */
  const resolveLine = (key, item) => {
    setLine(key, { itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, isNew: false, resolvedFromNew: true });
    setResolving(null);
  };
  const sum = useMemo(
    () =>
      summarisePurchase(
        { items: lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, discountAmount: l.discountAmount })), discountAmount: Number(head.discountAmount) || 0, vatMode: head.vatMode, vatRate: head.vatMode === 'none' ? 0 : vatRate },
        { vatRecoverable: vatRegistered }
      ),
    [lines, head.discountAmount, head.vatMode, vatRate, vatRegistered]
  );

  async function submit() {
    if (!supplier) return toast.error('เลือกผู้จำหน่ายก่อน');
    if (!lines.length) return toast.error('ยังไม่มีสินค้า');
    if (unresolved.length) return toast.error(`ยังมีสินค้าใหม่ ${unresolved.length} รายการที่ยังไม่ได้เพิ่มรหัสสินค้า`);
    setBusy(true);
    try {
      const { doc } = await apiJson(
        await fetch('/api/purchases', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            supplierId: supplier.id,
            ...head,
            payment: head.paymentTerm === 'cash' ? { method: head.method, reference: head.reference } : undefined,
            lines: lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, unitPrice: l.unitPrice, discountAmount: l.discountAmount, prItemId: l.prItemId })),
            fromPrId: prefill?.prId,
          }),
        })
      );
      toast.success(`บันทึก ${doc.docNumber} แล้ว — สต็อกเข้าคลัง`);
      // ใบรับบันทึกแล้ว — แนบบิลไม่สำเร็จไม่ควรทำให้ทั้งใบดูเหมือนล้มเหลว แนบซ้ำได้ที่หน้ารายละเอียด
      if (billFiles.length) {
        try {
          await uploadBillFiles(doc.id, billFiles.map((b) => b.file));
        } catch (err) {
          toast.error(`แนบรูปบิลไม่สำเร็จ (${err.message}) — แนบใหม่ได้ที่หน้ารายละเอียด`);
        }
      }
      router.push(`/purchases/${doc.id}`);
    } catch (err) {
      toast.error(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_22rem]">
      <div className="space-y-4 min-w-0">
        <div className="card">
          <div className="card-body grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2 lg:col-span-3">
              <SupplierPicker value={supplier} onChange={setSupplier} />
            </div>
            <Field label="เลขที่บิล/ใบกำกับภาษีผู้จำหน่าย">
              <input className="input tnum" value={head.supplierInvoiceNo} onChange={setH('supplierInvoiceNo')} placeholder="เว้นว่างถ้าไม่มี" />
            </Field>
            <Field label="วันที่ในบิล">
              <input type="date" className="input" value={head.supplierInvoiceDate} onChange={setH('supplierInvoiceDate')} />
            </Field>
            <Field label="วันที่รับของ">
              <input type="date" className="input" value={head.issueDate} onChange={setH('issueDate')} />
            </Field>
          </div>
        </div>

        <div className="card">
          <div className="card-body space-y-2">
            <div className="flex items-center gap-2">
              <ScanBarcode size={20} className="text-[var(--color-brand)] shrink-0" />
              <input
                ref={scanRef}
                className="input h-11 flex-1 text-lg tnum"
                placeholder="ยิงบาร์โค้ดสินค้าที่รับ (ยิงซ้ำ = +1)"
                autoComplete="off"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                    e.preventDefault();
                    lookup(e.currentTarget.value);
                  }
                }}
              />
              <CameraScanButton onDetect={lookup} continuous className="btn btn-secondary h-11 px-3" title="สแกนด้วยกล้อง" />
            </div>
            <ItemSearch onPick={addItem} />
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>สินค้า</th>
                  <th className="text-end w-24">จำนวน</th>
                  <th className="text-end w-32">ราคา/หน่วย</th>
                  <th className="text-end w-24 hidden md:table-cell">ส่วนลด</th>
                  <th className="text-end w-28">รวม</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {lines.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center text-[var(--color-ink-muted)] py-8">
                      ยิงบาร์โค้ดหรือค้นสินค้าตามบิลผู้จำหน่าย
                    </td>
                  </tr>
                ) : (
                  lines.map((l, i) => (
                    <tr key={l.key}>
                      <td>
                        <div className="font-medium">{l.name}</div>
                        {l.itemId ? (
                          <div className="text-xs tnum text-[var(--color-ink-muted)]">
                            {l.resolvedFromNew ? <span className="badge badge-ok me-1.5">เพิ่มรหัสแล้ว</span> : null}
                            {l.sku} · ต้นทุนเข้าคลัง {money(sum.lines[i]?.unitCost)}/{l.unit}
                          </div>
                        ) : (
                          <div className="mt-1 space-y-1.5">
                            <div className="text-xs text-[var(--color-ink-muted)]">
                              <span className="badge badge-info me-1.5">สินค้าใหม่จากใบขอซื้อ</span>
                              {l.spec ? <span className="whitespace-pre-line">{l.spec}</span> : 'ยังไม่มีรหัสสินค้าในระบบ'}
                            </div>
                            {resolving?.key === l.key && resolving.mode === 'link' ? (
                              <div className="flex items-start gap-1">
                                <div className="flex-1 min-w-0">
                                  <ItemSearch onPick={(it) => resolveLine(l.key, it)} autoFocus placeholder="ค้นสินค้าที่มีอยู่ในระบบ" />
                                </div>
                                <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setResolving(null)} aria-label="ปิดการค้นหา"><X size={14} /></button>
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {canCreateProduct ? (
                                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setResolving({ key: l.key, mode: 'create' })}>
                                    <Plus size={14} /> สร้างสินค้าใหม่
                                  </button>
                                ) : null}
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setResolving({ key: l.key, mode: 'link' })}>
                                  <Link2 size={14} /> ผูกกับสินค้าที่มีอยู่
                                </button>
                              </div>
                            )}
                            {!canCreateProduct ? (
                              <p className="text-xs text-[var(--color-ink-muted)]">คุณไม่มีสิทธิ์เพิ่มสินค้า — ให้ผู้ที่มีสิทธิ์เพิ่มที่หน้าสินค้าก่อน แล้วกด &quot;ผูกกับสินค้าที่มีอยู่&quot;</p>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td>
                        <input type="number" min="0" step="any" className="input h-8 text-end tnum" value={l.quantity} onChange={(e) => setLine(l.key, { quantity: Math.max(0, Number(e.target.value) || 0) })} />
                      </td>
                      <td>
                        <input type="number" min="0" step="0.01" className="input h-8 text-end tnum" value={l.unitPrice} onChange={(e) => setLine(l.key, { unitPrice: Math.max(0, Number(e.target.value) || 0) })} />
                      </td>
                      <td className="hidden md:table-cell">
                        <input type="number" min="0" step="0.01" className="input h-8 text-end tnum" value={l.discountAmount || ''} onChange={(e) => setLine(l.key, { discountAmount: Math.max(0, Number(e.target.value) || 0) })} />
                      </td>
                      <td className="text-end tnum">{money(l.quantity * l.unitPrice - l.discountAmount)}</td>
                      <td>
                        <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="เอาออก">
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {resolving?.mode === 'create' ? (
        <NewProductDialog
          groups={groups}
          showCost={showCost}
          refreshOnCreate={false}
          initial={(() => {
            const l = lines.find((x) => x.key === resolving.key);
            return l ? { name: l.name, unit: l.unit } : null;
          })()}
          onClose={() => setResolving(null)}
          onCreated={(item) => resolveLine(resolving.key, item)}
        />
      ) : null}

      <div className="space-y-4">
        <div className="card">
          <div className="card-body space-y-3">
            <Field label="ราคาในบิลผู้จำหน่าย">
              <select className="select" value={head.vatMode} onChange={setH('vatMode')}>
                <option value="exclusive">ยังไม่รวม VAT (บวก VAT ท้ายบิล)</option>
                <option value="inclusive">รวม VAT แล้ว</option>
                <option value="none">ไม่มี VAT (ผู้จำหน่ายไม่จด VAT)</option>
              </select>
            </Field>
            <Field label="ส่วนลดท้ายบิล">
              <input type="number" min="0" step="0.01" className="input text-end tnum" value={head.discountAmount} onChange={setH('discountAmount')} />
            </Field>
            <dl className="space-y-1 text-sm tnum">
              <div className="flex justify-between"><dt>รวม</dt><dd>{money(sum.subtotal)}</dd></div>
              {sum.discountAmount ? <div className="flex justify-between"><dt>ส่วนลด</dt><dd>-{money(sum.discountAmount)}</dd></div> : null}
              {sum.vatAmount ? <div className="flex justify-between text-xs text-[var(--color-ink-muted)]"><dt>ฐานภาษี / VAT {vatRate}%</dt><dd>{money(sum.vatBase)} / {money(sum.vatAmount)}</dd></div> : null}
            </dl>
            <div className="flex items-baseline justify-between border-t border-[var(--color-line)] pt-2">
              <span className="font-semibold">ยอดตามบิล</span>
              <span className="text-2xl font-bold tnum">{money(sum.grandTotal)}</span>
            </div>
            <div className="flex gap-1">
              {[['credit', 'ซื้อเชื่อ (ค้างจ่าย)'], ['cash', 'จ่ายแล้ว']].map(([k, label]) => (
                <button key={k} type="button" className={`btn btn-sm flex-1 ${head.paymentTerm === k ? 'btn-primary' : 'btn-ghost border border-[var(--color-line)]'}`} onClick={() => setHead((h) => ({ ...h, paymentTerm: k }))}>
                  {label}
                </button>
              ))}
            </div>
            {head.paymentTerm === 'cash' ? (
              <div className="grid grid-cols-2 gap-2">
                <select className="select h-9" value={head.method} onChange={setH('method')}>
                  {Object.entries(PURCHASE_PAY_METHODS).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
                <input className="input h-9" placeholder="อ้างอิง/เลขเช็ค" value={head.reference} onChange={setH('reference')} />
              </div>
            ) : (
              <label className="block text-xs">
                <span className="text-[var(--color-ink-muted)]">วันที่ครบกำหนดชำระ</span>
                <input
                  type="date"
                  className="input h-9 mt-1"
                  min={head.issueDate}
                  value={head.dueDate}
                  onChange={(e) => {
                    setDueTouched(true);
                    setH('dueDate')(e);
                  }}
                />
                <span className="block mt-1 text-[var(--color-ink-muted)]">
                  {dueTouched ? 'ตามที่กรอก' : `ตามเครดิตผู้จำหน่าย ${supplier?.creditDays ?? 30} วัน — แก้ให้ตรงบิลได้`} · เตือนก่อนครบกำหนด 7 / 5 / 3 วัน และวันครบกำหนด
                </span>
              </label>
            )}
            <label className="block text-xs">
              <span className="text-[var(--color-ink-muted)]">{head.paymentTerm === 'cash' ? 'โอนจ่ายเข้าบัญชี' : 'บัญชีที่ต้องโอนจ่าย'}</span>
              <input
                className="input h-9 mt-1"
                placeholder="ธนาคาร · เลขบัญชี · ชื่อบัญชี เช่น กสิกรไทย 123-4-56789-0 บจก.สยามปั๊ม"
                value={head.payToAccount}
                onChange={setH('payToAccount')}
                maxLength={200}
              />
            </label>
            <textarea className="input min-h-14 text-sm" placeholder="หมายเหตุ" value={head.note} onChange={setH('note')} />
            <PurchaseBillFiles compact pending={billFiles} onPendingChange={setBillFiles} />
            {unresolved.length ? (
              <p className="text-xs text-[var(--color-warn)]">
                ยังมีสินค้าใหม่ {unresolved.length} รายการที่ต้องเพิ่มรหัสสินค้าก่อนบันทึก (หรือกดถังขยะถ้าไม่ได้รับ)
              </p>
            ) : null}
            <button type="button" className="btn btn-primary w-full h-11" onClick={submit} disabled={busy || !supplier || !lines.length || unresolved.length > 0}>
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : <PackagePlus size={16} />} บันทึกรับสินค้า
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function SupplierPicker({ value, onChange }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 1) return setList([]);
    const t = setTimeout(() => {
      fetch(`/api/lookup/partners?type=supplier&q=${encodeURIComponent(text)}`).then(apiJson).then((d) => setList(d.partners)).catch(() => setList([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--color-line)] px-3 py-2">
        <div>
          <div className="font-medium">{value.name}</div>
          <div className="text-xs tnum text-[var(--color-ink-muted)]">{value.code}{value.taxId ? ` · ${value.taxId}` : ''}</div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => onChange(null)} aria-label="เปลี่ยนผู้จำหน่าย"><X size={14} /></button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Search size={14} className="absolute start-2.5 top-[1.15rem] -translate-y-1/2 text-[var(--color-ink-muted)]" />
      <input className="input h-9 ps-8 w-full" autoFocus placeholder="ผู้จำหน่าย — พิมพ์ชื่อหรือรหัส SP-" value={q} onChange={(e) => setQ(e.target.value)} />
      {list.length ? (
        <ul className="absolute z-20 mt-1 w-full max-h-72 overflow-y-auto rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] shadow-lg divide-y divide-[var(--color-line)]">
          {list.map((p) => (
            <li key={p.id}>
              <button type="button" className="w-full text-start px-3 py-2 hover:bg-[var(--color-surface-muted)] text-sm" onClick={() => { onChange(p); setQ(''); }}>
                {PartnerOption(p)}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ItemSearch({ onPick, autoFocus = false, placeholder = 'หรือค้นด้วยชื่อสินค้า' }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 1) return setItems([]);
    const t = setTimeout(() => {
      fetch(`/api/lookup/products?q=${encodeURIComponent(text)}`).then(apiJson).then((d) => setItems(d.items)).catch(() => setItems([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="relative">
      <Search size={14} className="absolute start-2.5 top-[1.15rem] -translate-y-1/2 text-[var(--color-ink-muted)]" />
      <input className="input h-9 ps-8 w-full" autoFocus={autoFocus} placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} />
      {items.length ? (
        <ul className="absolute z-20 mt-1 w-full max-h-80 overflow-y-auto rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] shadow-lg divide-y divide-[var(--color-line)]">
          {items.map((it) => (
            <li key={it.id}>
              <button type="button" className="w-full text-start px-3 py-2 hover:bg-[var(--color-surface-muted)] text-sm" onClick={() => { onPick(it); setQ(''); }}>
                {ProductOption(it)}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
