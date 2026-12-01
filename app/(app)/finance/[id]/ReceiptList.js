'use client';

import { useState } from 'react';
import { FileText, Maximize2 } from 'lucide-react';
import { EmptyState } from '@/components/ui';
import SlipViewer from '@/components/SlipViewer';

/**
 * ใบเสร็จที่แนบมากับใบเบิกจ่าย — กดแล้วเปิดดูในกล่องซ้อน
 *
 * เดิมเป็นลิงก์ที่เด้งไปแท็บใหม่ ซึ่งทำให้หลุดออกจากหน้าที่กำลังตรวจ คนอนุมัติต้องดู
 * ใบเสร็จเทียบกับยอดและหมวดค่าใช้จ่ายพร้อมกัน การสลับแท็บไปมาทุกใบทำให้ตรวจช้าลง
 * และพลาดง่ายขึ้น — โดยเฉพาะบิลหลายหน้าที่ต้องไล่ดูทีละหน้า
 *
 * ใช้ SlipViewer ตัวเดียวกับสลิปโอนเงิน เพราะเป็นงานเดียวกันทุกอย่าง (รูปหรือ PDF
 * ก็ได้ · ขยายเต็มจอ · ดาวน์โหลด · ปิด) แค่เปลี่ยนป้ายกำกับ
 */
export default function ReceiptList({ receipts = [] }) {
  const [open, setOpen] = useState(null);

  if (receipts.length === 0) {
    return (
      <EmptyState
        icon="Paperclip"
        title="ยังไม่ได้แนบใบเสร็จ"
        description="ต้องแนบก่อนจึงจะส่งขออนุมัติได้"
      />
    );
  }

  return (
    <>
      <ul className="space-y-2">
        {receipts.map((r, index) => (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => setOpen(r)}
              className="w-full text-start flex items-center gap-3 rounded-lg border border-[var(--color-line)] px-3 py-3 hover:bg-[var(--color-surface-muted)] hover:border-[var(--color-brand)] transition-colors"
            >
              <FileText size={20} className="text-[var(--color-brand)] shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium truncate">
                  {receipts.length > 1 ? `หน้า ${index + 1} · ` : ''}
                  {r.fileName ?? 'ใบเสร็จ'}
                </span>
                <span className="block text-xs text-[var(--color-ink-muted)]">กดเพื่อเปิดดู</span>
              </span>
              <Maximize2 size={15} className="text-[var(--color-ink-muted)] shrink-0" />
            </button>
          </li>
        ))}
      </ul>

      {open ? (
        <SlipViewer
          href={open.url}
          name={open.fileName}
          mimeType={open.mimeType}
          label="ใบเสร็จ"
          onClose={() => setOpen(null)}
        />
      ) : null}
    </>
  );
}
