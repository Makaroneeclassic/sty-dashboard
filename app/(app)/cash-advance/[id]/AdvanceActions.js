'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, Paperclip, CircleCheck, X } from 'lucide-react';
import { PAY_METHOD_LABEL, validateOverspendReason } from '@/lib/advance';
import { uploadToTarget } from '@/lib/upload-client';

/**
 * ปุ่มดำเนินการบนรายการเงินทดรองจ่าย
 *
 * การกระทำสองแบบต้องกรอกอะไรเพิ่มก่อน:
 *   requiresReason — กางช่องเหตุผล
 *   requiresSlip   — บังคับแนบสลิปโอนเงิน (โอนเงินทดรอง / กระทบยอดส่วนต่าง)
 *
 * สลิปถูกอัปโหลดทันทีที่เลือกไฟล์ ผู้ใช้จึงรู้ผลตั้งแต่ตอนนั้น ไม่ใช่ตอนกดยืนยัน
 */
export default function AdvanceActions({
  advanceId,
  actions,
  reconciliation,
  overspendReason: savedOverspendReason = '',
  /** บริษัทเจ้าของเงินทดรอง — สลิปเก็บใต้บริษัทนี้ */
  companyId = null,
}) {
  const router = useRouter();
  const fileInput = useRef(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState(null);
  const [reason, setReason] = useState('');
  const [payMethod, setPayMethod] = useState('transfer');
  const [payRef, setPayRef] = useState('');
  const [slip, setSlip] = useState(null);
  const [overspend, setOverspend] = useState(savedOverspendReason ?? '');

  /**
   * ส่งเคลียร์บิลทั้งที่ใช้เกินวงเงิน — บังคับอธิบายก่อน
   *
   * ส่วนเกินคือเงินที่บริษัทต้องจ่ายคืนโดยไม่ได้อนุมัติวงเงินไว้ล่วงหน้า ผู้อนุมัติ
   * ต้องอ่านเหตุผลก่อนตัดสินใจ — เห็นแค่ตัวเลขติดลบตอบไม่ได้ว่าควรจ่ายไหม
   * (กติกาตัวเดียวกับฝั่งเซิร์ฟเวอร์ ดู validateOverspendReason)
   */
  const needsOverspendReason = reconciliation?.kind === 'reimburse';

  if (!actions?.length) return null;

  async function uploadSlip(file) {
    if (!file) return;
    setUploading(true);
    try {
      const targetRes = await fetch('/api/files/target', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ filename: file.name, contentType: file.type, category: 'receipt', ...(companyId ? { companyId } : {}) }),
      });
      const target = await targetRes.json();
      if (!targetRes.ok) {
        toast.error(target.error ?? 'ขอปลายทางอัปโหลดไม่สำเร็จ');
        return;
      }
      if (file.size > target.maxSizeMb * 1024 * 1024) {
        toast.error(`ไฟล์ใหญ่เกิน ${target.maxSizeMb} MB`);
        return;
      }
      // ยิงตรงไป R2 ก่อน ถ้าไม่ได้จะส่งผ่านเซิร์ฟเวอร์ให้เอง (ดู lib/upload-client.js)
      const put = await uploadToTarget(file, target);
      if (!put.ok) {
        toast.error(put.error ?? 'อัปโหลดสลิปไม่สำเร็จ');
        return;
      }
      setSlip({ key: target.key, name: file.name });
      toast.success('แนบสลิปแล้ว');
    } catch {
      toast.error('อัปโหลดสลิปไม่สำเร็จ');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function run(action, extra = {}) {
    setBusy(true);
    try {
      const res = await fetch(`/api/cash-advance/${advanceId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: action.key, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ทำรายการไม่สำเร็จ');
        return;
      }
      toast.success(`${action.label}เรียบร้อย`);
      reset();
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setPending(null);
    setReason('');
    setOverspend(savedOverspendReason ?? '');
    setPayRef('');
    setSlip(null);
  }

  function click(action) {
    // ส่งเคลียร์บิลตอนใช้เกิน ต้องกางฟอร์มให้กรอกเหตุผลก่อน ไม่ยิงทันที
    if (action.requiresReason || action.requiresSlip || (action.key === 'submitClearing' && needsOverspendReason)) {
      if (pending?.key === action.key) reset();
      else {
        reset();
        setPending(action);
      }
      return;
    }
    run(action);
  }

  const askOverspend = pending?.key === 'submitClearing' && needsOverspendReason;
  const overspendProblem = askOverspend ? validateOverspendReason(overspend) : null;

  /**
   * จ่ายเป็นเงินสดไม่มีสลิปโอนให้แนบ — ไม่บังคับ (แนบรูปใบรับเงินได้ถ้ามี)
   * ใช้ทั้งตอนจ่ายเงินทดรองและตอนกระทบยอดส่วนต่าง · โอนเข้าบัญชียังบังคับ (กติกาเดียวกับ API)
   */
  const inCash = ['pay', 'settle'].includes(pending?.key) && payMethod === 'cash';
  const slipRequired = Boolean(pending?.requiresSlip) && !inCash;

  const canConfirm =
    pending &&
    (!pending.requiresReason || reason.trim().length > 0) &&
    (!slipRequired || Boolean(slip)) &&
    !overspendProblem;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <button
            key={a.key}
            className={`btn btn-sm ${toneOf(a.key)}`}
            onClick={() => click(a)}
            disabled={busy}
          >
            {a.label}
          </button>
        ))}
      </div>

      {pending ? (
        <div className="card">
          <div className="card-body space-y-3">
            <p className="text-sm font-semibold">{pending.label}</p>

            {['settle', 'returnRefund'].includes(pending.key) && reconciliation?.kind !== 'match' ? (
              <div className="rounded-lg bg-[var(--color-surface-muted)] px-3 py-2.5 text-sm">
                <p className="font-semibold">{reconciliation.label}</p>
                <p className="text-[var(--color-ink-soft)]">{reconciliation.detail}</p>
              </div>
            ) : null}

            {askOverspend ? (
              <>
                <div className="rounded-lg border border-[var(--color-warn)]/40 bg-[var(--color-warn-soft)] px-3 py-2.5 text-sm">
                  <p className="font-semibold text-[var(--color-warn)]">{reconciliation.label}</p>
                  <p className="text-[var(--color-ink-soft)]">{reconciliation.detail}</p>
                </div>

                <div className="field">
                  <label className="label" htmlFor="ca-overspend">
                    เหตุผลที่เบิกเกินวงเงิน <span className="text-[var(--color-danger)]">*</span>
                  </label>
                  <textarea
                    id="ca-overspend"
                    className="textarea"
                    rows={3}
                    placeholder="เช่น ลูกค้าเพิ่มจำนวนแขกหน้างาน 30 ที่ ต้องซื้อวัตถุดิบเพิ่มด่วน ไม่ทันขออนุมัติวงเงินใหม่"
                    value={overspend}
                    onChange={(e) => setOverspend(e.target.value)}
                  />
                  <p className={`hint ${overspendProblem ? 'text-[var(--color-danger)]' : ''}`}>
                    {overspendProblem ??
                      'ระบบจะออกใบเบิกชดเชยให้อัตโนมัติเมื่อกดส่ง — ข้อความนี้จะไปอยู่ในใบตั้งเบิกให้การเงินอ่าน'}
                  </p>
                </div>
              </>
            ) : null}

            {pending.requiresReason ? (
              <div className="field">
                <label className="label" htmlFor="ca-reason">
                  เหตุผล <span className="text-[var(--color-danger)]">*</span>
                </label>
                <textarea
                  id="ca-reason"
                  className="textarea"
                  placeholder="อธิบายให้ผู้เบิกเข้าใจว่าทำไม จะได้แก้ได้ถูกจุด"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
            ) : null}

            {pending.key === 'pay' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="field">
                  <label className="label" htmlFor="ca-method">
                    วิธีจ่ายเงิน
                  </label>
                  <select
                    id="ca-method"
                    className="select"
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                  >
                    {Object.entries(PAY_METHOD_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="ca-ref">
                    เลขอ้างอิงการโอน
                  </label>
                  <input
                    id="ca-ref"
                    className="input"
                    placeholder="เลขที่รายการโอน"
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                  />
                </div>
              </div>
            ) : null}

            {pending.key === 'settle' ? (
              <div className="field">
                <label className="label" htmlFor="ca-settle-method">
                  วิธีชำระส่วนต่าง
                </label>
                <select
                  id="ca-settle-method"
                  className="select"
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                >
                  {Object.entries(PAY_METHOD_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {['settle', 'returnRefund'].includes(pending.key) && !inCash ? (
              <div className="field">
                <label className="label" htmlFor="ca-settle-ref">
                  เลขอ้างอิงการโอนส่วนต่าง
                </label>
                <input
                  id="ca-settle-ref"
                  className="input"
                  placeholder="เลขที่รายการโอน"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                />
              </div>
            ) : null}

            {pending.requiresSlip ? (
              <div className="field">
                <label className="label">
                  {inCash ? (
                    <>
                      หลักฐานการรับ/จ่ายเงินสด <span className="font-normal text-[var(--color-ink-muted)]">(ไม่บังคับ — เช่น รูปใบรับเงินที่เซ็นรับ)</span>
                    </>
                  ) : (
                    <>
                      หลักฐานการโอน <span className="text-[var(--color-danger)]">*</span>
                    </>
                  )}
                </label>
                {slip ? (
                  <div className="flex items-center gap-2 rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm">
                    <CircleCheck size={15} className="text-[var(--color-ok)] shrink-0" />
                    <span className="truncate flex-1">{slip.name}</span>
                    <button
                      type="button"
                      className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                      onClick={() => setSlip(null)}
                      aria-label="เอาสลิปออก"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : (
                  <>
                    <input
                      ref={fileInput}
                      type="file"
                      className="hidden"
                      accept="image/*,application/pdf"
                      onChange={(e) => uploadSlip(e.target.files?.[0])}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary w-full"
                      onClick={() => fileInput.current?.click()}
                      disabled={uploading}
                    >
                      {uploading ? (
                        <LoaderCircle size={15} className="animate-spin" />
                      ) : (
                        <Paperclip size={15} />
                      )}
                      {uploading ? 'กำลังอัปโหลด…' : inCash ? 'เลือกไฟล์หลักฐาน' : 'เลือกไฟล์สลิป'}
                    </button>
                  </>
                )}
              </div>
            ) : null}

            <div className="flex justify-end gap-2">
              <button className="btn btn-ghost btn-sm" onClick={reset}>
                ยกเลิก
              </button>
              <button
                className="btn btn-primary btn-sm"
                disabled={busy || !canConfirm}
                onClick={() =>
                  run(pending, {
                    ...(pending.requiresReason ? { reason: reason.trim() } : {}),
                    ...(askOverspend ? { overspendReason: overspend.trim() } : {}),
                    ...(pending.requiresSlip && slip ? { slipKey: slip.key } : {}),
                    ...(pending.key === 'pay' ? { payMethod, payRef: payRef.trim() } : {}),
                    ...(['settle', 'returnRefund'].includes(pending.key) ? { settlementRef: inCash ? '' : payRef.trim() } : {}),
                    ...(pending.key === 'settle' ? { settleMethod: payMethod } : {}),
                  })
                }
              >
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}
                ยืนยัน
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function toneOf(key) {
  if (['approve', 'pay', 'approveClearing', 'settle', 'submitClearing', 'returnRefund', 'confirmRefund'].includes(key)) {
    return 'btn-primary';
  }
  if (['reject', 'cancel', 'rejectRefund'].includes(key)) return 'btn-danger';
  return 'btn-secondary';
}
