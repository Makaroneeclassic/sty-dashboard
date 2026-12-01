'use client';

import { useState } from 'react';
import { FileText } from 'lucide-react';
import SlipViewer from './SlipViewer';

/**
 * ลิงก์ "เปิดดู" สลิป ที่เปิดเป็นกล่องซ้อนแทนการเด้งไปแท็บใหม่
 *
 * แยกไว้เป็น client component เพราะหน้าที่เรียกใช้เป็น server component —
 * ตัว SlipViewer ต้องมี state ของตัวเอง
 */
export default function SlipLink({ href, name, label = 'เปิดดู' }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="inline-flex items-center gap-1.5 text-[var(--color-brand)] hover:underline"
        onClick={() => setOpen(true)}
      >
        <FileText size={14} /> {label}
      </button>
      {open ? <SlipViewer href={href} name={name} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
