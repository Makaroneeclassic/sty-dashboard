'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { CheckCircle2, Eraser, LoaderCircle, PenLine, XCircle } from 'lucide-react';
import { CUSTOMER_SIGN } from '@/lib/tax';

/**
 * แผงยืนยันใบเสนอราคาสำหรับลูกค้า
 *
 * ลายเซ็นวาดลงบน <canvas> ด้วย Pointer Events ตัวเดียว จึงรองรับทั้งเมาส์
 * นิ้ว และปากกา iPad โดยไม่ต้องเขียนแยกสามชุด แล้วส่งเป็น data URL (PNG)
 *
 * canvas ถูกตั้งความละเอียดตาม devicePixelRatio ลายเซ็นบนจอ Retina จึงไม่แตก
 * เวลานำไปพิมพ์ลงเอกสาร
 */
export default function AcceptPanel({
  token,
  decided,
  accepted,
  acceptedByName,
  rejectReason,
  docNumber,
  /**
   * ชนิดเอกสารกำหนดคำที่ลูกค้าเห็น
   *
   * เซ็นใบเสนอราคา = ตกลงสั่งซื้อตามราคานี้ · เซ็นใบแจ้งหนี้ = รับวางบิลไว้ตั้งเบิก
   * คนละความหมายทางธุรกิจ ใช้คำเดียวกันแล้วลูกค้าเข้าใจผิดว่ากำลังตกลงอะไรอยู่
   */
  docType = 'quotation',
  issuerName,
  issuerPhone,
  issuerEmail,
}) {
  const router = useRouter();
  const canvasRef = useRef(null);
  const docLabel = (CUSTOMER_SIGN[docType] ?? CUSTOMER_SIGN.quotation).action;
  const canReject = (CUSTOMER_SIGN[docType] ?? CUSTOMER_SIGN.quotation).canReject;
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(null);
  const [mode, setMode] = useState('accept'); // accept | reject

  // ---- ตั้งค่า canvas ให้คมบนจอความละเอียดสูง ----
  useEffect(() => {
    if (decided) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ratio = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * ratio;
    canvas.height = rect.height * ratio;

    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0f172a';
  }, [decided]);

  function pointOf(event) {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function startDraw(event) {
    event.preventDefault();
    const ctx = canvasRef.current.getContext('2d');
    const { x, y } = pointOf(event);
    ctx.beginPath();
    ctx.moveTo(x, y);
    drawing.current = true;
    canvasRef.current.setPointerCapture?.(event.pointerId);
  }

  function draw(event) {
    if (!drawing.current) return;
    event.preventDefault();
    const ctx = canvasRef.current.getContext('2d');
    const { x, y } = pointOf(event);
    ctx.lineTo(x, y);
    ctx.stroke();
    if (!hasInk) setHasInk(true);
  }

  function endDraw() {
    drawing.current = false;
  }

  function clearSignature() {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  }

  async function submit(decision) {
    if (decision === 'accept') {
      if (name.trim().length < 2) {
        toast.error('กรุณากรอกชื่อ-นามสกุลผู้ยืนยัน');
        return;
      }
      if (!hasInk) {
        toast.error('กรุณาเซ็นชื่อในกรอบก่อนกดยืนยัน');
        return;
      }
    }

    setBusy(decision);
    try {
      const res = await fetch(`/api/public/quotation/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          decision,
          name: name.trim(),
          note: note.trim(),
          signature: decision === 'accept' ? canvasRef.current.toDataURL('image/png') : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ส่งข้อมูลไม่สำเร็จ');
        return;
      }
      toast.success(decision === 'accept' ? `${docLabel}เรียบร้อย` : 'ส่งคำตอบเรียบร้อย');
      router.refresh();
    } catch {
      toast.error('เชื่อมต่อไม่ได้ กรุณาลองใหม่');
    } finally {
      setBusy(null);
    }
  }

  // ---- ตอบกลับไปแล้ว ----
  if (decided) {
    return (
      <div className="card mt-5">
        <div className="card-body text-center space-y-2">
          {accepted ? (
            <>
              <CheckCircle2 size={32} className="mx-auto text-[var(--color-ok)]" />
              <h2 className="text-lg font-bold">{docLabel}เรียบร้อยแล้ว</h2>
              <p className="text-sm text-[var(--color-ink-soft)]">
                ขอบคุณครับ — {issuerName ?? 'ผู้ขาย'} ได้รับการยืนยันจาก{' '}
                <strong>{acceptedByName}</strong> แล้ว
                {docType === 'quotation' ? ' และจะติดต่อกลับเพื่อดำเนินการต่อ' : ''}
                <br />
                บันทึกเอกสารที่เซ็นแล้วเป็น PDF หรือรูปภาพ หรือสั่งพิมพ์ได้จากปุ่มด้านบน
              </p>
            </>
          ) : (
            <>
              <XCircle size={32} className="mx-auto text-[var(--color-ink-muted)]" />
              <h2 className="text-lg font-bold">บันทึกคำตอบเรียบร้อยแล้ว</h2>
              <p className="text-sm text-[var(--color-ink-soft)]">
                {rejectReason ? `หมายเหตุ: ${rejectReason}` : 'ขอบคุณที่แจ้งให้ทราบครับ'}
              </p>
            </>
          )}
          <p className="text-xs text-[var(--color-ink-muted)] pt-2">
            หากต้องการแก้ไข กรุณาติดต่อ {issuerPhone ? `โทร. ${issuerPhone}` : ''}{' '}
            {issuerEmail ? `· ${issuerEmail}` : ''}
          </p>
        </div>
      </div>
    );
  }

  // ---- ยังไม่ตอบ ----
  return (
    <div className="card mt-5">
      <div className="card-header">
        <h2 className="card-title flex items-center gap-2">
          <PenLine size={16} /> {docLabel} {docNumber}
        </h2>
      </div>

      <div className="card-body space-y-4">
        {/* ใบเสร็จ/ใบกำกับภาษีเป็นเอกสารที่เกิดขึ้นแล้ว — ลูกค้าเซ็นรับอย่างเดียว ไม่มี "ไม่ตกลง" */}
        {canReject ? (
          <div className="flex gap-2">
            <button
              className={`btn btn-sm ${mode === 'accept' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setMode('accept')}
            >
              {docType === 'quotation' ? 'ยืนยันสั่งซื้อ' : 'เซ็นรับ'}
            </button>
            <button
              className={`btn btn-sm ${mode === 'reject' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setMode('reject')}
            >
              ยังไม่ตกลง
            </button>
          </div>
        ) : null}

        {mode === 'accept' ? (
          <>
            <div className="field">
              <label className="label" htmlFor="acc-name">
                ชื่อ-นามสกุลผู้ยืนยัน <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input
                id="acc-name"
                className="input"
                placeholder="เช่น สมชาย ใจดี"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="field">
              <label className="label">
                ลายเซ็น <span className="text-[var(--color-danger)]">*</span>
              </label>
              <div className="relative rounded-lg border-2 border-dashed border-[var(--color-line-strong)] bg-white">
                <canvas
                  ref={canvasRef}
                  className="w-full h-40 touch-none cursor-crosshair rounded-lg"
                  onPointerDown={startDraw}
                  onPointerMove={draw}
                  onPointerUp={endDraw}
                  onPointerLeave={endDraw}
                  onPointerCancel={endDraw}
                />
                {!hasInk ? (
                  <span className="absolute inset-0 grid place-items-center pointer-events-none text-sm text-slate-400">
                    เซ็นชื่อในกรอบนี้ด้วยเมาส์ นิ้ว หรือปากกา
                  </span>
                ) : null}
              </div>
              <div className="flex justify-end mt-1.5">
                <button type="button" className="btn btn-ghost btn-sm" onClick={clearSignature} disabled={!hasInk}>
                  <Eraser size={14} /> ล้างลายเซ็น
                </button>
              </div>
            </div>
          </>
        ) : null}

        <div className="field">
          <label className="label" htmlFor="acc-note">
            หมายเหตุถึงผู้ขาย {mode === 'reject' ? '' : '(ถ้ามี)'}
          </label>
          <textarea
            id="acc-note"
            className="textarea min-h-20"
            placeholder={
              mode === 'accept'
                ? 'เช่น ขอเริ่มงานสัปดาห์หน้า / ขอออกใบกำกับภาษีในนามบริษัท'
                : 'เช่น ขอเปรียบเทียบราคาก่อน / ขอปรับจำนวนรายการ'
            }
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <button
          className={`btn w-full ${mode === 'accept' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => submit(mode)}
          disabled={Boolean(busy)}
        >
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
          {mode === 'accept' ? 'ยืนยันและส่งกลับผู้ขาย' : 'ส่งคำตอบกลับผู้ขาย'}
        </button>

        <p className="text-xs text-[var(--color-ink-muted)] text-center leading-relaxed">
          เมื่อกดยืนยัน ระบบจะบันทึกชื่อ ลายเซ็น วันเวลา และแจ้งกลับไปยัง{issuerName ?? 'ผู้ขาย'}ทันที
          <br />
          ยืนยันได้ครั้งเดียว — หากต้องการแก้ไขภายหลัง กรุณาติดต่อผู้ขายโดยตรง
        </p>
      </div>
    </div>
  );
}
