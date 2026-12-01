'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Check, X, Ban, LoaderCircle } from 'lucide-react';

/**
 * Approve / reject / cancel. Rejection demands a reason before the request is
 * sent — the employee sees it on the detail page and in the LINE message, and a
 * bare "ไม่อนุมัติ" tends to generate a follow-up conversation anyway.
 */
export default function LeaveActions({ id, canApprove, canCancel, status }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');

  async function send(action, extra = {}) {
    setBusy(action);
    try {
      const res = await fetch(`/api/leave/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ดำเนินการไม่สำเร็จ');
        setBusy(null);
        return;
      }
      toast.success(
        action === 'approve' ? 'อนุมัติใบลาแล้ว' : action === 'reject' ? 'บันทึกการไม่อนุมัติแล้ว' : 'ยกเลิกใบลาแล้ว'
      );
      setRejecting(false);
      router.refresh();
      setBusy(null);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
      setBusy(null);
    }
  }

  if (!canApprove && !canCancel) return null;

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex items-center gap-2">
        {canApprove ? (
          <>
            <button className="btn btn-primary btn-sm" onClick={() => send('approve')} disabled={Boolean(busy)}>
              {busy === 'approve' ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />}
              อนุมัติ
            </button>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => setRejecting((v) => !v)}
              disabled={Boolean(busy)}
            >
              <X size={15} /> ไม่อนุมัติ
            </button>
          </>
        ) : null}

        {canCancel && status !== 'cancelled' ? (
          <button
            className="btn btn-ghost btn-sm text-[var(--color-danger)]"
            onClick={() => {
              if (confirm('ยืนยันยกเลิกใบลานี้? หากเคยอนุมัติแล้ว ระบบจะคืนวันลาให้อัตโนมัติ')) {
                send('cancel');
              }
            }}
            disabled={Boolean(busy)}
          >
            {busy === 'cancel' ? <LoaderCircle size={15} className="animate-spin" /> : <Ban size={15} />}
            ยกเลิกใบลา
          </button>
        ) : null}
      </div>

      {rejecting ? (
        <div className="card w-full sm:w-80 p-3 space-y-2">
          <label className="label" htmlFor="reject-reason">
            เหตุผลที่ไม่อนุมัติ <span className="text-[var(--color-danger)]">*</span>
          </label>
          <textarea
            id="reject-reason"
            className="textarea min-h-20"
            placeholder="เช่น ช่วงนี้มีงานส่งลูกค้า ขอให้เลื่อนเป็นสัปดาห์หน้า"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <button className="btn btn-ghost btn-sm" onClick={() => setRejecting(false)}>
              ปิด
            </button>
            <button
              className="btn btn-danger btn-sm"
              onClick={() => {
                if (!reason.trim()) {
                  toast.error('กรุณาระบุเหตุผล');
                  return;
                }
                send('reject', { reason });
              }}
              disabled={busy === 'reject'}
            >
              {busy === 'reject' ? <LoaderCircle size={15} className="animate-spin" /> : null}
              ยืนยันไม่อนุมัติ
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
