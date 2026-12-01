'use client';

import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { CircleCheck, IdCard, LoaderCircle, X } from 'lucide-react';
import { uploadToTarget } from '@/lib/upload-client';

/**
 * แนบสำเนาบัตรประชาชนของผู้รับเงิน (บุคคลธรรมดา) — ไฟล์เดียว ไม่บังคับ
 *
 * ใช้ในช่อง idCardSlot ของ PaymentEvidenceFields ทั้งใบเบิกจ่ายและบิลเคลียร์เงินทดรอง
 * เดิมช่องนี้ขึ้นว่า "แนบได้หลังบันทึกรายการ" แต่ไม่มีที่ให้แนบจริง สำเนาบัตรจึงไม่เคยถูกแนบ
 * แล้วฝ่ายบัญชีต้องตามขอทีหลังตอนทำ ภ.ง.ด.3
 *
 * บังคับเฉพาะเลขบัตร (ตรวจใน validateClaim / validateItem) — สำเนาบัตรแนบเมื่อมี
 *
 * @param {{key: string|null, name?: string|null}} value
 * @param {(next: {key: string|null, name: string|null}) => void} onChange
 * @param {string} [companyId] บริษัทเจ้าของเอกสาร — ไฟล์เก็บใต้บริษัทนั้น
 */
export default function IdCardUpload({ value, onChange, companyId = null, disabled = false }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);

  async function pick(file) {
    if (!file) return;
    setBusy(true);
    try {
      const res = await fetch('/api/files/target', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          contentType: file.type,
          category: 'receipt',
          ...(companyId ? { companyId } : {}),
        }),
      });
      const target = await res.json();
      if (!res.ok) {
        toast.error(target.error ?? 'ขอปลายทางอัปโหลดไม่สำเร็จ');
        return;
      }
      if (target.maxSizeMb && file.size > target.maxSizeMb * 1024 * 1024) {
        toast.error(`ไฟล์ใหญ่เกิน ${target.maxSizeMb} MB`);
        return;
      }
      const put = await uploadToTarget(file, target);
      if (!put.ok) {
        toast.error(put.error ?? 'อัปโหลดสำเนาบัตรไม่สำเร็จ');
        return;
      }
      onChange({ key: target.key, name: file.name });
    } catch {
      toast.error('อัปโหลดสำเนาบัตรไม่สำเร็จ');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  if (value?.key) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm">
        <CircleCheck size={15} className="text-[var(--color-ok)] shrink-0" />
        <span className="truncate flex-1">{value.name || 'แนบสำเนาบัตรแล้ว'}</span>
        <button
          type="button"
          className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
          onClick={() => onChange({ key: null, name: null })}
          disabled={disabled}
          aria-label="เอาสำเนาบัตรออก"
        >
          <X size={14} />
        </button>
      </div>
    );
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        className="hidden"
        accept="image/*,application/pdf"
        onChange={(e) => pick(e.target.files?.[0])}
      />
      <button
        type="button"
        className="btn btn-secondary w-full"
        onClick={() => input.current?.click()}
        disabled={busy || disabled}
      >
        {busy ? <LoaderCircle size={15} className="animate-spin" /> : <IdCard size={15} />}
        {busy ? 'กำลังอัปโหลด…' : 'แนบสำเนาบัตรประชาชน (ถ้ามี)'}
      </button>
      <p className="hint">ไม่บังคับ — ใช้ประกอบ ภ.ง.ด.3 · รูปถ่ายหรือ PDF</p>
    </>
  );
}
