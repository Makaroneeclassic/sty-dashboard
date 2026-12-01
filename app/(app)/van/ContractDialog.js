'use client';

import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  Building2,
  CircleCheck,
  Download,
  LoaderCircle,
  MapPinned,
  Maximize2,
  Minimize2,
  PenLine,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import SignaturePad from '@/components/SignaturePad';
import VanContractDoc from '@/components/VanContractDoc';
import { CONTRACT_TYPES, contractTerms, countRentalDays } from '@/lib/van-contract';

/**
 * เซ็นสัญญาใช้บริการ — สามขั้นในกล่องเดียว
 *   1. เลือกประเภทการเดินทาง (คนละอัตราค่าบริการ)
 *   2. อ่านเงื่อนไข กรอกช่องว่าง แล้วเซ็น
 *   3. เซ็นแล้ว — ดูย้อนหลัง ดาวน์โหลด หรือพิมพ์
 *
 * ถ้างานนี้เซ็นไปแล้วจะข้ามมาขั้น 3 ทันที เพราะสัญญาที่เซ็นแล้วแก้ไม่ได้
 * (ต้องยกเลิกก่อน — ปุ่มยกเลิกอยู่ในขั้นนั้นและถามเหตุผลเสมอ)
 */
export default function ContractDialog({ booking, onClose, onSaved }) {
  const [state, setState] = useState(null); // ข้อมูลจาก API
  const [step, setStep] = useState('type'); // type | sign | done
  const [type, setType] = useState(null);
  const [form, setForm] = useState({ customerName: '', rentalStart: '', rentalEnd: '', pickupLocation: '' });
  const [hasInk, setHasInk] = useState(false);
  const [busy, setBusy] = useState(false);
  /**
   * โหมดเต็มจอ — เอกสารทั้งฉบับกางให้อ่านรวดเดียว ไม่ต้องเลื่อนในกล่องเล็ก ๆ
   * และช่องเซ็นอยู่ท้ายเอกสารตามลำดับที่คนอ่านจริง (อ่านจบแล้วเซ็น)
   * เป็นโหมดที่เหมาะกับตอนยื่นเครื่องให้ลูกค้าอ่านและเซ็นหน้างาน
   */
  const [fullscreen, setFullscreen] = useState(false);
  const padRef = useRef(null);

  /**
   * รายการงานใช้ `id` เป็นคีย์รวมข้ามธุรกิจ (เช่น "van-21") ส่วนเลขจริงของการจอง
   * อยู่ที่ `bookingId` — ปลายทาง API รับเฉพาะเลขจริง
   */
  const bookingId = booking.bookingId ?? booking.id;

  useEffect(() => {
    fetch(`/api/van/bookings/${bookingId}/contract`)
      .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
      .then(({ ok: fine, body }) => {
        // ตอบไม่ผ่านต้องบอกเหตุผลจริง ไม่ใช่ขึ้นว่า "เซ็นไม่ได้" ลอย ๆ ให้เดาเอง
        setState(fine ? body : { canSign: false, contract: null, reason: body.error ?? 'โหลดข้อมูลสัญญาไม่สำเร็จ' });
        if (fine && body.contract) {
          setStep('done');
          setType(body.contract.contractType);
        } else if (fine && body.suggestion) {
          setForm({
            customerName: body.suggestion.customerName ?? '',
            rentalStart: body.suggestion.rentalStart ?? '',
            rentalEnd: body.suggestion.rentalEnd ?? '',
            pickupLocation: body.suggestion.pickupLocation ?? '',
          });
        }
      })
      .catch(() => setState({ canSign: false, contract: null, reason: 'ติดต่อเซิร์ฟเวอร์ไม่ได้' }));
  }, [bookingId]);

  const days = countRentalDays(form.rentalStart, form.rentalEnd);
  const terms = step === 'done' ? state?.contract?.termsSnapshot : contractTerms(type);

  async function sign() {
    const signature = padRef.current?.toDataURL();
    if (!signature) {
      toast.error('กรุณาเซ็นชื่อในกรอบก่อน');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/van/bookings/${bookingId}/contract`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...form, contractType: type, signature }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'บันทึกสัญญาไม่สำเร็จ');
        return;
      }
      toast.success('เซ็นสัญญาเรียบร้อย');
      setState((s) => ({ ...s, contract: body.contract }));
      setStep('done');
      onSaved?.();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  async function cancelContract() {
    const reason = prompt('เหตุผลที่ยกเลิกสัญญาฉบับนี้ (บันทึกไว้ตรวจสอบย้อนหลัง)');
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/van/bookings/${bookingId}/contract?reason=${encodeURIComponent(reason.trim())}`,
        { method: 'DELETE' }
      );
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ยกเลิกไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'ยกเลิกสัญญาแล้ว');
      onSaved?.();
      onClose();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  /**
   * พิมพ์เฉพาะตัวสัญญา — เปิดหน้าต่างใหม่แล้วคัดลอก DOM ของเอกสารไปวาง
   * ดีกว่าซ่อนทั้งหน้าด้วย CSS เพราะกล่องนี้ซ้อนอยู่ในหน้าอื่นที่มีเนื้อหาของตัวเอง
   */
  function print() {
    const node = document.getElementById('van-contract-doc');
    if (!node) return;
    const win = window.open('', '_blank', 'width=900,height=1000');
    if (!win) {
      toast.error('เบราว์เซอร์บล็อกหน้าต่างใหม่ — อนุญาต pop-up ของเว็บนี้ก่อน');
      return;
    }
    const styles = [...document.querySelectorAll('link[rel="stylesheet"], style')]
      .map((el) => el.outerHTML)
      .join('');
    win.document.write(
      `<!doctype html><html lang="th"><head><meta charset="utf-8">` +
        `<title>สัญญาใช้บริการ ${state?.contract?.customerName ?? ''}</title>${styles}` +
        `<style>body{background:#fff;margin:0}@page{margin:14mm}</style></head>` +
        `<body>${node.outerHTML}</body></html>`
    );
    win.document.close();
    // รอให้ฟอนต์และรูปลายเซ็นโหลดเสร็จก่อน ไม่งั้นหน้าที่พิมพ์ออกมาจะขาดลายเซ็น
    win.addEventListener('load', () => {
      win.focus();
      win.print();
    });
  }

  function download() {
    const contract = state?.contract;
    if (!contract) return;
    // ดาวน์โหลดเป็นไฟล์ HTML ที่เปิดอ่านและสั่งพิมพ์เป็น PDF ได้เอง — ไม่ต้องพึ่ง
    // ไลบรารีสร้าง PDF ที่ยังฝังฟอนต์ไทยได้ไม่ดีนัก และได้ไฟล์ที่ค้นข้อความได้จริง
    const node = document.getElementById('van-contract-doc');
    const styles = [...document.querySelectorAll('link[rel="stylesheet"], style')]
      .map((el) => el.outerHTML)
      .join('');
    const html =
      `<!doctype html><html lang="th"><head><meta charset="utf-8">` +
      `<title>สัญญาใช้บริการ ${contract.customerName}</title>${styles}` +
      `<style>body{background:#fff;margin:0}@page{margin:14mm}</style></head>` +
      `<body>${node?.outerHTML ?? ''}</body></html>`;

    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `สัญญาใช้บริการ-${contract.customerName}-${String(contract.signedAt).slice(0, 10)}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div
      className={`fixed inset-0 z-50 bg-black/50 grid place-items-center ${fullscreen ? '' : 'p-4'}`}
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        // เต็มจอแล้วไม่ให้ปิดด้วยการคลิกพื้นหลัง — ลูกค้ากำลังเซ็นอยู่ พลาดไปนิดเดียวงานหาย
        if (!fullscreen && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={
          fullscreen
            ? 'card w-full h-dvh max-h-none rounded-none flex flex-col'
            : 'card w-full max-w-3xl max-h-[92dvh] flex flex-col'
        }
      >
        <div className="card-header shrink-0">
          <div className="min-w-0">
            <h3 className="card-title">
              {step === 'done' ? 'สัญญาใช้บริการ' : 'เซ็นสัญญาใช้บริการ'}
            </h3>
            <p className="text-xs text-[var(--color-ink-muted)] truncate">
              งาน #{bookingId} · {booking.customerName ?? 'ไม่ระบุชื่อลูกค้า'}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {step === 'done' ? (
              <>
                <button className="btn btn-ghost btn-sm" onClick={download}>
                  <Download size={14} /> ดาวน์โหลด
                </button>
                <button className="btn btn-secondary btn-sm" onClick={print}>
                  <Printer size={14} /> พิมพ์
                </button>
              </>
            ) : null}
            <button
              className="btn btn-ghost btn-sm px-2"
              onClick={() => setFullscreen((v) => !v)}
              aria-label={fullscreen ? 'ย่อหน้าต่าง' : 'ขยายเต็มจอ'}
              title={fullscreen ? 'ย่อลง' : 'ขยายเต็มจอ — อ่านเงื่อนไขทั้งฉบับแล้วเซ็นได้เลย'}
            >
              {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="card-body overflow-auto grow">
          {state === null ? (
            <p className="flex items-center justify-center gap-2 py-10 text-sm text-[var(--color-ink-muted)]">
              <LoaderCircle size={15} className="animate-spin" /> กำลังโหลด…
            </p>
          ) : step === 'type' ? (
            <>
              {!state.canSign ? (
                <p className="rounded-lg px-3 py-2.5 mb-4 text-sm bg-[var(--color-warn-soft)] text-[var(--color-warn)]">
                  {state.reason ?? 'งานนี้เซ็นสัญญาไม่ได้'}
                </p>
              ) : null}
              <p className="text-sm text-[var(--color-ink-soft)] mb-4">
                เลือกประเภทการเดินทาง — เงื่อนไขค่าบริการของสองแบบนี้ต่างกัน
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {CONTRACT_TYPES.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    disabled={!state.canSign}
                    onClick={() => {
                      setType(t.key);
                      setStep('sign');
                    }}
                    className="text-start rounded-xl border-2 border-[var(--color-line-strong)] p-4
                               hover:border-[var(--color-brand)] disabled:opacity-50 transition-colors"
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      {t.key === 'metro' ? <Building2 size={17} /> : <MapPinned size={17} />}
                      {t.label}
                    </span>
                    <span className="block text-sm text-[var(--color-ink-soft)] mt-1.5">{t.hint}</span>
                  </button>
                ))}
              </div>
            </>
          ) : step === 'sign' ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="field mb-0 sm:col-span-2">
                  <label className="label" htmlFor="ct-name">
                    ชื่อผู้เช่า / ผู้ใช้บริการ <span className="text-[var(--color-danger)]">*</span>
                  </label>
                  <input
                    id="ct-name"
                    className="input"
                    value={form.customerName}
                    onChange={(e) => setForm((f) => ({ ...f, customerName: e.target.value }))}
                  />
                </div>
                <div className="field mb-0">
                  <label className="label" htmlFor="ct-start">วันรับรถ</label>
                  <input
                    id="ct-start"
                    type="date"
                    className="input"
                    value={form.rentalStart}
                    onChange={(e) => setForm((f) => ({ ...f, rentalStart: e.target.value }))}
                  />
                </div>
                <div className="field mb-0">
                  <label className="label" htmlFor="ct-end">วันคืนรถ</label>
                  <input
                    id="ct-end"
                    type="date"
                    className="input"
                    value={form.rentalEnd}
                    min={form.rentalStart || undefined}
                    onChange={(e) => setForm((f) => ({ ...f, rentalEnd: e.target.value }))}
                  />
                  <p className="hint">{days ? `รวม ${days} วัน` : ' '}</p>
                </div>
                <div className="field mb-0 sm:col-span-2">
                  <label className="label" htmlFor="ct-pickup">จุดนัดรับรถ</label>
                  <input
                    id="ct-pickup"
                    className="input"
                    value={form.pickupLocation}
                    onChange={(e) => setForm((f) => ({ ...f, pickupLocation: e.target.value }))}
                  />
                </div>
              </div>

              {/* เอกสารฉบับเต็มให้ลูกค้าอ่านก่อนเซ็น — ไม่ใช่แค่ติ๊กยอมรับโดยไม่เห็นอะไร
                  ย่ออยู่จะกางในกล่องเลื่อนได้ เต็มจอจะกางทั้งฉบับให้อ่านรวดเดียว */}
              <div
                className={`rounded-xl border border-[var(--color-line)] bg-[var(--color-surface-muted)] ${
                  fullscreen ? '' : 'max-h-72 overflow-auto'
                }`}
              >
                <VanContractDoc terms={terms} contract={{ ...form, totalDays: days }} />
              </div>

              <div>
                <p className="label">
                  ลายเซ็นผู้เช่า <span className="text-[var(--color-danger)]">*</span>
                </p>
                {/* เต็มจอให้กรอบเซ็นสูงขึ้น — เซ็นด้วยนิ้วบนกรอบเตี้ย ๆ ลายเซ็นออกมาไม่เหมือนจริง */}
                <SignaturePad ref={padRef} onChange={setHasInk} height={fullscreen ? 260 : 180} />
                <p className="hint">
                  ให้ลูกค้าเซ็นบนหน้าจอนี้ได้เลย — ใช้นิ้วหรือปากกาก็ได้
                  {fullscreen ? '' : ' · กดปุ่มขยายมุมขวาบนเพื่ออ่านเงื่อนไขทั้งฉบับ'}
                </p>
              </div>

              <div className="flex justify-between gap-2">
                <button className="btn btn-ghost btn-sm" onClick={() => setStep('type')}>
                  ย้อนกลับ
                </button>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={sign}
                  disabled={busy || !hasInk || !form.customerName.trim()}
                >
                  {busy ? <LoaderCircle size={14} className="animate-spin" /> : <PenLine size={14} />}
                  บันทึกสัญญา
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="flex items-center gap-2 text-sm rounded-lg px-3 py-2.5 bg-[var(--color-ok-soft)] text-[var(--color-ok)]">
                <CircleCheck size={16} />
                ลูกค้าเซ็นสัญญาแล้ว — ดาวน์โหลดหรือสั่งพิมพ์ได้จากปุ่มด้านบน
              </p>

              <div id="van-contract-doc" className={fullscreen ? '' : 'text-sm'}>
                <VanContractDoc terms={terms} contract={state.contract} />
              </div>

              <div className="flex justify-end">
                <button className="btn btn-ghost btn-sm text-[var(--color-danger)]" onClick={cancelContract} disabled={busy}>
                  <Trash2 size={14} /> ยกเลิกสัญญาฉบับนี้
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
