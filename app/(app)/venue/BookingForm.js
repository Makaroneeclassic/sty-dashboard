'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Plus, LoaderCircle, CalendarClock, CircleCheck, TriangleAlert, X } from 'lucide-react';
import { BOOKING_TYPE_LABEL, quoteBooking, validateBooking } from '@/lib/venue';
import { formatBaht, toISODate } from '@/lib/thai';

/**
 * ฟอร์มจองสถานที่ พร้อมตรวจวันว่างสด ๆ
 *
 * ทันทีที่เลือกสถานที่และวันที่ ระบบจะดึงคิวของวันนั้นมาแสดง ผู้ใช้เห็นว่าช่วงไหนว่าง
 * ก่อนจะกรอกเวลา — ดีกว่าปล่อยให้กรอกจนครบแล้วค่อยเจอ 409 ตอนกดบันทึก
 *
 * ราคาถูกคิดด้วย quoteBooking() ตัวเดียวกับที่ API ใช้ ตัวเลขที่เห็นตอนจองจึงตรงกับ
 * ที่บันทึกลงฐานข้อมูล เว้นแต่ผู้ใช้พิมพ์ราคาที่ตกลงกับลูกค้าทับเอง
 */
export default function BookingForm({ venues }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [availability, setAvailability] = useState(null);
  const [checking, setChecking] = useState(false);
  // 'quotation' = ตั้งต้นจากใบเสนอราคาที่ลูกค้ายืนยันแล้ว · 'manual' = จองเองหน้างาน
  const [source, setSource] = useState('quotation');
  const [quotations, setQuotations] = useState(null);
  const [quotationId, setQuotationId] = useState('');
  const [form, setForm] = useState({
    venueId: venues[0]?.id ?? '',
    customerName: '',
    customerPhone: '',
    bookingType: 'private_party',
    date: toISODate(new Date()),
    startTime: '09:00',
    endTime: '17:00',
    guestCount: '',
    quotedAmount: '',
    depositAmount: '',
    status: 'tentative',
    notes: '',
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const venue = venues.find((v) => v.id === form.venueId);
  const quotation = (quotations ?? []).find((q) => q.id === quotationId) ?? null;

  // โหลดใบเสนอราคาที่ยืนยันแล้วครั้งเดียวตอนเปิดฟอร์ม
  useEffect(() => {
    if (!open || quotations) return;
    fetch('/api/sales/confirmed?module=venue')
      .then((r) => r.json())
      .then((d) => setQuotations(d.quotations ?? []))
      .catch(() => setQuotations([]));
  }, [open, quotations]);

  /** ยกข้อมูลลูกค้าและยอดเงินจากใบเสนอราคามาเป็นค่าตั้งต้น */
  function pickQuotation(id) {
    setQuotationId(id);
    const doc = (quotations ?? []).find((q) => q.id === id);
    if (!doc) return;
    setForm((f) => ({
      ...f,
      customerName: doc.customerName ?? f.customerName,
      customerPhone: doc.customerPhone ?? f.customerPhone,
      quotedAmount: String(doc.grandTotal ?? ''),
      depositAmount: doc.depositAmount ? String(doc.depositAmount) : f.depositAmount,
      // ลูกค้ายืนยันใบเสนอราคาแล้ว การจองจึงไม่ใช่การกันคิวชั่วคราวอีกต่อไป
      status: 'confirmed',
      notes: f.notes || (doc.items ?? []).map((i) => `${i.name} × ${i.quantity}`).join(' · '),
    }));
  }

  // ดึงคิวของวันที่เลือกทุกครั้งที่เปลี่ยนสถานที่หรือวัน
  useEffect(() => {
    if (!open || !form.venueId || !form.date) return;
    let cancelled = false;

    setChecking(true);
    fetch(`/api/venue/availability?venueId=${form.venueId}&date=${form.date}`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setAvailability(d.error ? null : d);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, form.venueId, form.date]);

  const startAt = `${form.date}T${form.startTime}`;
  const endAt = `${form.date}T${form.endTime}`;
  const quote = venue
    ? quoteBooking({ startAt, endAt, hourlyRate: venue.hourlyRate, dailyRate: venue.dailyRate })
    : null;

  // เตือนตั้งแต่ตอนกรอกว่าเวลาที่เลือกชนกับใคร
  const clashes = (availability?.bookings ?? []).filter(
    (b) => new Date(startAt) < new Date(b.endAt) && new Date(b.startAt) < new Date(endAt)
  );

  async function submit(event) {
    event.preventDefault();
    const payload = {
      kind: 'booking',
      ...form,
      startAt,
      endAt,
      quotationId: source === 'quotation' ? quotationId || null : null,
    };

    if (source === 'quotation' && !quotationId) {
      toast.error('กรุณาเลือกใบเสนอราคา หรือเปลี่ยนไปโหมดจองเอง');
      return;
    }

    const invalid = validateBooking(payload);
    if (invalid) {
      toast.error(invalid);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/venue', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกการจองไม่สำเร็จ');
        return;
      }
      toast.success(`จอง ${venue?.name} เรียบร้อย`);
      setOpen(false);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  if (venues.length === 0) return null;

  if (!open) {
    return (
      <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
        <Plus size={15} /> จองสถานที่
      </button>
    );
  }

  // เปิดเป็นหน้าต่างกลางจอ ไม่ใช่การ์ดในแถบหัวเรื่อง — ฟอร์มนี้ยาวเกินกว่าจะยัดลง
  // ช่องปุ่มด้านขวาของหัวเรื่องได้ ช่องกรอกจะถูกบีบจนกรอกไม่ถนัด
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setOpen(false)}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl text-start"
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <h3 className="font-semibold flex items-center gap-2">
            <CalendarClock size={16} /> จองสถานที่
          </h3>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setOpen(false)} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
        {/* ---- ที่มาของงาน ---- */}
        <div className="rounded-lg border border-[var(--color-line)] p-3 space-y-3">
          <div className="flex flex-wrap gap-2">
            {[
              { key: 'quotation', label: 'จากใบเสนอราคา' },
              { key: 'manual', label: 'จองเอง (ไม่มีใบเสนอราคา)' },
            ].map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={`btn btn-sm ${source === opt.key ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => {
                  setSource(opt.key);
                  if (opt.key === 'manual') setQuotationId('');
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {source === 'quotation' ? (
            <Field
              label="ใบเสนอราคาที่ลูกค้ายืนยันแล้ว"
              required
              hint={
                quotation
                  ? `${quotation.customerName} · ${formatBaht(quotation.grandTotal)}${
                      quotation.depositAmount ? ` · มัดจำ ${formatBaht(quotation.depositAmount)}` : ''
                    }`
                  : 'เห็นเฉพาะใบของสายสถานที่ให้เช่า (และใบที่ยังไม่ระบุธุรกิจ) ที่ยืนยันแล้ว'
              }
            >
              <select className="select" value={quotationId} onChange={(e) => pickQuotation(e.target.value)}>
                <option value="">
                  {quotations === null ? 'กำลังโหลด…' : 'เลือกใบเสนอราคา'}
                </option>
                {(quotations ?? []).map((q) => (
                  <option key={q.id} value={q.id} disabled={q.used}>
                    {q.docNumber} · {q.customerName} · {formatBaht(q.grandTotal, { decimals: 0 })}
                    {q.businessLine ? '' : ' · ยังไม่ระบุธุรกิจ'}
                    {q.used ? ' (จองไปแล้ว)' : ''}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          {source === 'quotation' && quotations?.length === 0 ? (
            <p className="hint">
              ยังไม่มีใบเสนอราคาที่ยืนยันแล้วในบริษัทนี้ — ออกใบที่ /sales/quotations แล้วกดยืนยันก่อน
              หรือเลือกโหมดจองเอง
            </p>
          ) : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="สถานที่" required>
            <select className="select" value={form.venueId} onChange={set('venueId')}>
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                  {v.capacity ? ` (จุ ${v.capacity} คน)` : ''}
                </option>
              ))}
            </select>
          </Field>

          <Field label="ประเภทงาน">
            <select className="select" value={form.bookingType} onChange={set('bookingType')}>
              {Object.entries(BOOKING_TYPE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>

          <Field label="ชื่อลูกค้า" required>
            <input className="input" value={form.customerName} onChange={set('customerName')} required />
          </Field>

          <Field label="เบอร์ติดต่อ">
            <input className="input" placeholder="08x-xxx-xxxx" value={form.customerPhone} onChange={set('customerPhone')} />
          </Field>

          <Field label="วันที่" required>
            <input type="date" className="input" value={form.date} onChange={set('date')} required />
          </Field>

          <Field label="จำนวนแขก" hint={venue?.capacity ? `สถานที่นี้รับได้ ${venue.capacity} คน` : undefined}>
            <input
              type="number"
              min="0"
              className="input tnum text-end"
              value={form.guestCount}
              onChange={set('guestCount')}
            />
          </Field>

          <Field label="เวลาเริ่ม" required>
            <input type="time" className="input" value={form.startTime} onChange={set('startTime')} required />
          </Field>

          <Field label="เวลาสิ้นสุด" required>
            <input type="time" className="input" value={form.endTime} onChange={set('endTime')} required />
          </Field>
        </div>

        {/* ---- คิวของวันนั้น ---- */}
        <div className="rounded-lg bg-[var(--color-surface-muted)] px-3 py-2.5 text-sm">
          {checking ? (
            <p className="flex items-center gap-2 text-[var(--color-ink-muted)]">
              <LoaderCircle size={14} className="animate-spin" /> กำลังตรวจวันว่าง…
            </p>
          ) : clashes.length > 0 ? (
            <p className="flex items-start gap-2 text-[var(--color-danger)]">
              <TriangleAlert size={15} className="shrink-0 mt-0.5" />
              <span>
                <strong>ช่วงเวลานี้ชนกับการจองอื่น</strong>
                <span className="block text-[var(--color-ink-soft)]">
                  {clashes.map((b) => `${b.customerName} ${time(b.startAt)}–${time(b.endAt)}`).join(' · ')}
                </span>
              </span>
            </p>
          ) : availability?.bookings?.length > 0 ? (
            <p className="flex items-start gap-2">
              <CircleCheck size={15} className="shrink-0 mt-0.5 text-[var(--color-ok)]" />
              <span>
                <strong>ช่วงเวลานี้ว่าง</strong>
                <span className="block text-[var(--color-ink-soft)]">
                  วันนี้มีจองแล้ว: {availability.bookings.map((b) => `${time(b.startAt)}–${time(b.endAt)}`).join(' · ')}
                </span>
              </span>
            </p>
          ) : (
            <p className="flex items-center gap-2 text-[var(--color-ok)]">
              <CircleCheck size={15} /> วันนี้ยังไม่มีใครจอง ว่างทั้งวัน
            </p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="ราคาที่เสนอลูกค้า"
            hint={quote?.amount ? `ระบบคิดให้ ${formatBaht(quote.amount)} (${quote.basis})` : 'ยังไม่ได้ตั้งราคาสถานที่นี้'}
          >
            <input
              type="number"
              min="0"
              step="0.01"
              className="input tnum text-end"
              placeholder={quote?.amount ? String(quote.amount) : '0.00'}
              value={form.quotedAmount}
              onChange={set('quotedAmount')}
            />
          </Field>

          <Field label="เงินมัดจำ">
            <input
              type="number"
              min="0"
              step="0.01"
              className="input tnum text-end"
              value={form.depositAmount}
              onChange={set('depositAmount')}
            />
          </Field>

          <Field label="สถานะการจอง" hint="จองชั่วคราวก็กันคิวแล้ว ลูกค้าเจ้าอื่นจองทับไม่ได้">
            <select className="select" value={form.status} onChange={set('status')}>
              <option value="tentative">จองชั่วคราว (ยังไม่วางมัดจำ)</option>
              <option value="confirmed">ยืนยันแล้ว</option>
            </select>
          </Field>

          <Field label="หมายเหตุ">
            <input className="input" value={form.notes} onChange={set('notes')} />
          </Field>
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
            ยกเลิก
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || clashes.length > 0}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
            บันทึกการจอง
          </button>
        </div>
        </div>
      </form>
    </div>
  );
}

function time(value) {
  const d = new Date(value);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function Field({ label, hint, required, children }) {
  return (
    <div className="field">
      <label className="label">
        {label} {required ? <span className="text-[var(--color-danger)]">*</span> : null}
      </label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}
