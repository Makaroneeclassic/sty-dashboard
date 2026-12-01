'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Paperclip } from 'lucide-react';
import { Card } from '@/components/ui';
import SlipViewer from '@/components/SlipViewer';
import { EXPENSE_CATEGORY } from '@/lib/expense';
import { formatBaht, formatDateTh } from '@/lib/thai';

const PER_PAGE = 20;

/**
 * ใบเสร็จที่มาจากการเคลียร์เงินทดรองจ่าย
 *
 * แยกเป็นคอมโพเนนต์ฝั่งเบราว์เซอร์เพราะต้องแบ่งหน้าและเปิดพรีวิวบิล — บิลพวกนี้
 * สะสมเป็นหลักร้อยใบต่อเดือน การแสดงทั้งหมดในหน้าเดียวทำให้ต้องเลื่อนยาวมาก
 * และหน้าหนักโดยไม่จำเป็น
 *
 * แบ่งหน้าฝั่งเบราว์เซอร์ (ไม่ยิงเซิร์ฟเวอร์ใหม่) เพราะข้อมูลถูกส่งมาพร้อมหน้าแล้ว
 * และปริมาณอยู่ระดับหลักร้อย — การยิงใหม่ทุกครั้งที่เปลี่ยนหน้าช้ากว่า
 */
export default function AdvanceReceipts({ items, total }) {
  const [page, setPage] = useState(1);
  const [peek, setPeek] = useState(null);

  const pages = Math.max(1, Math.ceil(items.length / PER_PAGE));
  const current = Math.min(page, pages);
  const rows = items.slice((current - 1) * PER_PAGE, current * PER_PAGE);

  return (
    <Card
      title={`ใบเสร็จจากเงินทดรองจ่าย (${items.length})`}
      bodyClass=""
      action={
        <span className="text-sm tnum text-[var(--color-ink-muted)]">
          รวม {formatBaht(total, { decimals: 0 })}
        </span>
      }
    >
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>คำขอ</th>
              <th>ผู้เบิก</th>
              <th>รายการ</th>
              <th>ร้าน / เลขที่ใบกำกับ</th>
              <th>หมวด</th>
              <th className="num">จำนวนเงิน</th>
              <th>วันที่ใช้</th>
              <th>ใบเสร็จ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => (
              <tr key={item.id}>
                <td className="tnum">
                  <Link
                    href={`/cash-advance/${item.advance.id}`}
                    className="text-[var(--color-brand)] font-medium"
                  >
                    {item.advance.requestNo}
                  </Link>
                </td>
                <td className="whitespace-nowrap">
                  {item.advance.requester?.nickname ||
                    `${item.advance.requester?.firstName ?? ''} ${item.advance.requester?.lastName ?? ''}`.trim()}
                </td>
                <td className="max-w-64">
                  <span className="block truncate">{item.title}</span>
                </td>
                <td className="text-xs">
                  <span className="block truncate max-w-40">{item.vendorName ?? '-'}</span>
                  {item.taxInvoiceNo ? (
                    <span className="block text-[var(--color-ink-muted)] tnum">{item.taxInvoiceNo}</span>
                  ) : null}
                </td>
                <td>
                  <span className="badge badge-neutral">
                    {EXPENSE_CATEGORY[item.category]?.label ?? item.category}
                  </span>
                </td>
                <td className="num tnum font-medium">{formatBaht(item.amount)}</td>
                <td className="whitespace-nowrap">{formatDateTh(item.spentDate)}</td>
                <td>
                  {/* พรีวิวในกล่องซ้อน ไม่ใช่แท็บใหม่ — คนตรวจต้องดูบิลคู่กับตัวเลข
                      ในตารางที่กำลังไล่อยู่ (กล่องมีปุ่มดาวน์โหลด ขยายเต็มจอ ปิด) */}
                  {item.receiptFiles?.length > 0 ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-xs text-[var(--color-brand)] hover:underline"
                      onClick={() => setPeek(item.receiptFiles)}
                    >
                      <Paperclip size={12} /> ดูบิล
                      {/* บิลใบเดียวมีได้หลายหน้า — บอกจำนวนตั้งแต่ในตารางเพื่อให้รู้ว่า
                          ต้องเปิดดูกี่แผ่นโดยไม่ต้องกดเข้าไปก่อน */}
                      {item.receiptFiles.length > 1 ? (
                        <span className="tnum">({item.receiptFiles.length})</span>
                      ) : null}
                    </button>
                  ) : (
                    <span className="text-xs text-[var(--color-ink-muted)]" title="ใบรับรองแทนใบเสร็จ">
                      ไม่มีไฟล์
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {pages > 1 ? (
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-[var(--color-line)]">
          <span className="text-xs text-[var(--color-ink-muted)] tnum">
            แสดง {(current - 1) * PER_PAGE + 1}–{Math.min(current * PER_PAGE, items.length)} จาก{' '}
            {items.length} ใบ
          </span>
          <span className="flex items-center gap-1">
            <button
              className="btn btn-ghost btn-sm px-2"
              onClick={() => setPage(current - 1)}
              disabled={current <= 1}
              aria-label="หน้าก่อนหน้า"
            >
              <ChevronLeft size={15} />
            </button>
            <span className="text-sm tnum px-1">
              {current} / {pages}
            </span>
            <button
              className="btn btn-ghost btn-sm px-2"
              onClick={() => setPage(current + 1)}
              disabled={current >= pages}
              aria-label="หน้าถัดไป"
            >
              <ChevronRight size={15} />
            </button>
          </span>
        </div>
      ) : null}

      <p className="px-4 py-2 text-xs text-[var(--color-ink-muted)] leading-relaxed">
        บิลเหล่านี้มาจากการเคลียร์เงินทดรองจ่าย — <strong>ไม่ถูกนับรวมในยอดสรุปด้านบน</strong>{' '}
        เพราะบริษัทจ่ายเงินก้อนนี้ออกไปแล้วตอนโอนเงินทดรอง ต่างจากใบเบิกจ่ายที่พนักงานออกเงินไปก่อนแล้วรอรับคืน
        การนำมาบวกกันจะทำให้ค่าใช้จ่ายของบริษัทถูกนับสองรอบ
      </p>

      {peek ? (
        <SlipViewer files={peek} label="บิลเงินทดรองจ่าย" onClose={() => setPeek(null)} />
      ) : null}
    </Card>
  );
}
