'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import CostCenterSelect from '@/components/CostCenterSelect';
import toast from 'react-hot-toast';
import { Plus, Trash2, LoaderCircle, ShoppingCart, Package, X } from 'lucide-react';
import { formatBaht, toISODate } from '@/lib/thai';
import { summarisePurchase, purchaseSubmitProblem, PRIORITY_LABEL, PURCHASE_VAT_MODES, PURCHASE_CATEGORIES } from '@/lib/purchase';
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
 * ฟอร์มใบขอซื้อ — ใช้ทั้งสร้างใหม่ (mode="create") และแก้ร่าง (mode="edit" + initial)
 *
 * ปุ่มหลักคือ "บันทึกร่าง" (กด Enter = บันทึกร่าง) ร่างกรอกแค่ชื่อรายการก็บันทึกได้
 * แล้วกลับมาแก้ทีหลัง ส่วนเงื่อนไขครบชุดตรวจตอนส่งขออนุมัติด้วย purchaseSubmitProblem()
 * ตัวเดียวกับที่ API ใช้ — ข้อความที่เห็นในฟอร์มจึงตรงกับที่เซิร์ฟเวอร์ตอบ
 *
 * ยอดรวมคำนวณด้วย summarisePurchase() ตัวเดียวกับที่ API ใช้ ตัวเลขที่ผู้ขอเห็น
 * ตอนกรอกจึงตรงกับที่ผู้อนุมัติเห็น — ต่างกันแม้บาทเดียวก็ทำให้เกิดคำถาม
 *
 * @param {{ id: string, prNumber: string, form: object, items: object[] }} [initial] ร่างที่จะแก้
 */
export default function PurchaseCreate({
  companies = [],
  defaultCompanyId,
  costLines,
  canApprove = false,
  mode = 'create',
  initial = null,
}) {
  const router = useRouter();
  const editing = mode === 'edit' && Boolean(initial?.id);
  const [open, setOpen] = useState(editing);
  const [busy, setBusy] = useState(null); // 'draft' | 'submit' | 'approve' — ปุ่มที่กำลังทำงาน
  const [form, setForm] = useState(
    editing
      ? { ...EMPTY_FORM, ...initial.form }
      : {
          ...EMPTY_FORM,
          // ขอซื้อในนามบริษัทไหนในเครือ — ใบเข้าคิวผู้อนุมัติและใช้เลขที่/VAT ของบริษัทนั้น
          companyId: defaultCompanyId ?? companies[0]?.id ?? '',
        }
  );
  const [items, setItems] = useState(
    editing && initial.items?.length ? initial.items.map((i) => ({ ...EMPTY_ITEM, ...i })) : [{ ...EMPTY_ITEM }]
  );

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

  /** @param {'draft'|'submit'|'approve'} action */
  async function save(event, action) {
    event.preventDefault();
    if (busy) return;
    const filled = items.filter((i) => i.name.trim());
    const submitting = action !== 'draft';

    // ร่าง: ขอแค่ชื่อรายการ · ส่งขออนุมัติ: ตรวจครบชุดด้วยกติกาเดียวกับเซิร์ฟเวอร์
    const problem = submitting
      ? purchaseSubmitProblem({ ...form, items: filled })
      : form.title.trim()
        ? null
        : 'กรุณากรอกชื่อรายการที่ขอซื้อ — ร่างต้องมีอย่างน้อยชื่อรายการ';
    if (problem) {
      toast.error(problem);
      return;
    }

    setBusy(action);
    try {
      const res = await fetch(editing ? `/api/purchase/${initial.id}` : '/api/purchase', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...form, items: filled, submit: submitting, approveNow: action === 'approve' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(
        !submitting ? 'บันทึกร่างแล้ว — กลับมาแก้ไขได้ก่อนส่ง' : data.approved ? 'บันทึกและอนุมัติแล้ว' : 'ส่งใบขอซื้อแล้ว รออนุมัติ'
      );
      if (!editing) {
        setForm({ ...EMPTY_FORM, companyId: form.companyId });
        setItems([{ ...EMPTY_ITEM }]);
        setOpen(false);
      }
      router.push(`/purchase/${data.request.id}`);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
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
    // กด Enter ในช่องไหนก็ตาม = บันทึกร่าง ไม่ใช่ส่งขออนุมัติ
    <form onSubmit={(e) => save(e, 'draft')} className="card">
      <div className="card-header">
        <h3 className="card-title flex items-center gap-2">
          <ShoppingCart size={16} /> {editing ? `แก้ไขร่าง ${initial.prNumber}` : 'ใบขอซื้อใหม่'}
        </h3>
      </div>

      <div className="card-body space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {editing ? (
            // บริษัทล็อกไว้ — เลขที่ PR ออกจากชุดเลขของบริษัทนี้ไปแล้ว
            company ? (
              <p className="sm:col-span-2 text-sm text-[var(--color-ink-soft)]">
                ขอซื้อในนามบริษัท <span className="font-medium text-[var(--color-ink)]">{company.code} · {company.name}</span>
                <span className="block text-xs text-[var(--color-ink-muted)]">เปลี่ยนบริษัทไม่ได้ เพราะออกเลขที่ใบไปแล้ว — ถ้าต้องการ ให้ยกเลิกร่างนี้แล้วสร้างใหม่</span>
              </p>
            ) : null
          ) : companies.length > 1 ? (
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
              <p className="hint">หมวดนี้เป็นของเข้าคลัง — พิมพ์ชื่อแล้วเลือกจากคลัง ถ้าค้นไม่เจอ พิมพ์ชื่อเองได้เลย ระบบจะถือเป็น &quot;สินค้าใหม่&quot; แล้วเพิ่มรหัสสินค้าตอนรับของ</p>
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
              เหตุผลความจำเป็น <span className="font-normal text-[var(--color-ink-muted)]">(ไม่บังคับ)</span>
            </label>
            <textarea
              id="pr-just"
              className="textarea"
              placeholder="อธิบายว่าทำไมต้องซื้อ ถ้าไม่ซื้อจะกระทบงานอย่างไร และทำไมต้องเป็นสเปกนี้"
              value={form.justification}
              onChange={set('justification')}
            />
            <p className="hint">เว้นว่างได้ — ถ้าเขียนไว้ ผู้อนุมัติจะได้ไม่ต้องถามกลับ</p>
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
          <p className="label mb-2">รายการที่ขอซื้อ</p>

          {/* การ์ดทีละรายการแทนตาราง — ตารางกว้างทำให้ช่องชื่อ/สเปกแคบและต้องเลื่อนซ้ายขวา
               โดยเฉพาะบนมือถือ การ์ดให้ชื่อและสเปกเต็มความกว้าง ตัวเลขอยู่บรรทัดล่าง */}
          <ol className="space-y-3">
            {items.map((item, index) => (
              <li key={index} className="rounded-lg border border-[var(--color-line)] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--color-ink-muted)]">รายการที่ {index + 1}</span>
                  {items.length > 1 ? (
                    <button
                      type="button"
                      className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}
                      aria-label={`ลบรายการที่ ${index + 1}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  ) : null}
                </div>

                <div>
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
                    <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
                      <span className="badge badge-info me-1.5">สินค้าใหม่</span>
                      ยังไม่มีในคลัง — ถ้ามีอยู่แล้ว ให้เลือกจากรายการที่ขึ้นตอนพิมพ์
                    </p>
                  ) : null}
                </div>
                <textarea
                  className="textarea"
                  rows={2}
                  placeholder="สเปก / รุ่น / ยี่ห้อ (ถ้ามี)"
                  aria-label={`สเปกรายการที่ ${index + 1}`}
                  value={item.spec}
                  onChange={(e) => updateItem(index, 'spec', e.target.value)}
                />

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                  <label className="block">
                    <span className="text-xs text-[var(--color-ink-muted)]">จำนวน</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      className="input tnum text-end"
                      value={item.quantity}
                      onChange={(e) => updateItem(index, 'quantity', e.target.value)}
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[var(--color-ink-muted)]">หน่วย</span>
                    <input
                      className="input"
                      value={item.unitLabel}
                      onChange={(e) => updateItem(index, 'unitLabel', e.target.value)}
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[var(--color-ink-muted)]">ราคา/หน่วย</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      className="input tnum text-end"
                      placeholder="0.00"
                      value={item.unitPrice}
                      onChange={(e) => updateItem(index, 'unitPrice', e.target.value)}
                    />
                  </label>
                  <div className="text-end">
                    <span className="block text-xs text-[var(--color-ink-muted)]">รวม</span>
                    <span className="block py-2 font-semibold tnum">
                      {formatBaht((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), { symbol: false })}
                    </span>
                  </div>
                </div>
              </li>
            ))}
          </ol>

          <button
            type="button"
            className="btn btn-ghost btn-sm mt-2"
            onClick={() => setItems((prev) => [...prev, { ...EMPTY_ITEM }])}
          >
            <Plus size={14} /> เพิ่มรายการ
          </button>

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

        <p className="text-xs text-[var(--color-ink-muted)] text-end">
          ร่างกรอกแค่ชื่อรายการก็บันทึกได้ แล้วกลับมาแก้ทีหลัง — ช่องที่มี <span className="text-[var(--color-danger)]">*</span> ต้องครบก่อนส่งขออนุมัติ
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => (editing ? router.push(`/purchase/${initial.id}`) : setOpen(false))}
          >
            ยกเลิก
          </button>
          <button type="button" className="btn btn-secondary" onClick={(e) => save(e, 'submit')} disabled={Boolean(busy)}>
            {busy === 'submit' ? <LoaderCircle size={16} className="animate-spin" /> : null}
            {editing ? 'บันทึกแล้วส่งขออนุมัติ' : 'ส่งขออนุมัติ'}
          </button>
          {/* ผู้มีสิทธิ์อนุมัติ (เจ้าของ/แอดมิน) ขอซื้อเอง — อนุมัติในตัว ไม่ต้องรอใคร */}
          {canApprove ? (
            <button type="button" className="btn btn-secondary" onClick={(e) => save(e, 'approve')} disabled={Boolean(busy)}>
              {busy === 'approve' ? <LoaderCircle size={16} className="animate-spin" /> : null}
              บันทึกและอนุมัติทันที
            </button>
          ) : null}
          <button type="submit" className="btn btn-primary" disabled={Boolean(busy)}>
            {busy === 'draft' ? <LoaderCircle size={16} className="animate-spin" /> : null}
            บันทึกร่าง
          </button>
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
