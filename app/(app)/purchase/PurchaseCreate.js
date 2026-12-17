'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import CostCenterSelect from '@/components/CostCenterSelect';
import toast from 'react-hot-toast';
import { Plus, Trash2, LoaderCircle, ShoppingCart, Package, X, TriangleAlert } from 'lucide-react';
import { formatBaht, toISODate } from '@/lib/thai';
import { summarisePurchase, PRIORITY_LABEL, PURCHASE_VAT_MODES, PURCHASE_CATEGORIES } from '@/lib/purchase';
import LookupInput, { ProductOption, PartnerOption } from '@/components/LookupInput';

const EMPTY_ITEM = { name: '', spec: '', quantity: 1, unitLabel: 'ชิ้น', unitPrice: '', note: '', inventoryItemId: null, sku: null, onHand: null };

const EMPTY_FORM = {
  title: '',
  category: '',
  justification: '',
  priority: 'normal',
  neededBy: '',
  paymentDueDate: '',
  suggestedSupplier: '',
  note: '',
  businessLine: '',
  // ไม่เลือกไว้ตั้งแต่แรกโดยตั้งใจ — ค่าเริ่มต้นที่เดาให้คือค่าที่คนกดผ่านโดยไม่ได้อ่าน
  vatMode: null,
};

/**
 * ฟอร์มสร้างใบขอซื้อ
 *
 * ยอดรวมคำนวณด้วย summarisePurchase() ตัวเดียวกับที่ API ใช้ ตัวเลขที่ผู้ขอเห็น
 * ตอนกรอกจึงตรงกับที่ผู้อนุมัติเห็น — ต่างกันแม้บาทเดียวก็ทำให้เกิดคำถาม
 */
export default function PurchaseCreate({ companies = [], defaultCompanyId, costLines, canApprove = false }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    ...EMPTY_FORM,
    // ขอซื้อในนามบริษัทไหนในเครือ — ใบเข้าคิวผู้อนุมัติและใช้เลขที่/VAT ของบริษัทนั้น
    companyId: defaultCompanyId ?? companies[0]?.id ?? '',
  });
  const [items, setItems] = useState([{ ...EMPTY_ITEM }]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const company = companies.find((c) => c.id === form.companyId);
  const vatRate = company?.vatRegistered ? Number(company.vatRate ?? 7) : 0;

  const totals = useMemo(
    () =>
      summarisePurchase({
        items: items.filter((i) => i.name.trim()),
        vatRate,
        vatMode: form.vatMode,
      }),
    [items, vatRate, form.vatMode]
  );

  const stockCategory = Boolean(PURCHASE_CATEGORIES[form.category]?.stock);

  function updateItem(index, key, value) {
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, [key]: value } : it)));
  }

  /** พิมพ์ชื่อใหม่ทับ = ไม่ใช่สินค้าตัวที่ผูกไว้แล้ว — เลิกผูกให้เอง กันชื่อกับสต็อกไม่ตรงกัน */
  function typeItemName(index, text) {
    setItems((prev) =>
      prev.map((it, i) => (i === index ? { ...it, name: text, inventoryItemId: null, sku: null, onHand: null } : it))
    );
  }

  function pickProduct(index, p) {
    setItems((prev) =>
      prev.map((it, i) =>
        i === index
          ? {
              ...it,
              name: p.name,
              inventoryItemId: p.id,
              sku: p.sku,
              onHand: p.onHand,
              unitLabel: p.unit || it.unitLabel,
              // ราคาประเมิน = ต้นทุนล่าสุด (ถ้าผู้ขอมีสิทธิ์เห็น) — แก้ได้ตามใบเสนอราคาจริง
              unitPrice: it.unitPrice === '' && p.unitCost != null ? String(p.unitCost) : it.unitPrice,
            }
          : it
      )
    );
  }

  async function submit(event, asDraft = false, approveNow = false) {
    event.preventDefault();
    const filled = items.filter((i) => i.name.trim());
    if (filled.length === 0) {
      toast.error('กรุณาเพิ่มรายการที่ต้องการซื้ออย่างน้อย 1 รายการ');
      return;
    }
    if (!form.category) {
      toast.error('กรุณาเลือกหมวดของที่ขอซื้อ');
      return;
    }
    if (stockCategory) {
      const loose = filled.find((i) => !i.inventoryItemId);
      if (loose) {
        toast.error(`"${loose.name}" ยังไม่ได้เลือกสินค้าจากคลัง — หมวดนี้ต้องเลือกจากรายการทุกรายการ`);
        return;
      }
    }
    if (!form.businessLine) {
      toast.error('กรุณาเลือกว่าค่าใช้จ่ายนี้เป็นของธุรกิจไหน');
      return;
    }
    if (form.justification.trim().length < 15) {
      toast.error('กรุณาอธิบายเหตุผลความจำเป็นอย่างน้อย 15 ตัวอักษร');
      return;
    }
    // บังคับเฉพาะตอนส่งขออนุมัติ — ฉบับร่างยังกรอกไม่ครบเป็นเรื่องปกติ
    if (!asDraft && !form.vatMode) {
      toast.error('กรุณาเลือกว่าราคาที่กรอกคิด VAT อย่างไร ก่อนส่งขออนุมัติ');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/purchase', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...form, items: filled, submit: !asDraft, approveNow: !asDraft && approveNow }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(asDraft ? 'บันทึกร่างแล้ว' : data.approved ? 'บันทึกและอนุมัติแล้ว' : 'ส่งใบขอซื้อแล้ว รออนุมัติ');
      setForm({ ...EMPTY_FORM, companyId: form.companyId });
      setItems([{ ...EMPTY_ITEM }]);
      setOpen(false);
      router.push(`/purchase/${data.request.id}`);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
        <Plus size={15} /> สร้างใบขอซื้อ
      </button>
    );
  }

  return (
    <form onSubmit={(e) => submit(e, false)} className="card">
      <div className="card-header">
        <h3 className="card-title flex items-center gap-2">
          <ShoppingCart size={16} /> ใบขอซื้อใหม่
        </h3>
      </div>

      <div className="card-body space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {companies.length > 1 ? (
            <div className="field sm:col-span-2">
              <label className="label" htmlFor="pr-company">
                ขอซื้อในนามบริษัท <span className="text-[var(--color-danger)]">*</span>
              </label>
              <select id="pr-company" className="select" value={form.companyId} onChange={set('companyId')}>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                    {c.vatRegistered ? ' (จด VAT)' : ''}
                  </option>
                ))}
              </select>
              <p className="hint">ใบขอซื้อจะเข้าคิวผู้อนุมัติของบริษัทนี้ ใช้เลขที่และอัตรา VAT ของบริษัทนี้</p>
            </div>
          ) : null}

          {/* ---- หมวด ---- */}
          <div className="field sm:col-span-2">
            <p className="label">
              หมวด <span className="text-[var(--color-danger)]">*</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {Object.entries(PURCHASE_CATEGORIES).map(([key, cat]) => {
                const active = form.category === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, category: key }))}
                    aria-pressed={active}
                    className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                      active
                        ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)] text-[var(--color-brand)]'
                        : 'border-[var(--color-line)] hover:border-[var(--color-brand)]'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
            {stockCategory ? (
              <p className="hint">หมวดนี้เป็นของเข้าคลัง — ทุกรายการต้องเลือกสินค้าจากคลัง (พิมพ์ชื่อแล้วเลือกจากรายการ)</p>
            ) : null}
          </div>

          <div className="sm:col-span-2">
            <CostCenterSelect
              inputId="pr-cost-center"
              lines={costLines}
              value={form.businessLine}
              onChange={(v) => setForm((f) => ({ ...f, businessLine: v }))}
            />
          </div>

          <div className="field sm:col-span-2">
            <label className="label" htmlFor="pr-title">
              ชื่อรายการที่ขอซื้อ <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              id="pr-title"
              className="input"
              placeholder="เช่น ซื้อ SSD ภายนอก 2TB สำหรับเก็บฟุตเทจ"
              value={form.title}
              onChange={set('title')}
              required
            />
          </div>

          <div className="field sm:col-span-2">
            <label className="label" htmlFor="pr-just">
              เหตุผลความจำเป็น <span className="text-[var(--color-danger)]">*</span>
            </label>
            <textarea
              id="pr-just"
              className="textarea"
              placeholder="อธิบายว่าทำไมต้องซื้อ ถ้าไม่ซื้อจะกระทบงานอย่างไร และทำไมต้องเป็นสเปกนี้"
              value={form.justification}
              onChange={set('justification')}
              required
            />
            <p className="hint">ผู้อนุมัติอ่านช่องนี้เป็นหลัก — เขียนให้ชัดจะได้ไม่ต้องถามกลับ</p>
          </div>

          <div className="field">
            <label className="label" htmlFor="pr-priority">
              ความเร่งด่วน
            </label>
            <select id="pr-priority" className="select" value={form.priority} onChange={set('priority')}>
              {Object.entries(PRIORITY_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="label" htmlFor="pr-needed">
              ต้องการภายในวันที่
            </label>
            <input
              id="pr-needed"
              type="date"
              className="input"
              min={toISODate(new Date())}
              value={form.neededBy}
              onChange={set('neededBy')}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="pr-due">
              กำหนดจ่ายเงิน
            </label>
            <input
              id="pr-due"
              type="date"
              className="input"
              value={form.paymentDueDate}
              onChange={set('paymentDueDate')}
            />
            <p className="hint">ระบบเตือนในสรุปประจำวันก่อนถึงกำหนด 3 วัน ถ้ายังไม่ได้จ่าย</p>
          </div>

          <div className="field sm:col-span-2">
            <label className="label" htmlFor="pr-supplier">
              ผู้ขายที่แนะนำ
            </label>
            <LookupInput
              id="pr-supplier"
              endpoint="/api/lookup/partners"
              params={{ type: 'supplier', company: form.companyId }}
              resultKey="partners"
              renderItem={PartnerOption}
              placeholder="พิมพ์ชื่อผู้จำหน่ายเพื่อเลือก — หรือพิมพ์ชื่อร้าน / ลิงก์สินค้า / เบอร์ติดต่อเอง"
              value={form.suggestedSupplier}
              onChange={(text) => setForm((f) => ({ ...f, suggestedSupplier: text }))}
              onSelect={(p) =>
                setForm((f) => ({ ...f, suggestedSupplier: [p.name, p.phone].filter(Boolean).join(' · ') }))
              }
            />
          </div>
        </div>

        {/* ---- รายการสินค้า ---- */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="label">รายการที่ขอซื้อ</p>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setItems((prev) => [...prev, { ...EMPTY_ITEM }])}
            >
              <Plus size={14} /> เพิ่มรายการ
            </button>
          </div>

          <div className="table-wrap border border-[var(--color-line)] rounded-lg">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ minWidth: '14rem' }}>ชื่อ / สเปก</th>
                  <th className="num" style={{ minWidth: '5rem' }}>จำนวน</th>
                  <th style={{ minWidth: '7rem' }}>หน่วย</th>
                  <th className="num" style={{ minWidth: '7rem' }}>ราคา/หน่วย</th>
                  <th className="num" style={{ minWidth: '7rem' }}>รวม</th>
                  <th style={{ width: '3rem' }} />
                </tr>
              </thead>
              <tbody>
                {items.map((item, index) => (
                  <tr key={index}>
                    <td>
                      <div className="mb-1">
                        <LookupInput
                          endpoint="/api/lookup/products"
                    scan
                          params={{ company: form.companyId }}
                          renderItem={ProductOption}
                          placeholder={stockCategory ? 'พิมพ์ชื่อ รหัส หรือบาร์โค้ด แล้วเลือกจากคลัง' : 'ชื่อสินค้า — พิมพ์เพื่อเลือกจากคลัง หรือพิมพ์เอง'}
                          value={item.name}
                          onChange={(text) => typeItemName(index, text)}
                          onSelect={(p) => pickProduct(index, p)}
                        />
                        {item.inventoryItemId ? (
                          <div className="mt-1 flex items-center gap-1.5 text-xs">
                            <span className="badge badge-ok gap-1">
                              <Package size={11} /> {item.sku}
                            </span>
                            {item.onHand != null ? (
                              <span className={`tnum ${item.onHand <= 0 ? 'text-[var(--color-danger)]' : 'text-[var(--color-ink-muted)]'}`}>
                                คงเหลือ {Number(item.onHand).toLocaleString('th-TH')} {item.unitLabel}
                              </span>
                            ) : null}
                            <button
                              type="button"
                              className="text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                              onClick={() => updateItem(index, 'inventoryItemId', null)}
                              title="เลิกผูกกับสินค้า"
                            >
                              <X size={12} />
                            </button>
                          </div>
                        ) : stockCategory && item.name.trim() ? (
                          <p className="mt-1 text-xs text-[var(--color-warn)] inline-flex items-center gap-1">
                            <TriangleAlert size={12} /> ยังไม่ได้เลือกจากคลัง
                          </p>
                        ) : null}
                      </div>
                      <input
                        className="input"
                        placeholder="สเปก / รุ่น / ยี่ห้อ (ถ้ามี)"
                        value={item.spec}
                        onChange={(e) => updateItem(index, 'spec', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="input tnum text-end"
                        value={item.quantity}
                        onChange={(e) => updateItem(index, 'quantity', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        value={item.unitLabel}
                        onChange={(e) => updateItem(index, 'unitLabel', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="input tnum text-end"
                        placeholder="0.00"
                        value={item.unitPrice}
                        onChange={(e) => updateItem(index, 'unitPrice', e.target.value)}
                      />
                    </td>
                    <td className="num tnum">
                      {formatBaht((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), { symbol: false })}
                    </td>
                    <td>
                      {items.length > 1 ? (
                        <button
                          type="button"
                          className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                          onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}
                          aria-label="ลบรายการ"
                        >
                          <Trash2 size={14} />
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* ---- ราคาที่กรอกคิด VAT อย่างไร ----
               ไม่เลือกไว้ให้ล่วงหน้า เพราะ "1,070 บาท" ที่ผู้ขายบอกมาตีความได้สองแบบ
               ต่างกัน 70 บาท ค่าเริ่มต้นที่เดาให้จะกลายเป็นค่าที่ทุกคนกดผ่านโดยไม่ได้อ่าน
               แล้วยอดที่ตั้งเบิกจริงไม่ตรงกับที่อนุมัติไว้ */}
          <div className="mt-4">
            <p className="label">
              ราคาที่กรอกคิด VAT อย่างไร <span className="text-[var(--color-danger)]">*</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {Object.entries(PURCHASE_VAT_MODES).map(([key, mode]) => {
                const active = form.vatMode === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, vatMode: key }))}
                    aria-pressed={active}
                    title={mode.hint}
                    className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                      active
                        ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)] text-[var(--color-brand)]'
                        : 'border-[var(--color-line)] hover:border-[var(--color-brand)]'
                    }`}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>
            <p className="hint">
              {form.vatMode
                ? PURCHASE_VAT_MODES[form.vatMode].hint
                : `ต้องเลือกก่อนส่งขออนุมัติ — VAT ของบริษัทนี้อยู่ที่ ${vatRate}%`}
            </p>
          </div>

          <div className="flex justify-end mt-3">
            <dl className="w-64 space-y-1 text-sm">
              <Row label="รวมเป็นเงิน" value={formatBaht(totals.subtotal)} />
              {form.vatMode && form.vatMode !== 'none' ? (
                <Row label={`ภาษีมูลค่าเพิ่ม ${vatRate}%`} value={formatBaht(totals.vatAmount)} />
              ) : null}
              <div className="divider" />
              <Row
                label="รวมทั้งสิ้น"
                value={<span className="font-semibold text-base">{formatBaht(totals.totalAmount)}</span>}
              />
            </dl>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
            ยกเลิก
          </button>
          <button type="button" className="btn btn-secondary" onClick={(e) => submit(e, true)} disabled={busy}>
            บันทึกร่าง
          </button>
          <button type="submit" className={canApprove ? 'btn btn-secondary' : 'btn btn-primary'} disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
            ส่งขออนุมัติ
          </button>
          {/* ผู้มีสิทธิ์อนุมัติ (เจ้าของ/แอดมิน) ขอซื้อเอง — อนุมัติในตัว ไม่ต้องรอใคร */}
          {canApprove ? (
            <button type="button" className="btn btn-primary" onClick={(e) => submit(e, false, true)} disabled={busy}>
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
              บันทึกและอนุมัติทันที
            </button>
          ) : null}
        </div>
      </div>
    </form>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[var(--color-ink-muted)]">{label}</dt>
      <dd className="tnum">{value}</dd>
    </div>
  );
}
