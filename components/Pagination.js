'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export const PAGE_SIZE = 25;

/**
 * แบ่งหน้าให้รายการที่โหลดมาครบแล้ว
 *
 * รายการอย่างลูกค้าหรือความเคลื่อนไหวในคลังโตขึ้นเรื่อย ๆ ตามการใช้งานจริง —
 * พอถึงหลักร้อยแถว หน้าจะยาวจนต้องเลื่อนหาสิ่งที่ต้องการ และบนมือถือยิ่งหนัก
 * เพราะเบราว์เซอร์ต้องวาดทุกแถวพร้อมกัน
 *
 * คืน `slice` (แถวของหน้านี้) พร้อมค่าที่ <Pagination> ต้องใช้ — ตัวข้อมูลยังอยู่
 * ครบในหน่วยความจำ การเปลี่ยนหน้าจึงไม่ยิงเซิร์ฟเวอร์ใหม่
 *
 * @param {any[]} rows แถวทั้งหมดหลังกรองแล้ว
 * @param {number} size จำนวนแถวต่อหน้า
 * @param {any} resetKey ค่าที่เปลี่ยนแล้วต้องกลับหน้าแรก (เช่นคำค้น) — ไม่ส่งก็ได้
 */
export function usePaged(rows, size = PAGE_SIZE, resetKey) {
  const all = rows ?? [];
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(all.length / size));

  // กรองแล้วเหลือน้อยลงจนหน้าปัจจุบันไม่มีอยู่จริง — เด้งกลับหน้าแรก ไม่งั้นจะเห็นหน้าว่าง
  useEffect(() => {
    if (page > pages) setPage(1);
  }, [page, pages]);

  // เปลี่ยนคำค้นแล้วยังค้างอยู่หน้า 4 คือดูผลลัพธ์ชุดใหม่จากกลางเรื่อง
  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  const safePage = Math.min(page, pages);
  const slice = useMemo(
    () => all.slice((safePage - 1) * size, safePage * size),
    [all, safePage, size]
  );

  return { slice, page: safePage, pages, setPage, total: all.length, size };
}

/**
 * แถบเปลี่ยนหน้า — ซ่อนตัวเองเมื่อมีหน้าเดียว
 *
 * บอกช่วงแถวที่กำลังดูอยู่ ("1–25 จาก 143") ไม่ใช่แค่เลขหน้า เพราะคนที่กำลังหา
 * รายการหนึ่งต้องรู้ว่าเหลืออีกเท่าไรถึงจะคุ้มกับการกดต่อ
 */
export default function Pagination({ page, pages, total, size = PAGE_SIZE, onChange, unit = 'รายการ' }) {
  if (pages <= 1) return null;

  const from = (page - 1) * size + 1;
  const to = Math.min(page * size, total);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 border-t border-[var(--color-line)]">
      <p className="text-xs text-[var(--color-ink-muted)] tnum">
        {from}–{to} จาก {total.toLocaleString('th-TH')} {unit}
      </p>
      <div className="flex items-center gap-1">
        <button
          className="btn btn-ghost btn-sm px-2 disabled:opacity-40"
          onClick={() => onChange(page - 1)}
          disabled={page <= 1}
          aria-label="หน้าก่อนหน้า"
        >
          <ChevronLeft size={16} />
        </button>
        <span className="text-xs tnum px-1">
          หน้า {page} / {pages}
        </span>
        <button
          className="btn btn-ghost btn-sm px-2 disabled:opacity-40"
          onClick={() => onChange(page + 1)}
          disabled={page >= pages}
          aria-label="หน้าถัดไป"
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}
