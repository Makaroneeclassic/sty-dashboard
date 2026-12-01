'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Plus, LoaderCircle, HandCoins } from 'lucide-react';
import { validateRequest } from '@/lib/advance';
import { formatBaht, toISODate } from '@/lib/thai';
import CostCenterSelect from '@/components/CostCenterSelect';
import CompanyPicker from '@/components/CompanyPicker';

const EMPTY = { purpose: '', requestedAmount: '', expectedUseDate: '', businessLine: '' };

/**
 * ฟอร์มขอเบิกเงินทดรองจ่าย
 *
 * validateRequest() เป็นตัวเดียวกับที่ API ใช้ ข้อความที่ผู้ใช้เห็นตอนกรอกจึงตรงกับ
 * ที่เซิร์ฟเวอร์จะตอบกลับ ไม่มีกรณี "กรอกผ่านแล้วแต่ยังโดนตีกลับ"
 */
export default function AdvanceCreate({ clearingDays = 7, costLines, companies = [], defaultCompanyId }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    ...EMPTY,
    expectedUseDate: toISODate(new Date()),
    // เบิกในนามบริษัทไหนในเครือ — คำขอเข้าคิวผู้อนุมัติ/การเงินของบริษัทนั้น
    companyId: defaultCompanyId ?? companies[0]?.id ?? '',
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(event, asDraft = false) {
    event.preventDefault();

    const invalid = validateRequest(form);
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
      const res = await fetch('/api/cash-advance', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...form,
          requestedAmount: Number(form.requestedAmount),
          submit: !asDraft,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(asDraft ? 'บันทึกร่างแล้ว' : `ส่งคำขอ ${data.advance.requestNo} แล้ว`);
      setForm((f) => ({ ...EMPTY, expectedUseDate: toISODate(new Date()), companyId: f.companyId }));
      setOpen(false);
      router.push(`/cash-advance/${data.advance.id}`);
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
        <Plus size={15} /> ขอเบิกเงินทดรอง
      </button>
    );
  }

  return (
    <form onSubmit={(e) => submit(e, false)} className="card">
      <div className="card-header">
        <h3 className="card-title flex items-center gap-2">
          <HandCoins size={16} /> ขอเบิกเงินทดรองจ่าย
        </h3>
      </div>

      <div className="card-body space-y-4">
        <CompanyPicker
          inputId="ca-company"
          label="เบิกในนามบริษัท"
          companies={companies}
          value={form.companyId}
          onChange={(v) => setForm((f) => ({ ...f, companyId: v }))}
        />

        <CostCenterSelect
          inputId="ca-cost-center"
          lines={costLines}
          value={form.businessLine}
          onChange={(v) => setForm((f) => ({ ...f, businessLine: v }))}
        />

        <div className="field">
          <label className="label" htmlFor="ca-purpose">
            วัตถุประสงค์การใช้เงิน <span className="text-[var(--color-danger)]">*</span>
          </label>
          <textarea
            id="ca-purpose"
            className="textarea"
            placeholder="เช่น ซื้อของตกแต่งฉากถ่ายทำงานลูกค้า ABC ที่ตลาดสำเพ็ง คาดว่าใช้ประมาณ 5-6 ร้าน"
            value={form.purpose}
            onChange={set('purpose')}
            required
          />
          <p className="hint">ผู้อนุมัติอ่านช่องนี้เป็นหลัก เขียนให้ชัดจะได้ไม่ต้องถามกลับ</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="field">
            <label className="label" htmlFor="ca-amount">
              จำนวนเงินที่ขอเบิก (บาท) <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              id="ca-amount"
              type="number"
              min="1"
              step="0.01"
              className="input tnum text-end"
              placeholder="0.00"
              value={form.requestedAmount}
              onChange={set('requestedAmount')}
              required
            />
            {Number(form.requestedAmount) > 0 ? (
              <p className="hint tnum">{formatBaht(Number(form.requestedAmount))}</p>
            ) : null}
          </div>

          <div className="field">
            <label className="label" htmlFor="ca-date">
              วันที่คาดว่าจะใช้เงิน <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              id="ca-date"
              type="date"
              className="input"
              value={form.expectedUseDate}
              onChange={set('expectedUseDate')}
              required
            />
          </div>
        </div>

        <div className="rounded-lg bg-[var(--color-surface-muted)] px-3 py-2.5 text-sm">
          <p className="font-semibold mb-1">ขั้นตอนหลังจากนี้</p>
          <p className="text-[var(--color-ink-soft)]">
            หัวหน้างานอนุมัติ → ฝ่ายการเงินโอนเงินให้ → คุณนำไปใช้จ่าย →
            กลับมาแนบบิลเคลียร์ยอดภายใน <strong>{clearingDays} วัน</strong> หลังได้รับเงิน
            ถ้าใช้ไม่หมดต้องโอนคืน ถ้าใช้เกินบริษัทจะโอนชดเชยให้
          </p>
        </div>

        <div className="flex justify-end gap-2">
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
  );
}
