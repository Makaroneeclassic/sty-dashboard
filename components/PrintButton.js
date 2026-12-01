'use client';

import { Printer } from 'lucide-react';

/**
 * พิมพ์ / บันทึกเป็น PDF
 *
 * ใช้กล่องพิมพ์ของเบราว์เซอร์ (เลือกปลายทางเป็น "Save as PDF" ได้ทุกเบราว์เซอร์)
 * แทนการเรนเดอร์ PDF ฝั่งเซิร์ฟเวอร์ — เบราว์เซอร์จัดวางสระและวรรณยุกต์ไทย
 * ได้ถูกต้องกว่า และไม่ต้องแบก headless browser ไว้บนเซิร์ฟเวอร์
 */
export default function PrintButton({ label = 'พิมพ์ / บันทึก PDF', className = 'btn btn-secondary btn-sm' }) {
  return (
    <button type="button" className={className} onClick={() => window.print()}>
      <Printer size={15} /> {label}
    </button>
  );
}
