'use client';

import { useSearchParams } from 'next/navigation';
import { Download } from 'lucide-react';

/**
 * ปุ่มดาวน์โหลดรายการเป็นไฟล์ CSV (เปิดใน Excel ได้เลย)
 *
 * เป็นลิงก์ธรรมดา ไม่ใช่ปุ่มที่ fetch แล้วสร้าง blob — เบราว์เซอร์จัดการดาวน์โหลด
 * ให้เอง ไฟล์ใหญ่ ๆ จึงไม่ต้องโหลดเข้าหน่วยความจำก่อน และผู้ใช้เห็นแถบดาวน์โหลด
 * ตามปกติ ส่วนสิทธิ์ยังถูกตรวจที่ /api/export เหมือนทุกคำขอ
 *
 * พารามิเตอร์บนหน้า (เช่น ?company=) ถูกส่งต่อไปด้วย — ไฟล์ที่ได้จึงตรงกับสิ่งที่
 * เห็นบนหน้าจอ ไม่ใช่ทั้งฐานข้อมูล
 */
export default function ExportButton({ type, label = 'ดาวน์โหลด Excel', params = {}, className = '' }) {
  const search = useSearchParams();

  const query = new URLSearchParams({ type });
  for (const key of ['company', 'from', 'to', 'period', 'month']) {
    const value = search.get(key);
    if (value) query.set(key, value);
  }
  for (const [key, value] of Object.entries(params)) {
    if (value != null && value !== '') query.set(key, String(value));
  }

  return (
    <a
      href={`/api/export?${query.toString()}`}
      className={`btn btn-ghost btn-sm ${className}`}
      title="ดาวน์โหลดเป็นไฟล์ CSV สำหรับเปิดใน Excel"
    >
      <Download size={15} /> {label}
    </a>
  );
}
