'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { CheckCircle2, LoaderCircle, PenLine } from 'lucide-react';
import SignaturePad from '@/components/SignaturePad';
import { formatBaht, formatDateTimeTh } from '@/lib/thai';

/**
 * แผงเซ็นอนุมัติสำหรับผู้บริหาร
 *
 * เติมชื่อและตำแหน่งจาก "ผู้มีอำนาจลงนาม" ที่ตั้งไว้ในข้อมูลบริษัทให้ล่วงหน้า
 * เพราะเกือบทุกครั้งคนเซ็นก็คือคนนั้น — แต่แก้ได้ เผื่อวันที่รองกรรมการเซ็นแทน
 * ชื่อที่บันทึกจึงเป็นชื่อคนที่กดเซ็นจริง ไม่ใช่ชื่อที่ตั้งค่าไว้เฉย ๆ
 */
export default function SignPanel({
  token,
  docNumber,
  // ลิงก์นี้ใช้กับทั้งใบเสนอราคาและใบแจ้งหนี้ — คำเรียกเอกสารจึงต้องเปลี่ยนตามชนิด
  docType = 'quotation',
  customerName,
  amount,
  signedAt,
  signerName,
  defaultSignerName = '',
  defaultSignerPosition = '',
}) {
  const router = useRouter();
  const padRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [hasInk, setHasInk] = useState(false);
  const [form, setForm] = useState({
    signerName: defaultSignerName,
    signerPosition: defaultSignerPosition,
    note: '',
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  if (signedAt) {
    return (
      <div className="card mt-5 border-[var(--color-ok)]/40">
        <div className="card-body flex items-start gap-3">
          <CheckCircle2 size={20} className="text-[var(--color-ok)] shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">ลงนามเรียบร้อยแล้ว</p>
            <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
              {signerName} · {formatDateTimeTh(signedAt)}
            </p>
            <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
              ลายเซ็นปรากฏบนเอกสารด้านบนแล้ว — ลิงก์นี้ใช้เซ็นซ้ำไม่ได้
            </p>
          </div>
        </div>
      </div>
    );
  }

  async function submit(event) {
    event.preventDefault();

    if (form.signerName.trim().length < 2) {
      toast.error('กรุณากรอกชื่อ–นามสกุลผู้ลงนาม');
      return;
    }
    const signature = padRef.current?.toDataURL();
    if (!signature) {
      toast.error('กรุณาเซ็นชื่อในกรอบก่อนกดยืนยัน');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/public/approval/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          signerName: form.signerName.trim(),
          signerPosition: form.signerPosition.trim(),
          note: form.note.trim(),
          signature,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกลายเซ็นไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'บันทึกลายเซ็นแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card mt-5">
      <div className="card-header">
        <h2 className="card-title flex items-center gap-2">
          <PenLine size={16} /> ลงนามอนุมัติ
        </h2>
      </div>

      <div className="card-body space-y-4">
        <p className="text-sm text-[var(--color-ink-soft)]">
          {docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสนอราคา'}{' '}
          <span className="font-medium tnum">{docNumber}</span> ให้ {customerName} ยอดสุทธิ{' '}
          <span className="font-medium tnum">{formatBaht(amount)}</span>
          <span className="block mt-1 text-xs text-[var(--color-ink-muted)]">
            กรุณาตรวจเอกสารด้านบนให้ครบก่อนลงนาม — ลายเซ็นจะไปอยู่ในช่อง
            &ldquo;ผู้มีอำนาจลงนาม&rdquo; ของเอกสารใบนี้
          </span>
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="field mb-0">
            <label className="label" htmlFor="sign-name">
              ชื่อ–นามสกุลผู้ลงนาม <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              id="sign-name"
              className="input"
              value={form.signerName}
              onChange={set('signerName')}
              disabled={busy}
              autoComplete="name"
            />
          </div>

          <div className="field mb-0">
            <label className="label" htmlFor="sign-pos">
              ตำแหน่ง
            </label>
            <input
              id="sign-pos"
              className="input"
              value={form.signerPosition}
              onChange={set('signerPosition')}
              disabled={busy}
              placeholder="เช่น กรรมการผู้จัดการ"
            />
          </div>
        </div>

        <div className="field mb-0">
          <label className="label">
            ลายเซ็น <span className="text-[var(--color-danger)]">*</span>
          </label>
          <SignaturePad ref={padRef} onChange={setHasInk} disabled={busy} />
        </div>

        <div className="field mb-0">
          <label className="label" htmlFor="sign-note">
            หมายเหตุ (ถ้ามี)
          </label>
          <input
            id="sign-note"
            className="input"
            value={form.note}
            onChange={set('note')}
            disabled={busy}
            placeholder="เช่น อนุมัติโดยมีเงื่อนไขให้เก็บมัดจำก่อนเริ่มงาน"
          />
        </div>

        <button type="submit" className="btn btn-primary w-full" disabled={busy || !hasInk}>
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
          ยืนยันลงนาม
        </button>

        <p className="text-xs text-[var(--color-ink-muted)] text-center">
          ระบบบันทึกชื่อ เวลา และหมายเลข IP ของผู้ลงนามไว้เป็นหลักฐาน · ลิงก์นี้เซ็นได้ครั้งเดียว
        </p>
      </div>
    </form>
  );
}
