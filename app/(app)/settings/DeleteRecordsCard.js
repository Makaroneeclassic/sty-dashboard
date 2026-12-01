'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { LoaderCircle, Trash2 } from 'lucide-react';
import { Card } from '@/components/ui';

/**
 * สวิตช์เปิดปุ่มลบรายการทั้งระบบ
 *
 * ปิดไว้เป็นค่าตั้งต้น — การลบข้ามทุกฟีเจอร์เป็นอำนาจที่กว้างมาก ควรเปิดตอนที่
 * ตั้งใจจะเก็บกวาดข้อมูลจริง แล้วปิดกลับ จะได้ไม่มีปุ่มลบค้างอยู่ท้ายทุกแถวให้
 * กดพลาดระหว่างใช้งานประจำวัน
 *
 * สลับให้เห็นทันทีแล้วค่อยบันทึกเบื้องหลัง เหมือนสวิตช์สิทธิ์ในหน้าพนักงาน
 * ถ้าบันทึกไม่ผ่านจะย้อนกลับพร้อมบอกเหตุผล
 */
export default function DeleteRecordsCard({ initialEnabled }) {
  const [enabled, setEnabled] = useState(Boolean(initialEnabled));
  const [busy, setBusy] = useState(false);

  async function toggle() {
    const next = !enabled;
    setEnabled(next);
    setBusy(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        // ค่าว่างแปลว่า "ล้างค่า" ในระบบตั้งค่า ซึ่งตรงกับความหมายว่าปิดพอดี
        body: JSON.stringify({ 'records.deleteEnabled': next ? '1' : '' }),
      });
      const body = await res.json();
      if (!res.ok) {
        setEnabled(!next);
        toast.error(body.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(next ? 'เปิดปุ่มลบรายการแล้ว' : 'ปิดปุ่มลบรายการแล้ว');
    } catch {
      setEnabled(!next);
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="การลบรายการ">
      <div className="flex items-start gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="เปิดปุ่มลบรายการ"
          onClick={toggle}
          disabled={busy}
          className={`relative w-11 h-6 rounded-full shrink-0 mt-0.5 transition-colors disabled:opacity-50 ${
            enabled ? 'bg-[var(--color-ok)]' : 'bg-[var(--color-line-strong)]'
          }`}
        >
          <span
            className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
              enabled ? 'start-[1.375rem]' : 'start-0.5'
            }`}
          />
        </button>

        <div className="min-w-0 text-sm">
          <p className="font-medium flex items-center gap-1.5">
            <Trash2 size={14} className="text-[var(--color-ink-muted)]" />
            เปิดปุ่มลบรายการ (เฉพาะเจ้าของระบบ)
            {busy ? <LoaderCircle size={13} className="animate-spin text-[var(--color-ink-muted)]" /> : null}
          </p>
          <p className="mt-1 text-[var(--color-ink-soft)] leading-relaxed">
            เปิดแล้วจะมีกากบาทเล็ก ๆ ท้ายแถวของทุกรายการทั่วทั้งระบบ กดแล้วถามยืนยันก่อนเสมอ
            และบอกด้วยว่ามีข้อมูลอื่นผูกอยู่เท่าไร
          </p>
          <p className="mt-2 text-xs text-[var(--color-ink-muted)] leading-relaxed">
            ลบแล้วรายการจะหายจากทุกหน้า แต่ข้อมูลยังอยู่ในระบบและกู้คืนได้ —
            ทุกการลบถูกบันทึกไว้ในบันทึกการใช้งานว่าใครลบอะไรเมื่อไร
            {' '}รายการที่มีผลทางบัญชีไปแล้ว (รับเงินแล้ว · เบิกวัตถุดิบแล้ว) จะลบไม่ได้แม้เปิดสวิตช์นี้
          </p>
        </div>
      </div>
    </Card>
  );
}
