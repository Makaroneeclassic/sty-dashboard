'use client';

import { useState } from 'react';
import IdCardUpload from '@/components/IdCardUpload';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, PenLine, Save, X } from 'lucide-react';
import { EXPENSE_CATEGORY, validateClaim, INDIVIDUAL_PAY_CATEGORIES } from '@/lib/expense';
import ReceiptUploader, { MAX_RECEIPTS } from '@/components/ReceiptUploader';

/**
 * แก้ไขใบเบิกจ่ายที่ยื่นไปแล้ว
 *
 * เดิมใบที่ส่งขออนุมัติไปแล้วแก้ไม่ได้เลย — พิมพ์ยอดผิดหนึ่งหลักก็ต้องยกเลิกใบแล้ว
 * ทำใหม่ ทำให้เลขที่ใบเดินโดยเปล่าประโยชน์ และประวัติมีใบยกเลิกปนเต็มไปหมด
 *
 * ใบเสร็จเป็นรายการหลายไฟล์ได้ เพราะบิลจริงมักมีหลายหน้า (ใบกำกับภาษีหน้าหนึ่ง
 * สลิปโอนอีกหน้า) เดิมมีช่องเดียวคนเบิกจึงต้องเลือกว่าจะแนบอันไหน แล้วที่เหลือหายไป
 *
 * รายการไฟล์ที่กดบันทึกคือ "ชุดที่ต้องการให้เหลือ" — ลบในหน้าจอแล้วยังไม่หายจริง
 * จนกว่าจะกดบันทึก คนที่เผลอกดลบจึงปิดหน้าหนีได้โดยไม่เสียอะไร
 */
export default function ExpenseEdit({ claim, receipts: initial, onClose }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [receipts, setReceipts] = useState(() => initial ?? []);
  const [form, setForm] = useState(() => ({
    title: claim.title ?? '',
    category: claim.category ?? 'other',
    amount: String(Number(claim.amount ?? 0)),
    claimDate: String(claim.claimDate ?? '').slice(0, 10),
    description: claim.description ?? '',
    payeeIsIndividual: Boolean(claim.payeeIsIndividual),
    payeeCitizenId: claim.payeeCitizenId ?? '',
    payeeIdCardKey: claim.payeeIdCardKey ?? null,
  }));

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(event) {
    event.preventDefault();

    const invalid = validateClaim(
      { ...form, receiptKey: receipts[0]?.fileKey ?? null },
      { requireReceipt: claim.status !== 'draft' }
    );
    if (invalid) {
      toast.error(invalid);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/finance/${claim.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...form,
          amount: Number(form.amount),
          receipts: receipts.map((r) => ({
            id: r.id,
            fileKey: r.fileKey,
            fileName: r.fileName,
            mimeType: r.mimeType,
            sizeBytes: r.sizeBytes,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'บันทึกการแก้ไขแล้ว');
      onClose?.();
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="card mb-4 border-[var(--color-brand)]/40">
      <div className="card-header">
        <h3 className="card-title flex items-center gap-2">
          <PenLine size={16} /> แก้ไขใบเบิกจ่าย
        </h3>
        <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
          <X size={16} />
        </button>
      </div>

      <div className="card-body space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="field mb-0 sm:col-span-2">
            <label className="label" htmlFor="ex-title">
              รายการที่ขอเบิก <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input id="ex-title" className="input" value={form.title} onChange={set('title')} />
          </div>

          <div className="field mb-0">
            <label className="label" htmlFor="ex-cat">
              หมวดค่าใช้จ่าย
            </label>
            <select id="ex-cat" className="select" value={form.category} onChange={set('category')}>
              {Object.entries(EXPENSE_CATEGORY).map(([key, cat]) => (
                <option key={key} value={key}>
                  {cat.label ?? cat}
                </option>
              ))}
            </select>
          </div>

          <div className="field mb-0">
            <label className="label" htmlFor="ex-amount">
              จำนวนเงิน (บาท) <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              id="ex-amount"
              type="number"
              step="0.01"
              min="0"
              className="input"
              value={form.amount}
              onChange={set('amount')}
            />
          </div>

          <div className="field mb-0">
            <label className="label" htmlFor="ex-date">
              วันที่เกิดค่าใช้จ่าย <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input id="ex-date" type="date" className="input" value={form.claimDate} onChange={set('claimDate')} />
          </div>

          <div className="field mb-0 sm:col-span-2">
            <label className="label" htmlFor="ex-desc">
              รายละเอียดเพิ่มเติม
            </label>
            <textarea id="ex-desc" className="textarea" rows={2} value={form.description} onChange={set('description')} />
          </div>

          {/* ---- ค่าจ้าง/พาร์ทไทม์ — ชุดเดียวกับตอนสร้างใบ ---- */}
          {form.payeeIsIndividual || INDIVIDUAL_PAY_CATEGORIES.includes(form.category) ? (
            <div className="field sm:col-span-2 rounded-lg border border-[var(--color-line)] p-3 space-y-3">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={form.payeeIsIndividual}
                  onChange={(e) => setForm((f) => ({ ...f, payeeIsIndividual: e.target.checked }))}
                />
                <span>
                  จ่ายให้บุคคลธรรมดา (ไม่ใช่ร้านค้า/บริษัท)
                  <span className="block text-xs text-[var(--color-ink-muted)]">บัญชีใช้เลขบัตรประชาชนของผู้รับเงินทำ ภ.ง.ด.3</span>
                </span>
              </label>
              {form.payeeIsIndividual ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="field mb-0">
                    <label className="label" htmlFor="ex-cid">เลขประจำตัวประชาชนผู้รับเงิน *</label>
                    <input
                      id="ex-cid"
                      className="input tnum"
                      inputMode="numeric"
                      maxLength={13}
                      placeholder="13 หลัก"
                      value={form.payeeCitizenId}
                      onChange={(e) => setForm((f) => ({ ...f, payeeCitizenId: e.target.value.replace(/\D/g, '').slice(0, 13) }))}
                    />
                  </div>
                  <div className="field mb-0">
                    <label className="label">สำเนาบัตรประชาชน (ไม่บังคับ)</label>
                    <IdCardUpload
                      companyId={claim.companyId ?? null}
                      value={{ key: form.payeeIdCardKey, name: form.payeeIdCardKey ? 'สำเนาบัตรประชาชน' : null }}
                      onChange={(v) => setForm((f) => ({ ...f, payeeIdCardKey: v.key }))}
                    />
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* ---- ใบเสร็จหลายไฟล์ — ตัวเดียวกับที่ใช้ตอนยื่นและตอนเคลียร์เงินทดรอง ---- */}
        <ReceiptUploader
          companyId={claim.companyId ?? null}
          receipts={receipts}
          onChange={setReceipts}
          busy={busy}
          max={MAX_RECEIPTS}
          label="ใบเสร็จที่แนบ"
          addLabel="แนบใบเสร็จ"
          emptyText="ยังไม่มีใบเสร็จแนบ — ผู้อนุมัติต้องเห็นใบเสร็จก่อนจึงจะอนุมัติได้"
        />

        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            ยกเลิก
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />} บันทึกการแก้ไข
          </button>
        </div>
      </div>

    </form>
  );
}
