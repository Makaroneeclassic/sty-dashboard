'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, Trash2 } from 'lucide-react';

/**
 * ปุ่มลบสถานที่
 *
 * ยืนยันสองจังหวะในปุ่มเดียว (กดครั้งแรก = ถามยืนยัน) แทนการเด้ง dialog —
 * การลบสถานที่ไม่ได้ทำบ่อยแต่ก็ไม่ได้อันตรายถึงขั้นต้องพิมพ์ชื่อยืนยัน และ
 * สถานที่ที่เคยมีงานแล้วฝั่งเซิร์ฟเวอร์จะปิดใช้งานให้แทนการลบจริงอยู่แล้ว
 */
export default function VenueActions({ venue }) {
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (!armed) {
      setArmed(true);
      setTimeout(() => setArmed(false), 4000);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/venue/${venue.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ลบไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'ลบแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
      setArmed(false);
    }
  }

  return (
    <button
      type="button"
      onClick={remove}
      disabled={busy}
      className={`btn btn-sm ${armed ? 'btn-danger' : 'btn-ghost'}`}
      title={`ลบ ${venue.name}`}
    >
      {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Trash2 size={14} />}
      {armed ? 'กดอีกครั้งเพื่อลบ' : 'ลบ'}
    </button>
  );
}
