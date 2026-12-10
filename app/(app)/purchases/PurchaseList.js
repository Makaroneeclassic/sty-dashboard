'use client';

import { useRouter } from 'next/navigation';
import { formatBaht } from '@/lib/thai';
import { PURCHASE_STATUS } from '@/lib/goods-receipt';
import { SearchBox, ServerPager, useQueryUpdater } from '@/components/ShopKit';

const d = (v) => (v ? new Date(v).toLocaleDateString('th-TH', { timeZone: 'UTC', day: 'numeric', month: 'short', year: '2-digit' }) : '—');

export default function PurchaseList({ docs, total, page, pageSize, tab, q, today }) {
  const router = useRouter();
  const { update, pending } = useQueryUpdater();
  return (
    <div className="card">
      <div className="card-header flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          {[['all', 'ทั้งหมด'], ['unpaid', 'ค้างจ่าย']].map(([k, label]) => (
            <button key={k} type="button" className={`btn btn-sm ${tab === k ? 'btn-primary' : 'btn-ghost'}`} onClick={() => update({ tab: k === 'all' ? '' : k })}>
              {label}
            </button>
          ))}
        </div>
        <SearchBox value={q} onSearch={(text) => update({ q: text })} placeholder="ค้นเลขที่ ผู้จำหน่าย เลขบิล" className="w-64" />
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>เลขที่</th>
              <th>ผู้จำหน่าย</th>
              <th className="hidden md:table-cell">บิลผู้จำหน่าย</th>
              <th className="text-end">ยอดรวม</th>
              <th className="text-end hidden sm:table-cell">ค้างจ่าย</th>
              <th>สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {docs.length === 0 ? (
              <tr>
                <td colSpan={6} className="text-center text-[var(--color-ink-muted)] py-8">
                  ยังไม่มีเอกสาร
                </td>
              </tr>
            ) : (
              docs.map((doc) => {
                const owe = Number(doc.grandTotal) - Number(doc.paidAmount);
                const overdue = owe > 0 && doc.status !== 'cancelled' && doc.dueDate && doc.dueDate < today;
                return (
                  <tr key={doc.id} className="cursor-pointer hover:bg-[var(--color-surface-muted)]" onClick={() => router.push(`/purchases/${doc.id}`)}>
                    <td className="tnum whitespace-nowrap">
                      {doc.docNumber}
                      <div className="text-[10px] text-[var(--color-ink-muted)]">{d(doc.issueDate)}</div>
                      {doc.status !== 'cancelled' && doc._count && doc._count.attachments === 0 ? (
                        <div className="text-[10px] text-[var(--color-warn)]">ยังไม่มีรูปบิล</div>
                      ) : null}
                    </td>
                    <td>{doc.supplierName}</td>
                    <td className="hidden md:table-cell text-xs tnum">{doc.supplierInvoiceNo ?? '—'}</td>
                    <td className="text-end tnum">{formatBaht(doc.grandTotal)}</td>
                    <td className={`text-end tnum hidden sm:table-cell ${overdue ? 'text-[var(--color-danger)] font-medium' : ''}`}>
                      {doc.status === 'cancelled' || owe <= 0 ? '—' : formatBaht(owe)}
                      {overdue ? (
                        <div className="text-[10px]">ครบ {d(doc.dueDate)}</div>
                      ) : owe > 0 && doc.status !== 'cancelled' && doc.dueDate && new Date(doc.dueDate) - new Date(today) <= 7 * 86_400_000 ? (
                        <div className="text-[10px] text-[var(--color-warn)]">ครบ {d(doc.dueDate)}</div>
                      ) : null}
                    </td>
                    <td>
                      <span className={`badge ${PURCHASE_STATUS[doc.status]?.tone}`}>{PURCHASE_STATUS[doc.status]?.label ?? doc.status}</span>
                      {doc.sourceSystem ? <span className="badge badge-neutral ms-1">ข้อมูลเก่า</span> : null}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <ServerPager page={page} pageSize={pageSize} total={total} pending={pending} unit="ใบ" onChange={(p) => update({ page: p })} />
    </div>
  );
}
