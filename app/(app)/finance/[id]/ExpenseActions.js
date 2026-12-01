'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle } from 'lucide-react';
import { PAY_METHOD_LABEL } from '@/lib/expense';

/**
 * ปุ่มดำเนินการบนใบเบิกจ่าย
 *
 * รายการปุ่มมาจาก availableActions() ฝั่งเซิร์ฟเวอร์ ซึ่งอ่านตารางเดียวกับที่ API
 * ใช้ตรวจสิทธิ์ — ปุ่มที่เห็นจึงกดผ่านเสมอ
 *
 * การกระทำที่ต้องกรอกอะไรเพิ่ม (เหตุผล หรือวิธีจ่ายเงิน) จะกางแผงกรอกออกมาก่อน
 * แทนที่จะยิงไปแล้วโดน 400 กลับมา
 */
export default function ExpenseActions({ claimId, actions }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null); // action ที่กางแผงกรอกอยู่
  const [reason, setReason] = useState('');
  const [payMethod, setPayMethod] = useState('transfer');
  const [payRef, setPayRef] = useState('');

  if (!actions?.length) return null;

  async function run(action, extra = {}) {
    setBusy(true);
    try {
      const res = await fetch(`/api/finance/${claimId}`, {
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
      setPending(null);
      setReason('');
      setPayRef('');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  function click(action) {
    if (action.requiresReason || action.key === 'pay') {
      setPending(pending?.key === action.key ? null : action);
      return;
    }
    run(action);
  }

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

      {pending?.requiresReason ? (
        <div className="field">
          <label className="label" htmlFor="ex-reason">
            เหตุผลสำหรับ &ldquo;{pending.label}&rdquo; <span className="text-[var(--color-danger)]">*</span>
          </label>
          <textarea
            id="ex-reason"
            className="textarea"
            placeholder="อธิบายให้ผู้ยื่นเข้าใจว่าทำไม จะได้ไม่ต้องเดินมาถาม"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 mt-2">
            <button className="btn btn-ghost btn-sm" onClick={() => setPending(null)}>
              ยกเลิก
            </button>
            <button
              className="btn btn-primary btn-sm"
              disabled={busy || !reason.trim()}
              onClick={() => run(pending, { reason: reason.trim() })}
            >
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}
              ยืนยัน{pending.label}
            </button>
          </div>
        </div>
      ) : null}

      {pending?.key === 'pay' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="field">
            <label className="label" htmlFor="ex-method">
              วิธีจ่ายเงิน
            </label>
            <select
              id="ex-method"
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
            <label className="label" htmlFor="ex-ref">
              เลขอ้างอิง
            </label>
            <input
              id="ex-ref"
              className="input"
              placeholder="เลขที่รายการโอน / เลขที่ใบสำคัญจ่าย"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
            />
            <p className="hint">ใช้กระทบยอดกับบัญชีภายหลัง</p>
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button className="btn btn-ghost btn-sm" onClick={() => setPending(null)}>
              ยกเลิก
            </button>
            <button
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => run(pending, { payMethod, payRef: payRef.trim() })}
            >
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}
              บันทึกการจ่ายเงิน
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function toneOf(key) {
  if (key === 'approve' || key === 'pay') return 'btn-primary';
  if (key === 'reject' || key === 'cancel') return 'btn-danger';
  return 'btn-secondary';
}
