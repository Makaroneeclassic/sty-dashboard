'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, Paperclip, CircleCheck, X } from 'lucide-react';
import { uploadToTarget } from '@/lib/upload-client';
import { PURCHASE_FILE_LABEL } from '@/lib/purchase';

/**
 * ปุ่มดำเนินการบนใบขอซื้อ
 *
 * รายการปุ่มมาจาก availableActions() ฝั่งเซิร์ฟเวอร์ ซึ่งอ่านตารางเดียวกับที่ API
 * ใช้ตรวจสิทธิ์ — ปุ่มที่เห็นจึงกดได้จริงเสมอ
 *
 * การกระทำที่ต้องมีเหตุผล (ไม่อนุมัติ / ยกเลิกการอนุมัติ / ยกเลิกใบ) จะเปิดช่อง
 * ให้กรอกก่อน แล้วจึงส่ง — เหตุผลถูกเก็บถาวรในประวัติของใบ
 */
export default function PurchaseActions({ id, companyId = null, actions }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [pending, setPending] = useState(null); // action ที่รอเหตุผล
  const [reason, setReason] = useState('');
  // ไฟล์หลักฐานของขั้นสั่งซื้อ (สลิปโอน) / รับของ (ใบเสร็จ)
  const [file, setFile] = useState(null);
  const [paymentRef, setPaymentRef] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef(null);

  if (!actions?.length) return null;

  async function upload(picked) {
    if (!picked) return;
    setUploading(true);
    try {
      const targetRes = await fetch('/api/files/target', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ filename: picked.name, contentType: picked.type, category: 'receipt', ...(companyId ? { companyId } : {}) }),
      });
      const target = await targetRes.json();
      if (!targetRes.ok) {
        toast.error(target.error ?? 'ขอปลายทางอัปโหลดไม่สำเร็จ');
        return;
      }
      if (target.maxSizeMb && picked.size > target.maxSizeMb * 1024 * 1024) {
        toast.error(`ไฟล์ใหญ่เกิน ${target.maxSizeMb} MB`);
        return;
      }
      const put = await uploadToTarget(picked, target);
      if (!put.ok) {
        toast.error(put.error ?? 'อัปโหลดไม่สำเร็จ');
        return;
      }
      setFile({ key: target.key, name: picked.name });
    } catch {
      toast.error('อัปโหลดไม่สำเร็จ');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function send(actionKey, reasonText, extra = {}) {
    setBusy(actionKey);
    try {
      const res = await fetch(`/api/purchase/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: actionKey, reason: reasonText, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ดำเนินการไม่สำเร็จ');
        return;
      }
      toast.success('บันทึกแล้ว');
      setPending(null);
      setReason('');
      setFile(null);
      setPaymentRef('');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  function trigger(action) {
    if (action.requiresReason || action.requiresFile) {
      setFile(null);
      setPaymentRef('');
      setPending(action);
      setReason('');
      return;
    }
    send(action.key);
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center gap-2 justify-end">
        {actions.map((a) => (
          <button
            key={a.key}
            className={`btn btn-sm ${buttonStyle(a.key)}`}
            onClick={() => trigger(a)}
            disabled={Boolean(busy)}
          >
            {busy === a.key ? <LoaderCircle size={15} className="animate-spin" /> : null}
            {a.label}
          </button>
        ))}
      </div>

      {pending?.requiresFile ? (
        <div className="card w-full sm:w-96 p-3 space-y-2">
          <p className="text-sm font-semibold">{pending.label}</p>
          <label className="label">
            {PURCHASE_FILE_LABEL[pending.requiresFile]} <span className="text-[var(--color-danger)]">*</span>
          </label>
          {file ? (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm">
              <CircleCheck size={15} className="text-[var(--color-ok)] shrink-0" />
              <span className="truncate flex-1">{file.name}</span>
              <button type="button" className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]" onClick={() => setFile(null)} aria-label="เอาไฟล์ออก">
                <X size={14} />
              </button>
            </div>
          ) : (
            <>
              <input ref={fileInput} type="file" className="hidden" accept="image/*,application/pdf" onChange={(e) => upload(e.target.files?.[0])} />
              <button type="button" className="btn btn-secondary w-full" onClick={() => fileInput.current?.click()} disabled={uploading}>
                {uploading ? <LoaderCircle size={15} className="animate-spin" /> : <Paperclip size={15} />}
                {uploading ? 'กำลังอัปโหลด…' : `เลือกไฟล์${PURCHASE_FILE_LABEL[pending.requiresFile]}`}
              </button>
            </>
          )}
          {pending.requiresFile === 'paymentSlip' ? (
            <input className="input" placeholder="เลขอ้างอิงการโอน (ถ้ามี)" value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} />
          ) : null}
          <div className="flex justify-end gap-2">
            <button className="btn btn-ghost btn-sm" onClick={() => setPending(null)}>
              ปิด
            </button>
            <button
              className="btn btn-primary btn-sm"
              disabled={!file || uploading || busy === pending.key}
              onClick={() =>
                send(pending.key, undefined, {
                  fileKey: file.key,
                  fileName: file.name,
                  ...(pending.requiresFile === 'paymentSlip' ? { paymentRef: paymentRef.trim() } : {}),
                })
              }
            >
              {busy === pending.key ? <LoaderCircle size={14} className="animate-spin" /> : null} ยืนยัน
            </button>
          </div>
        </div>
      ) : pending ? (
        <div className="card w-full sm:w-96 p-3 space-y-2">
          <label className="label" htmlFor="pr-reason">
            เหตุผลสำหรับ &ldquo;{pending.label}&rdquo; <span className="text-[var(--color-danger)]">*</span>
          </label>
          <textarea
            id="pr-reason"
            className="textarea min-h-20"
            placeholder={reasonPlaceholder(pending.key)}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <button className="btn btn-ghost btn-sm" onClick={() => setPending(null)}>
              ปิด
            </button>
            <button
              className={`btn btn-sm ${pending.key === 'approve' ? 'btn-primary' : 'btn-danger'}`}
              onClick={() => {
                if (!reason.trim()) {
                  toast.error('กรุณาระบุเหตุผล');
                  return;
                }
                send(pending.key, reason);
              }}
              disabled={busy === pending.key}
            >
              ยืนยัน
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function buttonStyle(key) {
  if (key === 'approve' || key === 'submit') return 'btn-primary';
  if (key === 'reject' || key === 'cancel') return 'btn-secondary';
  if (key === 'revert' || key === 'unorder' || key === 'unreceive') return 'btn-ghost text-[var(--color-danger)]';
  if (key === 'order' || key === 'receive') return 'btn-primary';
  return 'btn-secondary';
}

function reasonPlaceholder(key) {
  return (
    {
      reject: 'เช่น งบประมาณไตรมาสนี้เต็มแล้ว ขอเลื่อนไปไตรมาสหน้า',
      revert: 'เช่น อนุมัติผิดใบ / สเปกเปลี่ยน ต้องพิจารณาใหม่',
      cancel: 'เช่น ผู้ขอแจ้งว่าไม่จำเป็นแล้ว เพราะยืมของจากทีมอื่นได้',
      unorder: 'เช่น กดสั่งซื้อไปก่อนโดยยังไม่ได้แนบสลิป / แนบสลิปผิดใบ',
      unreceive: 'เช่น แนบใบเสร็จผิดใบ / ของที่รับมาไม่ครบ ต้องรอรอบถัดไป',
    }[key] ?? 'ระบุเหตุผล'
  );
}
