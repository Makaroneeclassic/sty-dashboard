'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Check, FileText, LoaderCircle, Search, X } from 'lucide-react';
import { formatBaht, formatDateTh } from '@/lib/thai';
import { resolvePlace } from '@/lib/maps';
import DateTimeField from '@/components/DateTimeField';
import SearchSelect from '@/components/SearchSelect';
import DocumentPeekButton from '@/components/DocumentPeekButton';

/**
 * เพิ่มทริปรถ — สองขั้น: เลือกเอกสารต้นทาง แล้วเติมรายละเอียดการเดินทาง
 *
 * ขั้นเลือกเอกสารมาก่อนเพราะเป็นที่มาของข้อมูลเกือบทั้งฟอร์ม (ชื่อลูกค้า เบอร์
 * ยอดเงิน) — ถ้าให้กรอกก่อนแล้วค่อยเลือกใบ จะต้องเขียนทับสิ่งที่พิมพ์ไปแล้ว
 * ซึ่งน่ารำคาญกว่าการเลือกก่อน งานที่ไม่มีเอกสารก็ข้ามขั้นนี้ได้
 *
 * เลือกได้ **หลายใบ** และเป็นใบแจ้งหนี้ก็ได้ ไม่จำเป็นต้องเป็นใบเสนอราคา:
 * ลูกค้าบางรายให้ออกใบแจ้งหนี้เลยโดยไม่ผ่านใบเสนอราคา และบางรายให้เรียกเก็บเป็นรอบ
 * (มัดจำใบหนึ่ง ยอดที่เหลืออีกใบ) ทริปเดียวจึงอ้างได้หลายใบ ยอดของงานคือผลรวมทุกใบ
 */
export default function TripDialog({ open, onClose, cars, drivers, customers = [] }) {
  const router = useRouter();
  const [step, setStep] = useState('quotation');
  const [quotations, setQuotations] = useState(null);
  const [scope, setScope] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(emptyForm);

  useEffect(() => {
    if (!open) return;
    setStep('quotation');
    setPicked([]);
    setForm(emptyForm());

    /**
     * ต้องดู res.ok ด้วย ไม่ใช่แค่ .json()
     *
     * เดิมถ้าเซิร์ฟเวอร์ตอบ 403 (ไม่มีสิทธิ์) รายการจะกลายเป็นว่างเปล่าเงียบ ๆ แล้ว
     * ขึ้นข้อความว่า "ไม่พบเอกสาร" — คนใช้ไปไล่หาว่าใบหายไปไหน ทั้งที่ปัญหาคือสิทธิ์
     */
    setLoadError(null);
    setScope(null);
    fetch('/api/van/quotations')
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error ?? 'โหลดรายการเอกสารไม่สำเร็จ');
        return d;
      })
      .then((d) => {
        setQuotations(d.quotations ?? []);
        setScope(d.scope ?? null);
      })
      .catch((err) => {
        setQuotations([]);
        setLoadError(err.message);
      });
  }, [open]);

  if (!open) return null;

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  /** ติ๊ก/ปลดใบหนึ่ง — ยังไม่ไปขั้นถัดไป เพราะอาจเลือกอีกใบต่อ */
  function toggle(doc) {
    setPicked((prev) =>
      prev.some((d) => d.id === doc.id) ? prev.filter((d) => d.id !== doc.id) : [...prev, doc]
    );
  }

  /** ยืนยันชุดที่เลือกแล้วเติมข้อมูลลงฟอร์ม — ใบแรกเป็นตัวแทนข้อมูลลูกค้า */
  function choose(docs) {
    const list = docs ?? [];
    setPicked(list);
    const quotation = list[0] ?? null;
    // เรียกเก็บหลายรอบ = ยอดของงานคือผลรวมทุกใบ ตรงกับที่ฝั่งเซิร์ฟเวอร์คิด
    const total = list.reduce((sum, d) => sum + Number(d.grandTotal ?? 0), 0);
    const deposit = list.reduce((sum, d) => sum + Number(d.depositAmount ?? 0), 0);
    setForm((f) => ({
      ...f,
      customerName: quotation?.customerName ?? '',
      customerPhone: quotation?.customerPhone ?? '',
      pickupLocation: quotation?.customerAddress ?? '',
      price: list.length > 0 ? String(total) : '',
      depositAmount: deposit > 0 ? String(deposit) : '',
      // รายการในเอกสารคือสิ่งที่ตกลงกับลูกค้าไว้ — ยกมาเป็นหมายเหตุของงาน
      // รวมทุกใบเพราะแต่ละรอบเรียกเก็บอาจมีรายการคนละชุด
      notes: list
        .flatMap((d) => (d.items ?? []).map((i) => `${i.name} × ${Number(i.quantity)}`))
        .join(' · '),
    }));
    setStep('details');
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/van/trips', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...form, quotationIds: picked.map((d) => d.id) }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'เพิ่มทริปไม่สำเร็จ');
        return;
      }
      toast.success(`เพิ่มทริปของ ${data.booking.customerName} แล้ว`);
      onClose();
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  const filtered = (quotations ?? []).filter((q) =>
    `${q.docNumber} ${q.customerName}`.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-3xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div>
            <h3 className="font-semibold">เพิ่มทริปรถ</h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {step === 'quotation'
                ? 'เลือกใบเสนอราคาหรือใบแจ้งหนี้ เลือกได้มากกว่าหนึ่งใบถ้าเรียกเก็บหลายรอบ'
                : picked.length > 0
                  ? `อ้างอิง ${picked.map((d) => d.docNumber).join(', ')}`
                  : 'งานที่ไม่มีเอกสารอ้างอิง'}
            </p>
          </div>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        {step === 'quotation' ? (
          <div className="p-5 space-y-3">
            <div className="relative">
              <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
              <input
                className="input ps-9"
                placeholder="ค้นหาเลขที่เอกสารหรือชื่อลูกค้า…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            {quotations === null ? (
              <div className="space-y-2">
                <div className="skeleton h-14" />
                <div className="skeleton h-14" />
              </div>
            ) : filtered.length === 0 ? (
              <div className="py-6 text-center text-sm text-[var(--color-ink-muted)] space-y-1">
                {loadError ? (
                  <p className="text-[var(--color-danger)]">{loadError}</p>
                ) : (
                  <>
                    <p>ไม่พบใบเสนอราคาที่ยืนยันแล้ว หรือใบแจ้งหนี้ที่ส่งให้ลูกค้าแล้ว</p>
                    {/* บอกให้ชัดว่าเป็นเรื่องขอบเขตสิทธิ์ ไม่ใช่ "ไม่มีใบในระบบ" —
                        สองอย่างนี้วิธีแก้คนละทางกันสิ้นเชิง */}
                    {scope?.outsideScope > 0 ? (
                      <p className="text-[var(--color-warn)]">
                        มีเอกสารที่เปิดงานได้อีก {scope.outsideScope} ใบ แต่อยู่ในบริษัทที่สิทธิ์ของคุณ
                        ไม่ครอบถึง — ให้เจ้าของระบบตั้งสิทธิ์ &ldquo;ดูเอกสารขาย&rdquo; และ
                        &ldquo;จัดการรถตู้&rdquo; เป็น &ldquo;ทุกบริษัท&rdquo; ที่แท็บบัญชีและสิทธิ์
                      </p>
                    ) : null}
                  </>
                )}
              </div>
            ) : (
              <ul className="space-y-1.5">
                {filtered.map((q) => {
                  const on = picked.some((d) => d.id === q.id);
                  return (
                    <li key={q.id}>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => toggle(q)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggle(q);
                          }
                        }}
                        aria-pressed={on}
                        className={`w-full text-start rounded-xl border p-3 transition-colors hover:border-[var(--color-brand)] cursor-pointer ${
                          on
                            ? 'border-[var(--color-brand)] bg-[var(--color-brand)]/5'
                            : q.used
                              ? 'border-[var(--color-line)] opacity-60'
                              : 'border-[var(--color-line)]'
                        }`}
                      >
                        <span className="flex items-center justify-between gap-3">
                          <span className="font-medium flex items-center gap-1.5">
                            {on ? (
                              <Check size={14} className="text-[var(--color-brand)]" />
                            ) : (
                              <FileText size={14} className="text-[var(--color-brand)]" />
                            )}
                            {q.docNumber}
                            {/* ทริปจะถูกเปิดในนามบริษัทที่ออกใบ ไม่ใช่บริษัทของผู้ใช้
                                — ต้องเห็นตอนเลือก ไม่ใช่มารู้ทีหลัง */}
                            {scope?.companyCount > 1 && q.company ? (
                              <span className="badge badge-neutral">{q.company.code}</span>
                            ) : null}
                            {/* ชนิดเอกสารต่างกันมีความหมายต่างกัน — ใบแจ้งหนี้แปลว่า
                                เรียกเก็บเงินไปแล้ว ไม่ใช่แค่เสนอราคา */}
                            <span className={`badge ${q.docType === 'invoice' ? 'badge-warn' : 'badge-neutral'}`}>
                              {q.docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสนอราคา'}
                            </span>
                          </span>
                          <span className="flex items-center gap-1.5">
                            <span className="tnum font-semibold">
                              {formatBaht(q.grandTotal, { decimals: 0 })}
                            </span>
                            {/* ดูใบก่อนเลือก — ตัวนี้อยู่ในปุ่มใหญ่ จึงหยุด event ไว้ข้างใน
                                ไม่งั้นการกดดูจะกลายเป็นการติ๊กเลือกใบนั้นไปด้วย */}
                            <DocumentPeekButton documentId={q.id} docNumber={q.docNumber} />
                          </span>
                        </span>
                        <span className="mt-1 flex items-center justify-between gap-3 text-xs text-[var(--color-ink-muted)]">
                          <span className="truncate">
                            {q.customerName}
                            {q.customerPhone ? ` · ${q.customerPhone}` : ''}
                          </span>
                          <span className="whitespace-nowrap">
                            {formatDateTh(q.issueDate)}
                            {q.used ? ' · เปิดงานไปแล้ว' : ''}
                          </span>
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {/* สรุปสิ่งที่เลือกไว้ ต้องเห็นตลอดเวลาเพราะรายการยาวจนเลื่อนแล้วลืมว่าติ๊กอะไรไป */}
            {picked.length > 0 ? (
              <div className="rounded-xl border border-[var(--color-brand)]/40 bg-[var(--color-brand)]/5 p-3 text-sm">
                <p className="font-medium">
                  เลือกไว้ {picked.length} ใบ · รวม{' '}
                  <span className="tnum">
                    {formatBaht(
                      picked.reduce((sum, d) => sum + Number(d.grandTotal ?? 0), 0),
                      { decimals: 0 }
                    )}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-[var(--color-ink-muted)]">
                  {picked.map((d) => d.docNumber).join(', ')}
                </p>
              </div>
            ) : null}

            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost btn-sm flex-1" onClick={() => choose([])}>
                ข้ามไปก่อน — ไม่มีเอกสารอ้างอิง
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm flex-1"
                disabled={picked.length === 0}
                onClick={() => choose(picked)}
              >
                ใช้ {picked.length} ใบนี้ → กรอกรายละเอียด
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="p-5 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {customers.length > 0 ? (
                <Field
                  label="ลูกค้าเดิม"
                  className="sm:col-span-2"
                  hint="พิมพ์ชื่อหรือเบอร์เพื่อค้นหา — เลือกแล้วชื่อ เบอร์ และจุดรับจะถูกเติมให้"
                >
                  <SearchSelect
                    id="trip-customer"
                    value={form.customerId}
                    emptyLabel="ลูกค้าใหม่ / ไม่ระบุ"
                    searchPlaceholder="พิมพ์ชื่อลูกค้าหรือเบอร์โทร…"
                    options={customers.map((c) => ({
                      value: String(c.id),
                      label: c.name,
                      hint: [c.phone, c.address].filter(Boolean).join(' · '),
                    }))}
                    onChange={(next) => {
                      const picked = customers.find((c) => String(c.id) === next);
                      setForm((f) => ({
                        ...f,
                        customerId: next,
                        customerName: picked?.name ?? f.customerName,
                        customerPhone: picked?.phone ?? f.customerPhone,
                        pickupLocation: picked?.address || f.pickupLocation,
                      }));
                    }}
                  />
                </Field>
              ) : null}

              <Field label="ชื่อผู้จอง" required>
                <input className="input" value={form.customerName} onChange={set('customerName')} required />
              </Field>
              <Field label="เบอร์โทร">
                <input className="input" value={form.customerPhone} onChange={set('customerPhone')} />
              </Field>

              <DateTimeField
                id="trip-pickup"
                label="วันเวลารับรถ"
                required
                value={form.pickupAt}
                onChange={(value) => setForm((f) => ({ ...f, pickupAt: value }))}
              />
              <DateTimeField
                id="trip-return"
                label="วันเวลาส่งคืน"
                required
                value={form.returnAt}
                onChange={(value) => setForm((f) => ({ ...f, returnAt: value }))}
              />

              <PlaceField
                label="จุดรับ (ต้นทาง)"
                value={form.pickupLocation}
                onChange={set('pickupLocation')}
              />
              <PlaceField
                label="ปลายทาง"
                value={form.dropoffLocation}
                onChange={set('dropoffLocation')}
              />

              <Field label="รถ" hint="เว้นว่างได้ถ้ายังไม่กำหนด — ระบบจะเตือนถ้าคิวชนกัน">
                <select className="select" value={form.carId} onChange={set('carId')}>
                  <option value="">ยังไม่กำหนด</option>
                  {cars.map((c) => (
                    <option key={c.id} value={c.id}>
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
                    <option key={d.id} value={d.id}>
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

              <Field
                label="ราคาที่เสนอ (บาท)"
                hint={
                  picked.length > 1
                    ? `รวมจาก ${picked.length} ใบ แก้ได้ถ้าตกลงกันใหม่`
                    : picked.length === 1
                      ? 'ดึงจากเอกสารที่เลือก แก้ได้ถ้าตกลงกันใหม่'
                      : undefined
                }
              >
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="input tnum text-end"
                  value={form.price}
                  onChange={set('price')}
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

              <Field label="ระยะทางที่ประเมิน (กม.)">
                <input
                  type="number"
                  min="0"
                  step="1"
                  className="input tnum text-end"
                  value={form.estDistance}
                  onChange={set('estDistance')}
                />
              </Field>
              <Field label="หมวดงาน" hint="เช่น รับสนามบิน · สัมมนา · ทัวร์ต่างจังหวัด">
                <input className="input" value={form.category} onChange={set('category')} />
              </Field>

              <Field label="หมายเหตุ" className="sm:col-span-2">
                <textarea className="textarea" rows={2} value={form.notes} onChange={set('notes')} />
              </Field>
            </div>

            <div className="flex justify-between gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setStep('quotation')}>
                ย้อนกลับ
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกทริป
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/**
 * ช่องสถานที่ที่รับได้ทั้งลิงก์ Google Maps และชื่อสถานที่
 *
 * ลิงก์ตัวอย่างจะโผล่ให้กดทดสอบทันทีที่พิมพ์ — คนกรอกจะได้เห็นก่อนบันทึกว่า
 * สิ่งที่คนขับจะกดเปิดคือที่ที่ตั้งใจจริงไหม ไม่ต้องรอไปเจอปัญหาหน้างาน
 */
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

function emptyForm() {
  return {
    customerId: '',
    customerName: '',
    customerPhone: '',
    pickupAt: '',
    returnAt: '',
    pickupLocation: '',
    dropoffLocation: '',
    carId: '',
    driverId: '',
    // งานส่วนใหญ่ของ thenext vip เป็นรับ–ส่งไปกลับ จึงตั้งเป็นค่าเริ่มต้น
    bookingType: 'TRANSFER',
    passengerCount: '',
    price: '',
    depositAmount: '',
    estDistance: '',
    category: '',
    notes: '',
  };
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
