'use client';

import { useState } from 'react';
import { PenLine } from 'lucide-react';
import ExpenseEdit from './ExpenseEdit';

/**
 * ปุ่มกางฟอร์มแก้ไข
 *
 * แยกจาก ExpenseEdit เพื่อให้หน้ารายละเอียด (server component) ส่งข้อมูลเข้ามาได้
 * โดยไม่ต้องกลายเป็น client ทั้งหน้า และเพื่อให้ฟอร์มไม่ถูกสร้างจนกว่าจะกด —
 * ค่าเริ่มต้นในฟอร์มจึงเป็นค่าล่าสุดเสมอ ไม่ใช่ค่าตอนโหลดหน้าครั้งแรก
 */
export default function ExpenseEditPanel({ claim, receipts }) {
  const [open, setOpen] = useState(false);

  if (open) {
    return <ExpenseEdit claim={claim} receipts={receipts} onClose={() => setOpen(false)} />;
  }

  return (
    <button type="button" className="btn btn-secondary btn-sm mb-4" onClick={() => setOpen(true)}>
      <PenLine size={15} /> แก้ไขใบและใบเสร็จ
    </button>
  );
}
