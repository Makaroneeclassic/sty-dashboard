'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Eraser } from 'lucide-react';

/**
 * ช่องเซ็นชื่อด้วยลายมือ
 *
 * วาดลงบน <canvas> ด้วย Pointer Events ตัวเดียว จึงรองรับทั้งเมาส์ นิ้ว และปากกา iPad
 * โดยไม่ต้องเขียนแยกสามชุด แล้วอ่านออกมาเป็น data URL (PNG)
 *
 * canvas ถูกตั้งความละเอียดตาม devicePixelRatio ลายเซ็นบนจอ Retina จึงไม่แตกเวลาพิมพ์
 * ลงเอกสาร — และตั้งใหม่เมื่อขนาดกล่องเปลี่ยน (หมุนจอ/เปลี่ยนขนาดหน้าต่าง) เพราะ
 * canvas ที่ไม่ได้ตั้งใหม่จะวาดเพี้ยนตำแหน่งไปจากจุดที่นิ้วแตะจริง
 *
 * ใช้ ref เพื่ออ่านค่า: ref.current.toDataURL() · ref.current.clear() · ref.current.isEmpty()
 */
const SignaturePad = forwardRef(function SignaturePad(
  { height = 180, onChange, disabled = false, className = '' },
  ref
) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  const [hasInk, setHasInk] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const setup = () => {
      const ratio = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width) return;

      // เก็บลายที่วาดไว้ก่อนตั้งขนาดใหม่ ไม่งั้นหมุนจอแล้วลายเซ็นหาย
      const previous = dirty.current ? canvas.toDataURL('image/png') : null;

      canvas.width = Math.round(rect.width * ratio);
      canvas.height = Math.round(rect.height * ratio);

      const ctx = canvas.getContext('2d');
      ctx.scale(ratio, ratio);
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#0f172a';

      if (previous) {
        const img = new Image();
        img.onload = () => ctx.drawImage(img, 0, 0, rect.width, rect.height);
        img.src = previous;
      }
    };

    setup();
    const observer = new ResizeObserver(setup);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  function pointOf(event) {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function startDraw(event) {
    if (disabled) return;
    event.preventDefault();
    const ctx = canvasRef.current.getContext('2d');
    const { x, y } = pointOf(event);
    ctx.beginPath();
    ctx.moveTo(x, y);
    drawing.current = true;
    canvasRef.current.setPointerCapture?.(event.pointerId);
  }

  function draw(event) {
    if (!drawing.current || disabled) return;
    event.preventDefault();
    const ctx = canvasRef.current.getContext('2d');
    const { x, y } = pointOf(event);
    ctx.lineTo(x, y);
    ctx.stroke();
    if (!dirty.current) {
      dirty.current = true;
      setHasInk(true);
      onChange?.(true);
    }
  }

  function endDraw() {
    drawing.current = false;
  }

  function clear() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    dirty.current = false;
    setHasInk(false);
    onChange?.(false);
  }

  useImperativeHandle(ref, () => ({
    clear,
    isEmpty: () => !dirty.current,
    toDataURL: () => (dirty.current ? canvasRef.current?.toDataURL('image/png') : null),
  }));

  return (
    <div className={`relative ${className}`}>
      <canvas
        ref={canvasRef}
        style={{ height, touchAction: 'none' }}
        className={`w-full rounded-lg border-2 border-dashed bg-white ${
          hasInk ? 'border-[var(--color-brand)]' : 'border-[var(--color-line-strong)]'
        } ${disabled ? 'opacity-60' : 'cursor-crosshair'}`}
        onPointerDown={startDraw}
        onPointerMove={draw}
        onPointerUp={endDraw}
        onPointerLeave={endDraw}
        onPointerCancel={endDraw}
      />
      {!hasInk ? (
        <span className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-[var(--color-ink-muted)]">
          เซ็นชื่อในกรอบนี้
        </span>
      ) : (
        <button
          type="button"
          onClick={clear}
          disabled={disabled}
          className="absolute top-2 end-2 btn btn-ghost btn-sm"
          title="ล้างลายเซ็น"
        >
          <Eraser size={14} /> ล้าง
        </button>
      )}
    </div>
  );
});

export default SignaturePad;
