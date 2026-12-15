'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import * as Icons from 'lucide-react';
import { LoaderCircle, Paperclip, Plus, Trash2, X } from 'lucide-react';
import { Card } from '@/components/ui';
import { formatBaht, formatDateTimeTh, toISODate } from '@/lib/thai';
import { PAYMENT_KINDS, PAYMENT_METHODS, paymentSummary, suggestNextPayment } from '@/lib/sales-timeline';
import { uploadToTarget } from '@/lib/upload-client';
import SlipViewer from '@/components/SlipViewer';

const TONE_CLASS = {
  ok: 'bg-[var(--color-ok-soft)] text-[var(--color-ok)]',
  info: 'bg-[var(--color-info-soft)] text-[var(--color-info)]',
  brand: 'bg-[var(--color-brand-soft)] text-[var(--color-brand)]',
  danger: 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]',
  neutral: 'bg-[var(--color-surface-muted)] text-[var(--color-ink-soft)]',
};

/**
 * ไทม์ไลน์และการรับชำระเงินของเอกสารขาย
 *
 * รวมสองเรื่องไว้ในการ์ดเดียวเพราะเป็นเรื่องเดียวกันในมุมผู้ใช้ — "งานนี้ไปถึงไหนแล้ว
 * และเก็บเงินได้เท่าไร" การแยกเป็นสองการ์ดทำให้ต้องกวาดตาไปมาเพื่อประกอบเรื่อง
 *
 * ปุ่ม 50% / ยอดคงเหลือ มีให้กดเพราะเป็นสองยอดที่ใช้จริงแทบทุกครั้ง —
 * คนบันทึกจะได้ไม่ต้องกดเครื่องคิดเลขแล้วพิมพ์เลขที่อาจพิมพ์ผิด
 */
export default function PaymentPanel({
  document: doc,
  payments: initial,
  timeline,
  canIssue,
  inheritedFrom,
  canDeleteRecords = false,
}) {
  const router = useRouter();
  const fileInput = useRef(null);
  const [payments, setPayments] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [form, setForm] = useState(() => emptyForm(doc, initial));
  const [slip, setSlip] = useState(null);

  const summary = paymentSummary(doc.netPayable, payments);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  function openForm() {
    setForm(emptyForm(doc, payments));
    setOpen(true);
  }

  async function attachSlip(file) {
    if (!file) return;
    setUploading(true);
    try {
      const targetRes = await fetch('/api/files/target', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ filename: file.name, contentType: file.type, category: 'receipt' }),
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

      // ยิงตรงไป R2 ก่อน ถ้าไม่ได้ (บัคเก็ตยังไม่ได้ตั้ง CORS) จะส่งผ่านเซิร์ฟเวอร์ให้เอง
      const result = await uploadToTarget(file, target);
      if (!result.ok) {
        toast.error(result.error ?? 'อัปโหลดสลิปไม่สำเร็จ');
        return;
      }
      setForm((f) => ({ ...f, slipKey: result.key, slipName: file.name }));
      toast.success('แนบสลิปแล้ว');
    } catch {
      toast.error('อัปโหลดสลิปไม่สำเร็จ');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/sales/${doc.id}/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...form, amount: Number(form.amount) }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกการรับเงินไม่สำเร็จ');
        return;
      }

      setPayments((prev) => [...prev, data.payment]);
      setOpen(false);

      if (data.issued) {
        toast.success(`รับครบแล้ว — ออก ${data.issued.docNumber} ให้อัตโนมัติ`);
        router.push(`/sales/${data.issued.id}`);
      } else if (data.nextStep) {
        // ร้านที่ออกบิลที่ POS: รับเงินครบที่ใบเสนอราคาแล้ว ต้องไปเปิดบิลใน POS ให้ตัดสต็อก
        toast.success('รับเงินครบแล้ว — ไปเปิดบิลใน POS ต่อ (หักเงินที่รับไว้ให้อัตโนมัติ)', { duration: 6000 });
        router.push(data.nextStep);
      } else {
        toast.success(`บันทึกรับเงิน ${formatBaht(Number(form.amount))} แล้ว`);
      }
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  async function remove(payment) {
    if (!confirm(`ลบรายการรับเงิน ${formatBaht(Number(payment.amount))} ออก?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/sales/${doc.id}/payments?paymentId=${payment.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ลบไม่สำเร็จ');
        return;
      }
      setPayments((prev) => prev.filter((p) => p.id !== payment.id));
      toast.success('ลบรายการแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  // เอกสารที่ยืมบันทึกรับเงินมาจากใบต้นทาง แก้ที่นี่ไม่ได้ — ต้องไปแก้ที่ใบนั้น
  // ไม่งั้นจะมีบันทึกเงินก้อนเดียวกันสองที่แล้วยอดไม่ตรงกัน
  const readOnly = Boolean(inheritedFrom);
  const showAdd = canIssue && !readOnly && doc.status !== 'cancelled' && !summary.fullyPaid;

  /**
   * ลบรายการรับเงินได้ไหม
   *
   * ปกติทำได้เฉพาะบนใบที่ยังไม่ยกเลิก — ใบที่ยกเลิกแล้วไม่ควรมีใครมาขยับตัวเลข
   * แต่เจ้าของระบบต้องทำได้ เพราะใบที่ "รับเงินมาแล้ว" ถูกล็อกไม่ให้ลบทิ้ง
   * (ดู lib/record-delete.js) ถ้าถอนยอดออกไม่ได้เลย ใบที่ออกผิดแล้วยกเลิกไปแล้ว
   * ก็จะค้างอยู่ในระบบตลอดไปโดยไม่มีทางเอาออก
   */
  const canRemovePayment = !readOnly && (canDeleteRecords || (canIssue && doc.status !== 'cancelled'));

  return (
    <Card
      title="ไทม์ไลน์และการรับชำระ"
      className="mt-5"
      action={
        showAdd ? (
          <button className="btn btn-primary btn-sm" onClick={openForm}>
            <Plus size={14} /> บันทึกรับเงิน
          </button>
        ) : null
      }
    >
      {/* ---- แถบความคืบหน้าการเก็บเงิน ---- */}
      <div className="mb-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <span className="tnum">
            เก็บแล้ว <span className="font-semibold">{formatBaht(summary.paid)}</span> จาก{' '}
            {formatBaht(summary.total)}
          </span>
          <span className={`tnum ${summary.fullyPaid ? 'text-[var(--color-ok)]' : 'text-[var(--color-warn)]'}`}>
            {summary.fullyPaid ? 'ชำระครบแล้ว' : `คงเหลือ ${formatBaht(summary.outstanding)}`}
          </span>
        </div>
        <div className="mt-1.5 h-2 rounded-full bg-[var(--color-line)] overflow-hidden">
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${summary.percent}%`,
              background: summary.fullyPaid ? 'var(--color-ok)' : 'var(--color-brand)',
            }}
          />
        </div>

        {readOnly ? (
          <p className="mt-1.5 text-xs text-[var(--color-ink-muted)]">
            บันทึกการรับเงินอยู่ที่ใบเสนอราคาต้นทาง{' '}
            <a href={`/sales/${inheritedFrom.id}`} className="text-[var(--color-brand)] hover:underline">
              {inheritedFrom.docNumber}
            </a>{' '}
            — แก้ไขได้ที่ใบนั้น เพื่อให้เงินก้อนเดียวมีบันทึกเดียว
          </p>
        ) : null}
      </div>

      {/* ---- ฟอร์มรับเงิน ---- */}
      {open ? (
        <form onSubmit={submit} className="rounded-xl border border-[var(--color-line)] p-3 mb-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">บันทึกรับเงิน</p>
            <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setOpen(false)} aria-label="ปิด">
              <X size={15} />
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { label: 'มัดจำ 50%', amount: round2(summary.total / 2), kind: 'deposit', percent: 50 },
              { label: 'มัดจำ 30%', amount: round2(summary.total * 0.3), kind: 'deposit', percent: 30 },
              // ยังไม่เคยรับเงิน = ลูกค้าจ่ายครบทั้งใบครั้งเดียว · เคยรับแล้ว = ยอดที่เหลือ
              payments.length === 0
                ? { label: `ชำระยอดเต็ม ${formatBaht(summary.outstanding, { decimals: 0 })}`, amount: summary.outstanding, kind: 'full', percent: null }
                : { label: `ยอดคงเหลือ ${formatBaht(summary.outstanding, { decimals: 0 })}`, amount: summary.outstanding, kind: 'balance', percent: null },
            ]
              .filter((preset) => preset.amount > 0 && preset.amount <= summary.outstanding + 0.01)
              .map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className="badge badge-neutral cursor-pointer"
                  onClick={() =>
                    setForm((f) => ({ ...f, amount: String(preset.amount), kind: preset.kind, percent: preset.percent ?? '' }))
                  }
                >
                  {preset.label}
                </button>
              ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="จำนวนเงิน" required>
              <input
                type="number"
                min="0"
                step="0.01"
                className="input tnum text-end"
                value={form.amount}
                onChange={set('amount')}
                required
              />
            </Field>
            <Field label="ประเภท">
              <select className="select" value={form.kind} onChange={set('kind')}>
                {Object.entries(PAYMENT_KINDS).map(([key, k]) => (
                  <option key={key} value={key}>
                    {k.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="ช่องทาง">
              <select className="select" value={form.method} onChange={set('method')}>
                <option value="">ไม่ระบุ</option>
                {Object.entries(PAYMENT_METHODS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="วันที่รับ">
              <input type="date" className="input" value={form.paidAt} onChange={set('paidAt')} />
            </Field>

            <Field label="เลขอ้างอิง" className="sm:col-span-2">
              <input className="input" placeholder="เลขที่รายการโอน" value={form.reference} onChange={set('reference')} />
            </Field>
            <Field label="หมายเหตุ" className="sm:col-span-2">
              <input className="input" value={form.note} onChange={set('note')} />
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => fileInput.current?.click()}
                disabled={uploading}
              >
                {uploading ? <LoaderCircle size={14} className="animate-spin" /> : <Paperclip size={14} />}
                แนบสลิป
              </button>
              {form.slipName ? (
                <span className="text-xs text-[var(--color-ok)]">✓ {form.slipName}</span>
              ) : null}
              <input
                ref={fileInput}
                type="file"
                accept="image/*,application/pdf"
                hidden
                onChange={(e) => attachSlip(e.target.files?.[0])}
              />
            </span>

            <span className="flex gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
                ยกเลิก
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy || uploading || !form.amount}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก
              </button>
            </span>
          </div>

          {Number(form.amount) >= summary.outstanding - 0.01 && doc.docType === 'quotation' ? (
            <p className="text-xs text-[var(--color-ok)]">
              ยอดนี้ทำให้เก็บครบ — ระบบจะออกใบเสร็จ/ใบกำกับภาษีให้อัตโนมัติหลังบันทึก
            </p>
          ) : null}
        </form>
      ) : null}

      {/* ---- ไทม์ไลน์ ---- */}
      <ol className="relative space-y-4 ms-1">
        {timeline.map((event, index) => {
          const Icon = Icons[event.icon] ?? Icons.Circle;
          const payment = payments.find((p) => `payment-${p.id}` === event.key);
          return (
            <li key={event.key} className="flex gap-3">
              <span className="flex flex-col items-center">
                <span className={`w-8 h-8 rounded-full grid place-items-center shrink-0 ${TONE_CLASS[event.tone] ?? TONE_CLASS.neutral}`}>
                  <Icon size={15} />
                </span>
                {index < timeline.length - 1 ? (
                  <span className="w-px flex-1 bg-[var(--color-line)] mt-1" />
                ) : null}
              </span>

              <span className="min-w-0 flex-1 pb-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-medium">{event.title}</span>
                  {event.amount != null ? (
                    <span className="text-sm font-semibold tnum">{formatBaht(event.amount)}</span>
                  ) : null}
                  <span className="text-xs text-[var(--color-ink-muted)]">{formatDateTimeTh(event.at)}</span>
                </span>

                {event.detail ? (
                  <span className="block text-xs text-[var(--color-ink-soft)]">{event.detail}</span>
                ) : null}

                <span className="flex flex-wrap items-center gap-2 mt-0.5">
                  {event.slipKey ? (
                    <button
                      type="button"
                      className="text-xs text-[var(--color-brand)] hover:underline"
                      onClick={() =>
                        setSlip({
                          href: `/api/files/${event.slipKey.split('/').map(encodeURIComponent).join('/')}`,
                          name: event.slipName ?? '',
                        })
                      }
                    >
                      ดูสลิป{event.slipName ? ` (${event.slipName})` : ''}
                    </button>
                  ) : null}
                  {event.href ? (
                    <a href={event.href} className="text-xs text-[var(--color-brand)] hover:underline">
                      เปิดเอกสาร
                    </a>
                  ) : null}
                  {payment && canRemovePayment ? (
                    <button
                      className="text-xs text-[var(--color-ink-muted)] hover:text-[var(--color-danger)] inline-flex items-center gap-1"
                      onClick={() => remove(payment)}
                      disabled={busy}
                    >
                      <Trash2 size={11} /> ลบรายการนี้
                    </button>
                  ) : null}
                </span>
              </span>
            </li>
          );
        })}
      </ol>

      {slip ? <SlipViewer href={slip.href} name={slip.name} onClose={() => setSlip(null)} /> : null}
    </Card>
  );
}

function emptyForm(doc, payments) {
  const next = suggestNextPayment(doc, payments);
  return {
    amount: next ? String(next.amount) : '',
    kind: next?.kind ?? 'deposit',
    percent: next?.percent ?? '',
    method: 'transfer',
    reference: '',
    note: '',
    slipKey: '',
    slipName: '',
    paidAt: toISODate(new Date()),
  };
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function Field({ label, required, className = '', children }) {
  return (
    <div className={`field mb-0 ${className}`}>
      <label className="label">
        {label} {required ? <span className="text-[var(--color-danger)]">*</span> : null}
      </label>
      {children}
    </div>
  );
}
