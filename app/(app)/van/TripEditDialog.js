'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { FileText, LoaderCircle, X } from 'lucide-react';
import DateTimeField from '@/components/DateTimeField';
import DocumentPeekButton from '@/components/DocumentPeekButton';
import { resolvePlace } from '@/lib/maps';
import { formatBaht, toThaiInputValue } from '@/lib/thai';

/**
 * แก้ไขรายละเอียดทริปที่เปิดไปแล้ว
 *
 * เดิมงานที่บันทึกไปแล้วแก้อะไรไม่ได้เลย — ลูกค้าเลื่อนเวลา เปลี่ยนจุดรับ หรือเพิ่ม
 * คนไปด้วยหนึ่งคน ต้องยกเลิกแล้วเปิดใหม่ ซึ่งทำให้เลขงานขาดและประวัติที่ผูกไว้หลุด
 *
 * ส่งเฉพาะช่องที่แก้จริง (ดู changed()) เพราะฝั่งเซิร์ฟเวอร์ตัดสินจากการมีอยู่ของคีย์
 * ว่าจะแตะฟิลด์นั้นไหม — ส่งทุกช่องทุกครั้งจะกลายเป็นการเขียนทับข้อมูลที่คนอื่น
 * เพิ่งแก้ไปในระหว่างที่หน้าต่างนี้เปิดค้างอยู่
 *
 * เวลาที่เติมลงฟอร์มผ่าน toThaiInputValue() เสมอ ไม่ใช่ toISOString() — ไม่งั้น
 * แค่เปิดฟอร์มแล้วกดบันทึก เวลานัดจะเลื่อนไปเอง 7 ชั่วโมง
 */
export default function TripEditDialog({ open, booking, cars = [], drivers = [], onClose, onSaved }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(() => initial(booking));
  /**
   * เอกสารอ้างอิงที่เลือกไว้
   *
   * งานที่ตอนเปิด "ข้ามไปก่อน" มาผูกเอกสารทีหลังได้ที่นี่ ซึ่งเป็นเส้นทางเดียวที่ทำได้
   * — ตอนเปิดทริปเลือกได้ครั้งเดียวแล้วไม่มีที่ให้แก้อีก
   */
  const [docIds, setDocIds] = useState(() => booking?.documentIds ?? []);
  const [choices, setChoices] = useState(null);

  const jobId = booking?.bookingId ?? booking?.id;
  useEffect(() => {
    if (!open || jobId == null) return;
    // ส่ง jobId ไปด้วย เพื่อให้ใบของทริปนี้เองยังอยู่ในรายการและติ๊กค้างไว้ได้
    fetch(`/api/van/quotations?jobId=${encodeURIComponent(jobId)}`)
      .then((r) => r.json())
      .then((d) => setChoices(d.quotations ?? []))
      .catch(() => setChoices([]));
  }, [open, jobId]);

  if (!open || !booking) return null;

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const base = initial(booking);

  /** ช่องที่ค่าต่างจากตอนเปิดฟอร์ม — คือสิ่งเดียวที่ส่งไปให้เซิร์ฟเวอร์ */
  function changed() {
    const out = {};
    for (const key of Object.keys(base)) {
      if (form[key] !== base[key]) out[key] = form[key];
    }
    return out;
  }

  async function submit(event) {
    event.preventDefault();
    const patch = changed();

    // ส่งชุดเอกสารไปเมื่อมีการเปลี่ยนเท่านั้น — ไม่ส่ง = ไม่แตะของเดิม
    const baseDocs = [...(booking.documentIds ?? [])].sort().join(',');
    if ([...docIds].sort().join(',') !== baseDocs) patch.documentIds = docIds;

    if (Object.keys(patch).length === 0) {
      toast('ยังไม่ได้แก้อะไร');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/van/bookings/${booking.bookingId ?? booking.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'บันทึกการแก้ไขแล้ว');
      onSaved?.();
      onClose();
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <h3 className="font-semibold">แก้ไขรายละเอียดทริป</h3>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={submit} className="p-5 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="ชื่อผู้จอง" required>
              <input className="input" value={form.customerName} onChange={set('customerName')} required />
            </Field>
            <Field label="เบอร์โทร">
              <input className="input" value={form.customerPhone} onChange={set('customerPhone')} />
            </Field>

            <DateTimeField
              id="edit-pickup"
              label="วันเวลารับรถ"
              required
              value={form.pickupAt}
              onChange={(value) => setForm((f) => ({ ...f, pickupAt: value }))}
            />
            <DateTimeField
              id="edit-return"
              label="วันเวลาส่งคืน"
              required
              value={form.returnAt}
              onChange={(value) => setForm((f) => ({ ...f, returnAt: value }))}
            />

            <PlaceField label="จุดรับ (ต้นทาง)" value={form.pickupLocation} onChange={set('pickupLocation')} />
            <PlaceField label="ปลายทาง" value={form.dropoffLocation} onChange={set('dropoffLocation')} />

            <Field label="รถ" hint="เปลี่ยนแล้วระบบจะตรวจคิวชนให้ใหม่">
              <select className="select" value={form.carId} onChange={set('carId')}>
                <option value="">ยังไม่กำหนด</option>
                {cars.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.carName}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="คนขับ">
              <select className="select" value={form.driverId} onChange={set('driverId')}>
                <option value="">ยังไม่กำหนด</option>
                {/* บอกรูปแบบการจ้างในตัวเลือก — พาร์ทไทม์ค่าแรงไม่ตายตัว ต้องมารีวิว
                    ตกลงกันตอนจบงาน คนจัดรถต้องรู้ตั้งแต่ตอนเลือก */}
                {drivers.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.fullName}
                    {d.employmentType === 'parttime' ? ' · พาร์ทไทม์' : ''}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="ประเภทงาน">
              <select className="select" value={form.bookingType} onChange={set('bookingType')}>
                <option value="TRANSFER">รับ–ส่ง (ไปกลับ)</option>
                <option value="LONG_TERM">เช่าต่อเนื่องหลายวัน</option>
              </select>
            </Field>
            <Field label="จำนวนผู้โดยสาร">
              <input
                type="number"
                min="1"
                className="input tnum text-end"
                value={form.passengerCount}
                onChange={set('passengerCount')}
              />
            </Field>

            <Field label="ราคาที่ตกลง (บาท)">
              <input
                type="number"
                min="0"
                step="0.01"
                className="input tnum text-end"
                value={form.estimatedPrice}
                onChange={set('estimatedPrice')}
              />
            </Field>
            <Field label="มัดจำที่รับแล้ว (บาท)">
              <input
                type="number"
                min="0"
                step="0.01"
                className="input tnum text-end"
                value={form.depositAmount}
                onChange={set('depositAmount')}
              />
            </Field>

            <Field label="หมวดงาน" hint="เช่น รับสนามบิน · สัมมนา · ทัวร์ต่างจังหวัด">
              <input className="input" value={form.category} onChange={set('category')} />
            </Field>
            <Field label="หมายเหตุ" className="sm:col-span-2">
              <textarea className="textarea" rows={3} value={form.notes} onChange={set('notes')} />
            </Field>

            {/* ---- อ้างอิงเอกสาร ----
                 ใบที่ถูกใช้เปิดทริปอื่นไปแล้วจะไม่อยู่ในรายการ (ยกเว้นใบของทริปนี้เอง)
                 — ใบเดียวเปิดได้ทริปเดียว ไม่งั้นยอดขายของใบนั้นถูกนับซ้ำในภาพรวมธุรกิจ */}
            <Field
              label="อ้างอิงเอกสาร"
              className="sm:col-span-2"
              hint="ใบเสนอราคาหรือใบแจ้งหนี้ของงานนี้ — เลือกได้มากกว่าหนึ่งใบถ้าเรียกเก็บหลายรอบ"
            >
              {choices === null ? (
                <p className="text-sm text-[var(--color-ink-muted)] flex items-center gap-2">
                  <LoaderCircle size={14} className="animate-spin" /> กำลังโหลดรายการเอกสาร…
                </p>
              ) : choices.length === 0 ? (
                <p className="text-sm text-[var(--color-ink-muted)]">
                  ไม่มีเอกสารที่เลือกได้ — ใบที่ยืนยันแล้วถูกใช้เปิดทริปอื่นไปหมดแล้ว
                  หรือยังไม่มีใบของสายรถตู้
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto rounded-lg border border-[var(--color-line)] divide-y divide-[var(--color-line)]">
                  {choices.map((d) => (
                    <label
                      key={d.id}
                      className="flex items-start gap-2 p-2.5 text-sm cursor-pointer hover:bg-[var(--color-surface-muted)]"
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={docIds.includes(d.id)}
                        onChange={() =>
                          setDocIds((prev) =>
                            prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id]
                          )
                        }
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <FileText size={13} className="text-[var(--color-ink-muted)]" />
                          <span className="font-medium tnum">{d.docNumber}</span>
                          {d.mine ? <span className="badge badge-ok">ของทริปนี้</span> : null}
                          {d.company?.code ? (
                            <span className="badge badge-neutral">{d.company.code}</span>
                          ) : null}
                        </span>
                        <span className="block text-xs text-[var(--color-ink-muted)] truncate">
                          {d.customerName} · {formatBaht(Number(d.grandTotal ?? 0), { decimals: 0 })}
                        </span>
                      </span>
                      {/* ดูเอกสารก่อนติ๊ก โดยไม่หลุดจากฟอร์มที่กรอกค้างไว้ */}
                      <DocumentPeekButton documentId={d.id} docNumber={d.docNumber} />
                    </label>
                  ))}
                </div>
              )}
            </Field>
          </div>

          <p className="hint">
            แก้แล้วอย่าลืมกด “ส่งแจ้งเตือนอีกครั้ง” ในหน้ารายละเอียด เพื่อให้คนในกลุ่มเห็นข้อมูลใหม่
          </p>

          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              ยกเลิก
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกการแก้ไข
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** ค่าตั้งต้นของฟอร์ม — ทุกช่องเป็นสตริง เพื่อให้เทียบว่า "เปลี่ยนไหม" ได้ตรงไปตรงมา */
function initial(booking) {
  return {
    customerName: booking?.customerName ?? '',
    customerPhone: booking?.customerPhone ?? '',
    pickupAt: toThaiInputValue(booking?.startAt),
    returnAt: toThaiInputValue(booking?.endAt),
    pickupLocation: booking?.location ?? '',
    dropoffLocation: booking?.dropoff ?? '',
    carId: booking?.carId == null ? '' : String(booking.carId),
    driverId: booking?.driverId == null ? '' : String(booking.driverId),
    bookingType: booking?.bookingType === 'TRANSFER' ? 'TRANSFER' : 'LONG_TERM',
    passengerCount: booking?.passengerCount == null ? '' : String(booking.passengerCount),
    estimatedPrice: booking?.amount == null ? '' : String(booking.amount),
    depositAmount: booking?.depositAmount == null ? '' : String(booking.depositAmount),
    category: booking?.category ?? '',
    notes: booking?.notes ?? '',
  };
}

/** ช่องสถานที่ที่รับได้ทั้งลิงก์ Google Maps และชื่อสถานที่ (แบบเดียวกับตอนเปิดทริป) */
function PlaceField({ label, value, onChange }) {
  const place = resolvePlace(value);
  return (
    <Field
      label={label}
      hint={
        place.url ? (
          <a href={place.url} target="_blank" rel="noreferrer" className="text-[var(--color-brand)] underline">
            {place.kind === 'link' ? 'ทดสอบเปิดลิงก์นี้' : 'ทดสอบค้นหาใน Google Maps'}
          </a>
        ) : (
          'วางลิงก์ Google Maps หรือพิมพ์ชื่อสถานที่ก็ได้'
        )
      }
    >
      <input className="input" value={value} onChange={onChange} placeholder="สนามบินสุวรรณภูมิ ประตู 3" />
    </Field>
  );
}

function Field({ label, hint, required, className = '', children }) {
  return (
    <div className={`field ${className}`}>
      <label className="label">
        {label} {required ? <span className="text-[var(--color-danger)]">*</span> : null}
      </label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}
