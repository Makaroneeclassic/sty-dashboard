'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { BellRing, Download, LoaderCircle } from 'lucide-react';

/**
 * ปุ่มส่งการเตือนเคลียร์บิล และปุ่มส่งออกไฟล์
 *
 * ปกติการเตือนถูกยิงโดย cron วันละครั้ง ปุ่มนี้ไว้ให้กดเองเวลาต้องการทวงทันที
 * — กดซ้ำไม่ทำให้กลุ่ม LINE โดนยิงรัว เพราะฝั่งเซิร์ฟเวอร์กันส่งซ้ำในวันเดียวกันอยู่แล้ว
 */
export default function ReminderButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    try {
      const res = await fetch('/api/cash-advance/reminders', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ส่งการเตือนไม่สำเร็จ');
        return;
      }
      if (data.sent === 0) {
        toast.success(
          data.checked === 0
            ? 'ไม่มีรายการที่รอเคลียร์บิล'
            : 'ไม่มีรายการที่ต้องเตือนเพิ่ม (เตือนไปแล้ววันนี้ หรือยังไม่ใกล้กำหนด)'
        );
      } else {
        toast.success(`ส่งการเตือนแล้ว ${data.sent} รายการ (เลยกำหนด ${data.overdue})`);
      }
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      <a
        className="btn btn-ghost btn-sm"
        href="/api/cash-advance/export?status=completed&level=items"
        download
      >
        <Download size={15} /> ส่งออก Excel
      </a>
      <button className="btn btn-secondary btn-sm" onClick={send} disabled={busy}>
        {busy ? <LoaderCircle size={15} className="animate-spin" /> : <BellRing size={15} />}
        เตือนเคลียร์บิล
      </button>
    </div>
  );
}
