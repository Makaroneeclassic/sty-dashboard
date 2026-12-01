'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { History, LoaderCircle, Plus, Trash2, TriangleAlert, X } from 'lucide-react';
import { OTHER_COST_PRESETS, sumOtherCosts } from '@/lib/van-job';
import { formatBaht, formatDateTimeTh } from '@/lib/thai';

/**
 * รีวิวงานหลังคนขับปิดงาน — แอดมินใส่ค่าใช้จ่ายจริงแล้วปิดยอด
 *
 * ทริปจะยังไม่นับเป็นรายได้ของเดือนจนกว่าจะผ่านหน้านี้ เพราะกำไรที่คำนวณตอนคนขับ
 * ปิดงานยังไม่รู้ค่าทางด่วนและค่าใช้จ่ายหน้างาน — ตัวเลขที่ขึ้นรายงานจึงต้องผ่านตาคน
 *
 * ปุ่มลัดของค่าใช้จ่ายที่เจอบ่อยมีให้กด เพื่อไม่ต้องพิมพ์ "ค่าทางด่วน" ใหม่ทุกครั้ง
 * และชื่อรายการที่สะกดเหมือนกันทุกใบทำให้สรุปยอดตามประเภทได้ทีหลัง
 */
export default function ReviewDialog({ open, trip, onClose }) {
  const router = useRouter();
  const [distance, setDistance] = useState(String(trip?.actualDistance ?? ''));
  const [tollCost, setTollCost] = useState(String(trip?.actualTollCost ?? ''));
  const [otHours, setOtHours] = useState(String(trip?.actualOtHours ?? ''));
  /**
   * ค่าแรงคนขับของงานนี้
   *
   * คนขับพาร์ทไทม์จ้างเป็นงาน ราคาตกลงกันตอนจบ ไม่มีอัตรารายวันตายตัว — ปล่อยให้
   * ระบบคิดจาก (วัน × ค่าแรงรายวัน) จะได้ต้นทุนที่ไม่ตรงกับที่จ่ายจริง
   *
   * คนขับประจำเว้นว่างไว้ได้ ระบบคิดตามสูตรเดิมให้
   */
  const [driverWage, setDriverWage] = useState(
    trip?.driverWageUsed != null ? String(trip.driverWageUsed) : ''
  );
  const partTime = trip?.driver?.employmentType === 'parttime';
  const [items, setItems] = useState(() => (Array.isArray(trip?.otherCosts) ? trip.otherCosts : []));
  const [note, setNote] = useState(trip?.reviewNote ?? '');
  // ค่าเรียกเก็บลูกค้าเพิ่ม — แยกจากค่าใช้จ่ายอื่น (ต้นทุน) เพราะเป็นรายได้ ไม่ใช่ค่าใช้จ่าย
  const [charges, setCharges] = useState(() => (Array.isArray(trip?.extraCharges) ? trip.extraCharges : []));
  const [busy, setBusy] = useState(false);
  // ทริปที่ปิดยอดแล้ว = แก้รีวิวย้อนหลัง ต้องบอกเหตุผลและมีประวัติให้ดู
  const editing = trip?.status === 'COMPLETED';
  const [editReason, setEditReason] = useState('');

  if (!open) return null;

  const addItem = (label = '') => setItems((prev) => [...prev, { label, amount: '' }]);
  const setItem = (index, key) => (e) =>
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, [key]: e.target.value } : item)));

  const otherTotal = sumOtherCosts(items);
  const chargeTotal = sumOtherCosts(charges);
  // ราคาเดิมก่อนบวกค่าเรียกเก็บเพิ่ม — รีวิวซ้ำต้องไม่บวกทบของเดิม
  const basePrice = Number(trip?.quotedTotal ?? 0) - Number(trip?.extraChargeTotal ?? 0);
  const addCharge = (label = '') => setCharges((prev) => [...prev, { label, amount: '' }]);
  const setCharge = (index, key) => (e) =>
    setCharges((prev) => prev.map((item, i) => (i === index ? { ...item, [key]: e.target.value } : item)));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/van/trips/${trip.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'review',
          distance: Number(distance) || 0,
          tollCost: Number(tollCost) || 0,
          otHours: Number(otHours) || 0,
          // ส่งเมื่อกรอกเท่านั้น — ไม่ส่ง = ให้ระบบคิดจากค่าแรงรายวันตามสูตรเดิม
          driverWage: driverWage === '' ? undefined : Number(driverWage),
          otherCosts: items,
          extraCharges: charges,
          reviewNote: note,
          ...(editing ? { editReason: editReason.trim() } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกการรีวิวไม่สำเร็จ');
        return;
      }
      toast.success(
        `${editing ? 'บันทึกการแก้ไขแล้ว' : 'ปิดงานแล้ว'} — กำไรสุทธิ ${formatBaht(data.totals?.netProfit ?? 0, { decimals: 0 })}`
      );
      if (chargeTotal > 0 && trip.hasDocument) {
        toast(
          `อย่าลืมออกเอกสารเรียกเก็บค่าใช้จ่ายเพิ่ม ${formatBaht(chargeTotal, { decimals: 0 })} — งานนี้มีใบแจ้งหนี้ผูกอยู่ รายได้ทางบัญชีนับจากเอกสารขาย`,
          { icon: '🧾', duration: 8000 }
        );
      }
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
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div>
            <h3 className="font-semibold">{editing ? 'แก้ไขรีวิวทริป (ปิดยอดแล้ว)' : 'รีวิวงานก่อนปิดยอด'}</h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {trip.customerName ?? 'ลูกค้า'} · ราคาที่เสนอ {formatBaht(trip.quotedTotal ?? 0, { decimals: 0 })}
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="ระยะทางจริง (กม.)" hint={trip.startMileage ? `ไมล์ ${Number(trip.startMileage).toLocaleString('th-TH')} → ${Number(trip.endMileage ?? 0).toLocaleString('th-TH')}` : undefined}>
              <input type="number" min="0" className="input tnum text-end" value={distance} onChange={(e) => setDistance(e.target.value)} />
            </Field>
            <Field label="ค่าทางด่วน (บาท)">
              <input type="number" min="0" step="0.01" className="input tnum text-end" value={tollCost} onChange={(e) => setTollCost(e.target.value)} />
            </Field>
            <Field
              label={`ค่าแรงคนขับ (บาท)${partTime ? ' *' : ''}`}
              hint={
                partTime
                  ? `${trip?.driver?.fullName ?? 'คนขับ'} เป็นพาร์ทไทม์ — ใส่ราคาที่ตกลงกันสำหรับงานนี้`
                  : 'เว้นว่าง = คิดจากค่าแรงรายวันของคนขับ × จำนวนวัน'
              }
            >
              <input
                type="number"
                min="0"
                step="0.01"
                className={`input tnum text-end ${partTime && driverWage === '' ? 'border-[var(--color-warn)]' : ''}`}
                placeholder={partTime ? 'ตกลงกันเท่าไร' : 'คิดให้อัตโนมัติ'}
                value={driverWage}
                onChange={(e) => setDriverWage(e.target.value)}
              />
            </Field>
            <Field label="ชั่วโมง OT ของคนขับ">
              <input type="number" min="0" step="0.5" className="input tnum text-end" value={otHours} onChange={(e) => setOtHours(e.target.value)} />
            </Field>
          </div>

          <section>
            <p className="text-sm font-semibold mb-2">ค่าใช้จ่ายอื่น</p>

            <div className="flex flex-wrap gap-1.5 mb-3">
              {OTHER_COST_PRESETS.map((label) => (
                <button
                  key={label}
                  type="button"
                  className="badge badge-neutral cursor-pointer"
                  onClick={() => addItem(label)}
                >
                  <Plus size={11} /> {label}
                </button>
              ))}
            </div>

            {items.length === 0 ? (
              <p className="text-xs text-[var(--color-ink-muted)]">
                ไม่มีค่าใช้จ่ายอื่น — กดปุ่มด้านบนเพื่อเพิ่ม
              </p>
            ) : (
              <ul className="space-y-2">
                {items.map((item, index) => (
                  <li key={index} className="flex items-center gap-2">
                    <input
                      className="input flex-1"
                      value={item.label}
                      onChange={setItem(index, 'label')}
                      placeholder="ชื่อรายการ"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="input tnum text-end w-32"
                      value={item.amount}
                      onChange={setItem(index, 'amount')}
                      placeholder="0.00"
                    />
                    <button
                      type="button"
                      className="p-1.5 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}
                      aria-label="ลบรายการนี้"
                    >
                      <Trash2 size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {otherTotal > 0 ? (
              <p className="mt-2 text-sm text-end tnum">
                รวมค่าใช้จ่ายอื่น <span className="font-semibold">{formatBaht(otherTotal)}</span>
              </p>
            ) : null}
          </section>

          {/* ---- ค่าใช้จ่ายที่เรียกเก็บลูกค้าเพิ่ม ---- */}
          <section className="rounded-xl border border-[var(--color-line)] p-4">
            <p className="text-sm font-semibold">ค่าใช้จ่ายที่เรียกเก็บลูกค้าเพิ่ม</p>
            <p className="text-xs text-[var(--color-ink-muted)] mb-2">
              เช่น ลูกค้าขอให้รอต่อจนเกินเวลา (OT) หรือเปลี่ยนเส้นทาง — บวกเข้ายอดที่เรียกเก็บและรายได้ของทริปนี้
            </p>

            <div className="flex flex-wrap gap-1.5 mb-3">
              {EXTRA_CHARGE_PRESETS.map((label) => (
                <button key={label} type="button" className="badge badge-neutral cursor-pointer" onClick={() => addCharge(label)}>
                  <Plus size={11} /> {label}
                </button>
              ))}
            </div>

            {charges.length === 0 ? (
              <p className="text-xs text-[var(--color-ink-muted)]">ไม่มีค่าเรียกเก็บเพิ่ม — กดปุ่มด้านบนเพื่อเพิ่ม</p>
            ) : (
              <ul className="space-y-2">
                {charges.map((item, index) => (
                  <li key={index} className="flex items-center gap-2">
                    <input className="input flex-1" value={item.label} onChange={setCharge(index, 'label')} placeholder="ชื่อรายการ เช่น OT 2 ชม." />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="input tnum text-end w-32"
                      value={item.amount}
                      onChange={setCharge(index, 'amount')}
                      placeholder="0.00"
                    />
                    <button
                      type="button"
                      className="p-1.5 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                      onClick={() => setCharges((prev) => prev.filter((_, i) => i !== index))}
                      aria-label="ลบรายการนี้"
                    >
                      <Trash2 size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <dl className="mt-3 space-y-1 text-sm tnum">
              <div className="flex justify-between">
                <dt className="text-[var(--color-ink-muted)]">ราคาที่เสนอเดิม</dt>
                <dd>{formatBaht(basePrice)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--color-ink-muted)]">เรียกเก็บเพิ่ม</dt>
                <dd>{formatBaht(chargeTotal)}</dd>
              </div>
              <div className="flex justify-between font-semibold">
                <dt>ยอดเรียกเก็บรวม</dt>
                <dd>{formatBaht(basePrice + chargeTotal)}</dd>
              </div>
            </dl>

            {chargeTotal > 0 && trip.hasDocument ? (
              <p className="mt-2 flex items-start gap-1.5 text-xs text-[var(--color-warn)]">
                <TriangleAlert size={13} className="shrink-0 mt-0.5" />
                งานนี้มีใบแจ้งหนี้/ใบเสร็จผูกอยู่ — ต้องออกใบแจ้งหนี้เพิ่มหรือแก้ใบให้ตรงด้วย
                รายงานการเงิน (เกณฑ์คงค้าง) นับรายได้จากเอกสารขาย ไม่ใช่จากทริป
              </p>
            ) : null}
          </section>

          <Field label="หมายเหตุการรีวิว" wide>
            <textarea className="textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>

          {editing ? (
            <>
              <Field label="เหตุผลที่แก้ไข *" hint="บันทึกลงประวัติการแก้ไขพร้อมค่าก่อน–หลัง · ทริปยังอยู่ในเดือนที่ปิดงานเดิม" wide>
                <textarea
                  className="textarea"
                  rows={2}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="เช่น ได้ใบเสร็จทางด่วนเพิ่ม · ลูกค้าแจ้งค่า OT ทีหลัง"
                />
              </Field>
              <ReviewHistory tripId={trip.id} />
            </>
          ) : null}
        </div>

        <div className="sticky bottom-0 flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)] bg-[var(--color-surface)]">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            {editing ? 'ยกเลิก' : 'ยังไม่ปิด'}
          </button>
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={busy || (editing && editReason.trim().length < 5)}
            title={editing && editReason.trim().length < 5 ? 'ระบุเหตุผลที่แก้ไขก่อน' : undefined}
          >
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} {editing ? 'บันทึกการแก้ไข' : 'ปิดยอดงานนี้'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** รายการเรียกเก็บที่เจอบ่อย — ชื่อเดียวกันทุกใบ สรุปยอดตามประเภทได้ทีหลัง */
const EXTRA_CHARGE_PRESETS = ['ค่า OT คนขับ', 'ค่ารอเกินเวลา', 'ค่าเดินทางเพิ่ม', 'ค่าทางด่วน (เรียกเก็บ)', 'ค่าที่จอด (เรียกเก็บ)'];

function Field({ label, hint, wide, children }) {
  return (
    <div className={`field ${wide ? 'sm:col-span-3' : ''}`}>
      <label className="label">{label}</label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

/** ป้ายของช่องที่ประวัติแสดง — ช่องที่ไม่อยู่ในนี้ไม่แสดง */
const HISTORY_FIELDS = {
  quotedTotal: 'ยอดเรียกเก็บรวม',
  extraChargeTotal: 'เรียกเก็บเพิ่ม',
  actualTotalCost: 'ต้นทุนรวม',
  netProfit: 'กำไรสุทธิ',
  actualDistance: 'ระยะทาง (กม.)',
  actualTollCost: 'ค่าทางด่วน',
  actualFuelCost: 'ค่าน้ำมัน',
  actualOtHours: 'ชั่วโมง OT คนขับ',
  driverWageUsed: 'ค่าแรงคนขับ',
  reviewNote: 'หมายเหตุ',
};
const MONEYISH = new Set(['quotedTotal', 'extraChargeTotal', 'actualTotalCost', 'netProfit', 'actualTollCost', 'actualFuelCost', 'driverWageUsed']);

function show(key, v) {
  if (v == null || v === '') return '-';
  return MONEYISH.has(key) ? formatBaht(Number(v)) : String(v);
}

/** รายการเป็นข้อความสั้น — "ค่าทางด่วน 120 · OT 500" ใช้เทียบว่ารายการเปลี่ยนไหม */
function listText(items) {
  return (Array.isArray(items) ? items : []).map((i) => `${i.label} ${Number(i.amount).toLocaleString('th-TH')}`).join(' · ') || '-';
}

/**
 * ประวัติการรีวิว/แก้รีวิวของทริป — ใครแก้ เมื่อไร ทำไม และช่องไหนเปลี่ยนจากอะไรเป็นอะไร
 */
function ReviewHistory({ tripId }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    fetch(`/api/van/trips/${tripId}/history`)
      .then((r) => r.json().then((b) => ({ ok: r.ok, b })))
      .then(({ ok, b }) => (ok ? setRows(b.history ?? []) : setError(b.error ?? 'โหลดประวัติไม่สำเร็จ')))
      .catch(() => setError('ติดต่อเซิร์ฟเวอร์ไม่ได้'));
  }, [tripId]);

  return (
    <section className="rounded-xl border border-[var(--color-line)] p-4">
      <p className="flex items-center gap-1.5 text-sm font-semibold mb-2">
        <History size={14} /> ประวัติการแก้ไข
      </p>
      {error ? <p className="text-xs text-[var(--color-danger)]">{error}</p> : null}
      {rows === null && !error ? <p className="text-xs text-[var(--color-ink-muted)]">กำลังโหลด…</p> : null}
      {rows?.length === 0 ? (
        <p className="text-xs text-[var(--color-ink-muted)]">ยังไม่มีการแก้ไขหลังปิดยอด</p>
      ) : null}
      <ol className="space-y-3">
        {(rows ?? []).map((h) => {
          const changes =
            h.kind === 'edit' && h.before
              ? [
                  ...Object.keys(HISTORY_FIELDS)
                    .filter((k) => String(h.before[k] ?? '') !== String(h.after?.[k] ?? ''))
                    .map((k) => [HISTORY_FIELDS[k], show(k, h.before[k]), show(k, h.after?.[k])]),
                  ...[
                    ['otherCosts', 'ค่าใช้จ่ายอื่น'],
                    ['extraCharges', 'รายการเรียกเก็บเพิ่ม'],
                  ]
                    .filter(([k]) => listText(h.before[k]) !== listText(h.after?.[k]))
                    .map(([k, label]) => [label, listText(h.before[k]), listText(h.after?.[k])]),
                ]
              : [];
          return (
            <li key={h.id} className="text-sm border-s-2 border-[var(--color-line)] ps-3">
              <p className="font-medium">
                {h.kind === 'edit' ? 'แก้ไขรีวิว' : 'ปิดยอดครั้งแรก'}
                <span className="font-normal text-[var(--color-ink-muted)]"> · {h.by} · {formatDateTimeTh(h.at)}</span>
              </p>
              {h.reason ? <p className="text-xs">เหตุผล: {h.reason}</p> : null}
              {h.kind === 'review' && h.after ? (
                <p className="text-xs text-[var(--color-ink-muted)]">
                  ยอดเรียกเก็บ {show('quotedTotal', h.after.quotedTotal)} · ต้นทุน {show('actualTotalCost', h.after.actualTotalCost)} · กำไร{' '}
                  {show('netProfit', h.after.netProfit)}
                </p>
              ) : null}
              {changes.length ? (
                <ul className="mt-1 space-y-0.5 text-xs">
                  {changes.map(([label, from, to]) => (
                    <li key={label}>
                      <span className="text-[var(--color-ink-muted)]">{label}:</span> <s className="text-[var(--color-ink-muted)]">{from}</s> → <strong>{to}</strong>
                    </li>
                  ))}
                </ul>
              ) : h.kind === 'edit' ? (
                <p className="text-xs text-[var(--color-ink-muted)]">ไม่มีตัวเลขที่เปลี่ยน</p>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
