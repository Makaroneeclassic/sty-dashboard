'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, LoaderCircle, X, Zap, ZapOff } from 'lucide-react';

/**
 * ปุ่มสแกนบาร์โค้ดด้วยกล้องมือถือ — ใช้แทนเครื่องยิง (DS2208) ตอนเดินอยู่ในร้าน/คลัง
 *
 * ส่งรหัสที่อ่านได้เข้า `onDetect` ตัวเดียวกับที่เครื่องยิงใช้ (useBarcodeScanner) หน้าเดิม
 * จึงทำงานต่อเหมือนยิงด้วยเครื่องทุกอย่าง
 *
 * ตัวอ่าน:
 *   1. BarcodeDetector ของเบราว์เซอร์ (Chrome บน Android) — เร็วและแม่นที่สุด
 *   2. @zxing/browser — สำหรับ iPhone/Safari ที่ไม่มีตัวข้อ 1 · โหลดตอนกดปุ่มเท่านั้น ไม่ถ่วงหน้าแรก
 *
 * กล้องเปิดได้เฉพาะหน้า https (หรือ localhost) — เบราว์เซอร์บังคับ ไม่ใช่ข้อจำกัดของเรา
 *
 * @param {object} props
 * @param {(code: string) => void} props.onDetect
 * @param {boolean} [props.continuous] สแกนต่อเนื่องไม่ปิดกล้อง (POS · นับสต็อก) — รหัสเดิมซ้ำภายใน 1.5 วินาทีไม่นับ
 * @param {string} [props.label] ข้อความบนปุ่ม (ไม่ใส่ = ไอคอนอย่างเดียว)
 * @param {string} [props.className]
 * @param {boolean} [props.disabled]
 */
export default function CameraScanButton({ onDetect, continuous = false, label = '', className = '', disabled = false, title = 'สแกนด้วยกล้อง' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className || 'btn btn-secondary btn-sm px-2.5'}
        onClick={() => setOpen(true)}
        disabled={disabled}
        title={title}
        aria-label={title}
      >
        <Camera size={16} />
        {label ? <span>{label}</span> : null}
      </button>
      {open ? <ScannerOverlay continuous={continuous} onDetect={onDetect} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** รูปแบบที่ร้านเจอจริง — จำกัดไว้ให้ zxing อ่านเร็วขึ้น */
const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code'];

function ScannerOverlay({ continuous, onDetect, onClose }) {
  const videoRef = useRef(null);
  const stopRef = useRef(() => {});
  const lastRef = useRef({ code: '', at: 0 });
  /**
   * callback ทุกตัวเก็บใน ref — กล้องต้องเปิด "ครั้งเดียว" ต่อการกดปุ่ม
   *
   * เดิม effect ที่เปิดกล้องผูกกับ onClose ซึ่งถูกสร้างใหม่ทุกครั้งที่หน้า POS อัปเดต →
   * ปิดกล้องแล้วขอใหม่ทันที ระหว่างที่ตัวเก่ายังปล่อยไม่เสร็จ Android ตอบ NotReadableError
   * ("กล้องถูกใช้อยู่") ทั้งที่ไม่มีแอปอื่นเปิด
   */
  const onDetectRef = useRef(onDetect);
  onDetectRef.current = onDetect;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const continuousRef = useRef(continuous);
  continuousRef.current = continuous;

  const [status, setStatus] = useState('starting'); // starting | scanning | error
  const [error, setError] = useState('');
  const [last, setLast] = useState('');
  const [torch, setTorch] = useState({ supported: false, on: false });

  const handle = useCallback(
    (raw) => {
      const code = String(raw ?? '').trim();
      if (!code) return;
      const now = Date.now();
      if (code === lastRef.current.code && now - lastRef.current.at < 1500) return;
      lastRef.current = { code, at: now };
      navigator.vibrate?.(60);
      setLast(code);
      onDetectRef.current?.(code);
      if (!continuousRef.current) onCloseRef.current?.();
    },
    []
  );

  useEffect(() => {
    let cancelled = false;

    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setError('เบราว์เซอร์นี้เปิดกล้องไม่ได้ — ต้องเปิดเว็บผ่าน https และใช้ Chrome หรือ Safari');
        return;
      }
      let stream;
      try {
        stream = await openCamera();
      } catch (err) {
        setStatus('error');
        setError(cameraErrorText(err));
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const video = videoRef.current;
      video.srcObject = stream;
      video.setAttribute('playsinline', 'true'); // iPhone: ไม่เด้งเต็มจอ
      await video.play().catch(() => {});

      const track = stream.getVideoTracks()[0];
      const caps = track?.getCapabilities?.() ?? {};
      if (caps.torch) setTorch({ supported: true, on: false });

      let stopLoop = () => {};
      if ('BarcodeDetector' in window) {
        stopLoop = await nativeLoop(video, handle);
      } else {
        stopLoop = await zxingLoop(video, handle);
      }
      stopRef.current = () => {
        stopLoop();
        stream.getTracks().forEach((t) => t.stop());
      };
      if (cancelled) stopRef.current();
      else setStatus('scanning');
    }

    start().catch(() => {
      setStatus('error');
      setError('เริ่มตัวอ่านบาร์โค้ดไม่สำเร็จ — ลองรีเฟรชหน้าแล้วกดใหม่');
    });

    return () => {
      cancelled = true;
      stopRef.current();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- เปิดกล้องครั้งเดียวต่อการเปิดหน้าต่าง (ดูหมายเหตุที่ onCloseRef)
  }, []);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onCloseRef.current?.();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  async function toggleTorch() {
    const track = videoRef.current?.srcObject?.getVideoTracks?.()[0];
    if (!track) return;
    const next = !torch.on;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      setTorch({ supported: true, on: next });
    } catch {
      setTorch({ supported: false, on: false });
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[80] bg-black flex flex-col text-white" role="dialog" aria-label="สแกนบาร์โค้ด">
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <span className="text-sm font-medium">{continuous ? 'สแกนต่อเนื่อง — ส่องทีละชิ้น' : 'ส่องบาร์โค้ดให้อยู่ในกรอบ'}</span>
        <div className="flex items-center gap-2">
          {torch.supported ? (
            <button type="button" className="rounded-full bg-white/15 p-2" onClick={toggleTorch} aria-label="ไฟฉาย">
              {torch.on ? <ZapOff size={18} /> : <Zap size={18} />}
            </button>
          ) : null}
          <button type="button" className="rounded-full bg-white/15 p-2" onClick={onClose} aria-label="ปิดกล้อง">
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="relative flex-1 overflow-hidden">
        <video ref={videoRef} className="absolute inset-0 w-full h-full object-cover" muted playsInline />
        {status === 'scanning' ? (
          <div className="absolute inset-0 grid place-items-center pointer-events-none">
            <div className="w-[78%] max-w-md aspect-[2/1] rounded-xl border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] relative">
              <span className="absolute inset-x-3 top-1/2 h-0.5 bg-red-500/80" />
            </div>
          </div>
        ) : null}
        {status === 'starting' ? (
          <div className="absolute inset-0 grid place-items-center">
            <LoaderCircle size={28} className="animate-spin" />
          </div>
        ) : null}
        {status === 'error' ? (
          <div className="absolute inset-0 grid place-items-center p-6">
            <p className="max-w-sm text-center text-sm leading-relaxed bg-white/10 rounded-xl p-4">{error}</p>
          </div>
        ) : null}
      </div>

      <div className="px-4 py-3 text-center text-sm min-h-12">
        {last ? (
          <span>
            อ่านได้: <b className="tnum">{last}</b>
          </span>
        ) : (
          <span className="text-white/70">ถือห่างประมาณ 10–20 ซม. ให้แสงพอ ถ้ามืดกดไฟฉาย</span>
        )}
      </div>
    </div>,
    document.body
  );
}

/**
 * เปิดกล้องหลัง — ลองจากเงื่อนไขเข้มไปหาหลวม
 *
 * บางเครื่อง (Android บางรุ่น · แท็บเล็ต · โน้ตบุ๊กที่เคาน์เตอร์) ปฏิเสธความละเอียดที่ขอ
 * หรือไม่มีกล้องหลัง แล้วโยน NotReadableError / OverconstrainedError ทั้งที่กล้องว่าง —
 * ขอใหม่แบบไม่ระบุอะไรเลยมักเปิดได้ ส่วน "ไม่อนุญาต" ไม่ต้องลองซ้ำ (ผลเหมือนเดิม)
 */
async function openCamera() {
  const attempts = [
    { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    { facingMode: { ideal: 'environment' } },
    true,
  ];
  let last;
  for (const video of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: false, video });
    } catch (err) {
      last = err;
      if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') break;
    }
  }
  throw last;
}

/** ข้อความที่บอกได้จริงว่าเปิดไม่ได้เพราะอะไร — ต่อท้ายชื่อ error ไว้ให้ส่งมาให้ช่างดูได้ */
function cameraErrorText(err) {
  const name = err?.name || 'Error';
  const inApp = /Line\/|FBAN|FBAV|Instagram/i.test(navigator.userAgent);
  if (inApp) {
    return 'เปิดกล้องในเบราว์เซอร์ของแอป LINE/Facebook ไม่ได้ — กด ⋯ แล้วเลือก “เปิดในเบราว์เซอร์” (Chrome หรือ Safari) แล้วลองใหม่';
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'ไม่ได้รับอนุญาตให้ใช้กล้อง — กดรูปกุญแจข้างช่อง URL › การอนุญาต/ตั้งค่าเว็บไซต์ › กล้อง = อนุญาต แล้วรีเฟรชหน้า (iPhone: ตั้งค่า › Safari › กล้อง = อนุญาต)';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return `ไม่พบกล้องที่ใช้ได้ในเครื่องนี้ (${name})`;
  if (name === 'NotReadableError' || name === 'AbortError') {
    return `ระบบปฏิบัติการไม่ยอมให้เบราว์เซอร์ใช้กล้อง (${name}) — ปิดแท็บอื่นที่เปิดกล้อง หรือปิด-เปิดเบราว์เซอร์ใหม่ ถ้ายังไม่ได้ให้รีสตาร์ทเครื่อง`;
  }
  return `เปิดกล้องไม่ได้ (${name}${err?.message ? `: ${err.message}` : ''})`;
}

/** Chrome Android — BarcodeDetector ในตัว อ่านทุก ~150 ms */
async function nativeLoop(video, onCode) {
  let formats = NATIVE_FORMATS;
  try {
    const supported = await window.BarcodeDetector.getSupportedFormats();
    formats = NATIVE_FORMATS.filter((f) => supported.includes(f));
  } catch {
    // บางเครื่องไม่มี getSupportedFormats — ใช้ชุดเต็ม
  }
  const detector = new window.BarcodeDetector({ formats });
  let alive = true;
  let timer = null;
  const tick = async () => {
    if (!alive) return;
    if (video.readyState >= 2) {
      try {
        const found = await detector.detect(video);
        if (alive && found?.[0]?.rawValue) onCode(found[0].rawValue);
      } catch {
        // เฟรมที่อ่านไม่ได้ ข้ามไป
      }
    }
    if (alive) timer = setTimeout(tick, 150);
  };
  tick();
  return () => {
    alive = false;
    clearTimeout(timer);
  };
}

/** iPhone / เบราว์เซอร์ที่ไม่มี BarcodeDetector — zxing อ่านจาก video ตัวเดียวกัน */
async function zxingLoop(video, onCode) {
  const [{ BrowserMultiFormatReader }, { DecodeHintType, BarcodeFormat }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library'),
  ]);
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
    BarcodeFormat.CODE_128,
    BarcodeFormat.CODE_39,
    BarcodeFormat.CODE_93,
    BarcodeFormat.ITF,
    BarcodeFormat.CODABAR,
    BarcodeFormat.QR_CODE,
  ]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 150 });
  const controls = await reader.decodeFromVideoElement(video, (result) => {
    if (result) onCode(result.getText());
  });
  return () => controls.stop();
}
