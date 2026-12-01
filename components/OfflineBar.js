'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CloudUpload, LoaderCircle, WifiOff, X } from 'lucide-react';
import { clearQueue, flushQueue, pendingCount } from '@/lib/offline-queue';

/**
 * แถบสถานะออฟไลน์ + คิวรูปที่รอส่ง
 *
 * โผล่เฉพาะตอนที่มีเรื่องต้องบอกจริง ๆ (เน็ตหลุด หรือมีรูปค้างในคิว) — แถบที่อยู่
 * ตลอดเวลาจะกลายเป็นสิ่งที่คนมองข้ามภายในวันเดียว
 *
 * ลองส่งใหม่อัตโนมัติเมื่อเบราว์เซอร์แจ้งว่ากลับมาออนไลน์ และตอนเปิดหน้าใหม่ —
 * ผู้ใช้ไม่ต้องจำว่ามีอะไรค้างอยู่ แต่ยังกดส่งเองได้ถ้าไม่อยากรอ
 */
export default function OfflineBar() {
  const [online, setOnline] = useState(true);
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setCount(await pendingCount());
  }, []);

  const flush = useCallback(
    async ({ silent = false } = {}) => {
      setBusy(true);
      try {
        const result = await flushQueue();
        if (result.sent > 0 && !silent) toast.success(`ส่งรูปที่ค้างไว้ ${result.sent} รูปแล้ว`);
        if (result.failed > 0 && !silent) {
          // บอกทางออกไปด้วย — คิวที่ส่งไม่ผ่านซ้ำ ๆ มักไม่ใช่เรื่องสัญญาณ แต่เป็น
          // เซสชันหมดอายุหรือไฟล์ที่เซิร์ฟเวอร์ไม่รับ ซึ่งรอเท่าไหร่ก็ไม่หาย
          toast.error(
            `ยังส่งไม่สำเร็จ ${result.failed} รูป — ถ้ากดส่งแล้วยังไม่ไป ให้ออกแล้วเข้าระบบใหม่ หรือกดกากบาทเพื่อล้างคิวทิ้ง`
          );
        }
      } finally {
        setBusy(false);
        refresh();
      }
    },
    [refresh]
  );

  /** ทิ้งของค้างทั้งคิว — ทางออกสุดท้ายเมื่อกดส่งแล้วไม่ไปสักที */
  const discard = useCallback(async () => {
    if (!confirm(`ลบรูปที่ค้างอยู่ ${count} รูปทิ้งทั้งหมด?\n\nรูปเหล่านี้จะไม่ถูกส่งขึ้นระบบอีก`)) return;
    setBusy(true);
    try {
      await clearQueue();
      toast.success('ล้างคิวรูปที่ค้างแล้ว');
    } catch {
      toast.error('ล้างคิวไม่สำเร็จ');
    } finally {
      setBusy(false);
      refresh();
    }
  }, [count, refresh]);

  useEffect(() => {
    setOnline(navigator.onLine !== false);
    refresh();
    // เปิดหน้าแล้วลองส่งของค้างทันที (เงียบ ๆ) — ไม่ต้องรอ event ออนไลน์ซึ่งบางเครื่องไม่ยิง
    if (navigator.onLine !== false) flush({ silent: true });

    const goOnline = () => {
      setOnline(true);
      flush();
    };
    const goOffline = () => setOnline(false);

    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    window.addEventListener('offline-queue-change', refresh);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('offline-queue-change', refresh);
    };
  }, [flush, refresh]);

  // ลงทะเบียน service worker ครั้งเดียว
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);

  if (online && count === 0) return null;

  return (
    <div
      className={`no-print flex flex-wrap items-center gap-2 px-4 py-2 text-sm ${
        online
          ? 'bg-[var(--color-warn-soft)] text-[var(--color-warn)]'
          : 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
      }`}
    >
      {online ? <CloudUpload size={16} /> : <WifiOff size={16} />}
      <span className="flex-1 min-w-0">
        {online
          ? `มีรูปรอส่ง ${count} รูป — ระบบจะส่งให้อัตโนมัติ`
          : `ออฟไลน์อยู่${count > 0 ? ` · เก็บรูปไว้ให้แล้ว ${count} รูป จะส่งเมื่อกลับมามีเน็ต` : ' — บันทึกงานตอนนี้ยังไม่ได้'}`}
      </span>
      {online && count > 0 ? (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => flush()} disabled={busy}>
          {busy ? <LoaderCircle size={13} className="animate-spin" /> : null} ส่งเลย
        </button>
      ) : null}

      {count > 0 ? (
        <button
          type="button"
          className="btn btn-sm btn-ghost px-2"
          onClick={discard}
          disabled={busy}
          title="ล้างรูปที่ค้างทั้งหมด"
          aria-label="ล้างรูปที่ค้างทั้งหมด"
        >
          <X size={15} />
        </button>
      ) : null}
    </div>
  );
}
