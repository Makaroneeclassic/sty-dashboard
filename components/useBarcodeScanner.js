'use client';

import { useEffect, useRef } from 'react';
import { looksLikeScan, SCAN_IDLE_MS } from '@/lib/barcode-keyboard';

/**
 * จับการยิงบาร์โค้ดทั้งหน้า — ใช้ได้ทั้งกับเครื่องที่ส่ง Enter ต่อท้ายและที่ไม่ส่ง
 *
 * - focus อยู่ในช่องที่ส่ง `inputRef` มา: ตัวอักษรเข้าช่องตามปกติ ถ้ามาเป็นชุดถี่ ๆ แบบ
 *   เครื่องยิงแล้วหยุด ระบบส่งค้นหาให้เองโดยไม่ต้องรอ Enter
 * - focus ไม่ได้อยู่ในช่องพิมพ์ใดเลย (เพิ่งคลิกตาราง ฯลฯ): เก็บตัวอักษรที่มาเป็นชุดถี่ ๆ
 *   แล้วส่งค้นหาเหมือนกัน พนักงานไม่ต้องคลิกกลับไปที่ช่องยิงก่อนยิงทุกครั้ง
 * - focus อยู่ในช่องพิมพ์อื่น (ฟอร์มแก้ไข): ไม่ยุ่ง
 *
 * @param {{ onScan: (code:string)=>void, inputRef?: React.RefObject<HTMLInputElement>, enabled?: boolean }} opts
 */
export default function useBarcodeScanner({ onScan, inputRef, enabled = true }) {
  const state = useRef({ text: '', times: [], timer: null });
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return undefined;
    const s = state.current;

    const reset = () => {
      clearTimeout(s.timer);
      s.text = '';
      s.times = [];
    };

    const flush = (fromInput) => {
      const code = (fromInput ? inputRef?.current?.value : s.text)?.trim();
      const scanned = looksLikeScan(s.times);
      reset();
      if (scanned && code) onScanRef.current(code);
    };

    const onKeyDown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target;
      const inOurInput = inputRef?.current && target === inputRef.current;
      const editable = target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (editable && !inOurInput) return; // ช่องอื่นในฟอร์ม — ไม่ยุ่ง

      if (e.key === 'Enter') {
        // ช่องของเราจัดการ Enter เองผ่าน onSubmit ของฟอร์ม
        if (!inOurInput && s.text && looksLikeScan(s.times)) {
          e.preventDefault();
          flush(false);
        } else if (inOurInput) {
          reset();
        }
        return;
      }
      if (e.key.length !== 1) return;

      s.times.push(e.timeStamp);
      if (!inOurInput) s.text += e.key;
      clearTimeout(s.timer);
      s.timer = setTimeout(() => flush(inOurInput), SCAN_IDLE_MS);
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      reset();
    };
  }, [enabled, inputRef]);
}
