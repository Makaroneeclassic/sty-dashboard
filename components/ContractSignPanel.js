'use client';

import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { LoaderCircle, PenLine } from 'lucide-react';
import SignaturePad from '@/components/SignaturePad';

/**
 * ช่องเซ็นสัญญา — ใช้ทั้งหน้าลิงก์ (ไม่ล็อกอิน) และการเซ็นบนเครื่องพนักงานหน้างาน
 *
 * ผู้เรียกส่ง `submit({ signerName, signature, signerNote })` มา (คนละ endpoint)
 * ปุ่มเซ็นกดได้เมื่อติ๊กยอมรับ + กรอกชื่อ + มีลายเซ็นในกรอบ
 */
export default function ContractSignPanel({
  defaultName = '',
  signerLabel = 'ผู้เซ็น',
  confirmText,
  submit,
  onDone,
  submitLabel = 'ยืนยันและเซ็นเอกสาร',
  // ชื่อมาจากฟอร์มด้านนอก (หน้าลงทะเบียน) — ไม่ต้องกรอกซ้ำในช่องเซ็น
  hideName = false,
  // ยังกดส่งไม่ได้เพราะอะไร (เช่น กรอกข้อมูลไม่ครบ) — แสดงไว้ใต้ปุ่ม ปุ่มยังเห็นอยู่ตลอด
  disabledReason = null,
}) {
  const pad = useRef(null);
  const [typedName, setName] = useState(defaultName);
  const name = hideName ? defaultName : typedName;
  const [note, setNote] = useState('');
  const [agree, setAgree] = useState(false);
  const [hasInk, setHasInk] = useState(false);
  const [busy, setBusy] = useState(false);

  async function sign() {
    if (disabledReason) return toast.error(disabledReason);
    if (!agree) return toast.error('กรุณาติ๊กยืนยันว่าได้อ่านเอกสารแล้ว');
    if (name.trim().length < 2) return toast.error('กรุณากรอกชื่อ-นามสกุล');
    if (!pad.current || pad.current.isEmpty()) return toast.error('กรุณาเซ็นชื่อในกรอบ');
    setBusy(true);
    try {
      await submit({ signerName: name.trim(), signature: pad.current.toDataURL(), signerNote: note.trim() });
      toast.success('เซ็นเรียบร้อยแล้ว');
      onDone?.();
    } catch (e) {
      toast.error(e.message ?? 'บันทึกไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card no-print">
      <div className="card-body space-y-3">
        <p className="font-semibold flex items-center gap-2">
          <PenLine size={16} /> ลงลายมือชื่อ — {signerLabel}
        </p>
        {hideName ? (
          <p className="text-sm">
            ผู้เซ็น: <strong>{name || '— กรอกชื่อด้านบน —'}</strong>
          </p>
        ) : (
          <div className="field mb-0">
            <label className="label">ชื่อ-นามสกุลผู้เซ็น</label>
            <input className="input" value={typedName} onChange={(e) => setName(e.target.value)} />
          </div>
        )}
        <div>
          <p className="label mb-1">เซ็นชื่อในกรอบ</p>
          <SignaturePad ref={pad} onChange={(v) => setHasInk(Boolean(v))} />
        </div>
        <div className="field mb-0">
          <label className="label">หมายเหตุ (ถ้ามี)</label>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>{confirmText ?? 'ข้าพเจ้าได้อ่านและเข้าใจข้อความในเอกสารนี้ทั้งหมดแล้ว และตกลงตามเงื่อนไขข้างต้น'}</span>
        </label>
        <button type="button" className="btn btn-primary w-full" onClick={sign} disabled={busy}>
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : null} {submitLabel}
        </button>
        {disabledReason ? (
          <p className="text-xs text-[var(--color-warn)] text-center">{disabledReason}</p>
        ) : !hasInk || !agree ? (
          <p className="text-xs text-[var(--color-ink-muted)] text-center">เซ็นชื่อในกรอบ และติ๊กยืนยันก่อนกดส่ง</p>
        ) : null}
      </div>
    </div>
  );
}
