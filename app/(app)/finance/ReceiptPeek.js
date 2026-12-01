'use client';

import { useState } from 'react';
import { Paperclip } from 'lucide-react';
import SlipViewer from '@/components/SlipViewer';

/**
 * คลิปหนีบท้ายชื่อรายการในตารางเบิกจ่าย — กดแล้วเปิดดูใบเสร็จได้เลย
 *
 * เดิมเป็นแค่ไอคอนบอกสถานะว่า "ใบนี้แนบบิลแล้ว" ต้องกดเข้าไปในใบก่อนถึงจะดูได้
 * แต่คนอนุมัติที่ไล่ตรวจทั้งตารางอยากเห็นบิลเทียบกับยอดในแถวนั้น ๆ ทันที —
 * การเข้าออกรายละเอียดทีละใบทำให้เสียจังหวะและเผลอข้ามใบ
 *
 * บิลหลายหน้าเปิดต่อกันได้ในกล่องเดียว (ปุ่มถัดไป/ก่อนหน้า และปุ่มลูกศรบนคีย์บอร์ด)
 */
export default function ReceiptPeek({ receipts = [], claimNo }) {
  const [open, setOpen] = useState(false);
  if (receipts.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          // อยู่ในแถวที่มีลิงก์ไปหน้ารายละเอียด — กันไม่ให้กดคลิปแล้วเด้งออกจากหน้า
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
        title={
          receipts.length > 1
            ? `ดูใบเสร็จ ${receipts.length} หน้า`
            : 'ดูใบเสร็จที่แนบ'
        }
        aria-label={`ดูใบเสร็จของ ${claimNo}`}
        className="shrink-0 inline-flex items-center gap-0.5 rounded p-0.5 text-[var(--color-ink-muted)] hover:text-[var(--color-brand)] hover:bg-[var(--color-surface-muted)]"
      >
        <Paperclip size={13} />
        {receipts.length > 1 ? (
          <span className="text-[0.625rem] tnum leading-none">{receipts.length}</span>
        ) : null}
      </button>

      {open ? (
        <SlipViewer files={receipts} label="ใบเสร็จ" onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
