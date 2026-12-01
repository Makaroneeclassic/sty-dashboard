'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import { Plus, LoaderCircle, Receipt, X } from 'lucide-react';
import { EXPENSE_CATEGORY, EVIDENCE_TYPES, validateClaim, resolveIndividual } from '@/lib/expense';
import PaymentEvidenceFields from '@/components/PaymentEvidenceFields';
import ReceiptUploader from '@/components/ReceiptUploader';
import { formatBaht, toISODate } from '@/lib/thai';
import CostCenterSelect from '@/components/CostCenterSelect';
import CompanyPicker from '@/components/CompanyPicker';
import IdCardUpload from '@/components/IdCardUpload';
import { isCostCenter } from '@/lib/cost-center';

const EMPTY = {
  category: 'travel',
  /** ธุรกิจที่เป็นต้นทุน — ไม่เลือกไว้ให้ ค่าเดาคือค่าที่คนกดผ่านโดยไม่ได้อ่าน */
  businessLine: '',
  // ชุดหลักฐานการจ่าย — กติกาเดียวกับเงินทดรองจ่าย (ดู EVIDENCE_TYPES ใน lib/expense.js)
  evidenceType: 'cash_receipt',
  // null = ยังไม่ได้แตะ ให้หมวดตัดสิน (ค่าจ้าง/พาร์ทไทม์ = บุคคลธรรมดา) — ดู resolveIndividual
  payeeIsIndividual: null,
  payeeIdCardKey: null,
  payeeIdCardName: null,
  payeeCitizenId: '',
  whtRate: '',
  whtAmount: '',
  whtBorneByCompany: false,
  title: '',
  description: '',
  amount: '',
  claimDate: '',
  /** ใบเสร็จทั้งชุด — ใบกำกับภาษีหลายหน้าหรือบิลกับสลิปคู่กันแนบได้ครบ */
  receipts: [],
  /** รายการย่อยที่จ่าย ใช้แทนรูปบิลเมื่อร้านไม่ออกบิล (ดู cash_itemized) */
  cashItems: [],
};

/**
 * ฟอร์มยื่นเบิกจ่าย พร้อมแนบใบเสร็จ
 *
 * ไฟล์ถูกอัปโหลดทันทีที่เลือก ไม่รอตอนกดส่ง — ผู้ใช้จะได้รู้ผลตั้งแต่ตอนนั้น
 * ว่าไฟล์ผ่านหรือไม่ แทนที่จะกรอกครบทั้งฟอร์มแล้วมาเจอว่าไฟล์ใหญ่เกินตอนกดส่ง
 *
 * validateClaim() เป็นตัวเดียวกับที่ API ใช้ ข้อความที่ผู้ใช้เห็นตอนกรอกจึงตรงกับ
 * ที่เซิร์ฟเวอร์จะตอบกลับเสมอ
 */
export default function ExpenseCreate({ costLines, companies = [], defaultCompanyId }) {
  const router = useRouter();
  const params = useSearchParams();

  // เปิดฟอร์มพร้อมเลือกหมวดไว้ให้ เมื่อถูกส่งมาจากหน้าอื่น เช่นปุ่ม "เพิ่มค่าซ่อม"
  // ในหน้ารถตู้ (/finance?new=1&category=maintenance&title=…)
  const preset = params.get('category');
  const presetTitle = params.get('title');
  const wantsNew = params.get('new') === '1';

  const [open, setOpen] = useState(wantsNew);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    ...EMPTY,
    category: preset && EXPENSE_CATEGORY[preset] ? preset : EMPTY.category,
    title: presetTitle ?? '',
    // ส่งมาจากหน้าอื่นได้ เช่นปุ่มค่าซ่อมรถตู้ (?businessLine=van)
    businessLine: isCostCenter(params.get('businessLine')) ? params.get('businessLine') : '',
    // เบิกในนามบริษัทไหนในเครือ — ใบเข้าคิวผู้อนุมัติและใช้เลขที่ของบริษัทนั้น
    companyId: defaultCompanyId ?? companies[0]?.id ?? '',
    claimDate: toISODate(new Date()),
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  /** จ่ายสดไม่มีบิล — ยอดมาจากผลรวมรายการย่อย ไม่ให้พิมพ์เอง */
  const itemised = Boolean(EVIDENCE_TYPES[form.evidenceType]?.requiresItems);

  /** ตัวอัปโหลดใบเสร็จของหน้านี้ — ป้ายและการบังคับแนบมาจากชุดฟิลด์กลาง */
  function ReceiptSlot() {
    return (
      <ReceiptUploader
        companyId={form.companyId || null}
        receipts={form.receipts}
        onChange={(receipts) => setForm((f) => ({ ...f, receipts }))}
        busy={busy}
        addLabel="เลือกไฟล์"
        hint="ถ่ายรูปหรือสแกนก็ได้ · เลือกได้หลายไฟล์พร้อมกัน · รองรับรูปภาพและ PDF"
      />
    );
  }

  async function submit(event, asDraft = false) {
    event.preventDefault();

    // ไฟล์แรกของชุดคือค่าที่คอลัมน์เดิมบนใบเบิกชี้ไป — ตัวตรวจใบเสร็จอ่านช่องนั้น
    const payload = {
      ...form,
      payeeIsIndividual: resolveIndividual(form),
      receiptKey: form.receipts[0]?.fileKey ?? '',
    };
    const invalid = validateClaim(payload, { requireReceipt: !asDraft });
    if (invalid) {
      toast.error(invalid);
      return;
    }
    if (!form.businessLine) {
      toast.error('กรุณาเลือกว่าค่าใช้จ่ายนี้เป็นของธุรกิจไหน');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/finance', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...payload, amount: Number(form.amount), submit: !asDraft }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(asDraft ? 'บันทึกร่างแล้ว' : `ส่งใบเบิก ${data.claim.claimNo} แล้ว รออนุมัติ`);
      setForm((f) => ({ ...EMPTY, claimDate: toISODate(new Date()), companyId: f.companyId }));
      setOpen(false);
      router.push(`/finance/${data.claim.id}`);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  const category = EXPENSE_CATEGORY[form.category];

  /**
   * ฟอร์มเปิดเป็นกล่องลอยกลางจอ ไม่ใช่การ์ดที่แทรกในแถบหัวเรื่อง
   *
   * ปุ่มนี้ถูกวางไว้ในช่อง actions ของ PageHeader ซึ่งกว้างพอสำหรับปุ่มเท่านั้น —
   * ตอนกางฟอร์มออกมาแทนที่ปุ่ม การ์ดจึงถูกบีบอยู่มุมขวาและเหลือพื้นที่ว่างครึ่งจอ
   * กล่องลอยได้ความกว้างของตัวเองโดยไม่ขึ้นกับที่ว่างของแถบหัวเรื่อง
   */
  return (
    <>
      <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
        <Plus size={15} /> ยื่นเบิกจ่าย
      </button>

      {!open ? null : (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setOpen(false)}>
    <form
      onSubmit={(e) => submit(e, false)}
      onClick={(e) => e.stopPropagation()}
      className="card w-full max-w-2xl max-h-[88dvh] overflow-y-auto text-start"
    >
      <div className="card-header sticky top-0 bg-[var(--color-surface)] z-10">
        <h3 className="card-title flex items-center gap-2">
          <Receipt size={16} /> ใบเบิกจ่ายใหม่
        </h3>
        <button
          type="button"
          className="btn btn-ghost btn-sm px-2"
          onClick={() => setOpen(false)}
          aria-label="ปิด"
        >
          <X size={16} />
        </button>
      </div>

      <div className="card-body space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="field">
            <label className="label" htmlFor="ex-category">
              หมวดค่าใช้จ่าย <span className="text-[var(--color-danger)]">*</span>
            </label>
            <select id="ex-category" className="select" value={form.category} onChange={set('category')}>
              {Object.entries(EXPENSE_CATEGORY).map(([key, c]) => (
                <option key={key} value={key}>
                  {c.label}
                </option>
              ))}
            </select>
            <p className="hint">{category?.hint}</p>
          </div>

          {companies.length > 1 ? (
            <div className="sm:col-span-2">
              <CompanyPicker
                inputId="ex-company"
                label="เบิกในนามบริษัท"
                companies={companies}
                value={form.companyId}
                onChange={(v) => setForm((f) => ({ ...f, companyId: v }))}
              />
            </div>
          ) : null}

          <CostCenterSelect
            inputId="ex-cost-center"
            lines={costLines}
            value={form.businessLine}
            onChange={(v) => setForm((f) => ({ ...f, businessLine: v }))}
          />

          <div className="field">
            <label className="label" htmlFor="ex-date">
              วันที่เกิดค่าใช้จ่าย <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              id="ex-date"
              type="date"
              className="input"
              max={toISODate(new Date())}
              value={form.claimDate}
              onChange={set('claimDate')}
              required
            />
          </div>

          <div className="field sm:col-span-2">
            <label className="label" htmlFor="ex-title">
              รายการที่ขอเบิก <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              id="ex-title"
              className="input"
              placeholder="เช่น ค่าแท็กซี่ไปพบลูกค้าที่อโศก (ไป-กลับ)"
              value={form.title}
              onChange={set('title')}
              required
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="ex-amount">
              จำนวนเงิน (บาท) <span className="text-[var(--color-danger)]">*</span>
            </label>
            {/* ยอดคิดจากผลรวมรายการย่อยเมื่อเป็นการจ่ายสดไม่มีบิล — ล็อกไว้ให้เห็นชัด */}
            <input
              id="ex-amount"
              type="number"
              min="0.01"
              step="0.01"
              className="input tnum text-end"
              placeholder="0.00"
              value={form.amount}
              onChange={set('amount')}
              readOnly={itemised}
              required
            />
            {itemised ? <p className="hint">คิดจากผลรวมรายการที่จ่ายด้านล่าง</p> : null}
            {Number(form.amount) > 0 ? (
              <p className="hint tnum">{formatBaht(Number(form.amount))}</p>
            ) : null}
          </div>

          {/* ชุดหลักฐานการจ่าย — ตัวเดียวกับหน้าเคลียร์เงินทดรองจ่าย
              รวมช่องคำอธิบายไว้ในนั้นแล้ว (บังคับกรอกเมื่อไม่มีบิล) */}
          <PaymentEvidenceFields
            idCardSlot={
              <IdCardUpload
                companyId={form.companyId || null}
                value={{ key: form.payeeIdCardKey, name: form.payeeIdCardName }}
                onChange={(v) => setForm((f) => ({ ...f, payeeIdCardKey: v.key, payeeIdCardName: v.name }))}
              />
            }
            value={{ ...form, note: form.description }}
            onChange={(patch) =>
              setForm((f) => ({
                ...f,
                ...patch,
                // ชุดฟิลด์กลางเรียกช่องนี้ว่า note ส่วนใบเบิกเก็บเป็น description
                ...(patch.note !== undefined ? { description: patch.note } : {}),
              }))
            }
            category={form.category}
            amount={Number(form.amount) || 0}
            fileSlot={<ReceiptSlot />}
          />
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
            ยกเลิก
          </button>
          <button type="button" className="btn btn-secondary" onClick={(e) => submit(e, true)} disabled={busy}>
            บันทึกร่าง
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
            ส่งขออนุมัติ
          </button>
        </div>
      </div>
    </form>
    </div>
      )}
    </>
  );
}
