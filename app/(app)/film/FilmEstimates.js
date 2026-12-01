'use client';

import Link from 'next/link';
import { Card, EmptyState } from '@/components/ui';
import { formatDateTh } from '@/lib/thai';
import { PROJECT_TYPES } from '@/lib/film-pricing';
import { SALES_STATUS_LABEL } from '@/lib/tax';
import { baht, pct } from './shared';

/** ใบประเมินที่บันทึกจากเครื่องคำนวณ — ต้นทุนของแต่ละงาน และใบเสนอราคาที่ออกไปแล้ว */
export default function FilmEstimates({ estimates, canIssue }) {
  if (estimates.length === 0) {
    return <EmptyState icon="FileText" title="ยังไม่มีใบประเมิน" description="คำนวณราคาที่แท็บคำนวณราคา แล้วกดบันทึก" />;
  }

  return (
    <Card title="ใบประเมินล่าสุด" bodyClass="card-body p-0">
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>วันที่</th>
              <th>ลูกค้า</th>
              <th>ประเภท</th>
              <th>ฟิล์ม</th>
              <th className="text-end">ตร.ฟ.</th>
              <th className="text-end">ต้นทุน</th>
              <th className="text-end">ราคาแนะนำ</th>
              <th className="text-end">ราคาเสนอ</th>
              <th className="text-end">Margin*</th>
              <th>เซล</th>
              <th>ใบเสนอราคา</th>
            </tr>
          </thead>
          <tbody>
            {estimates.map((e) => {
              const offered = Number(e.offeredPrice);
              const commission = (offered * Number(e.commissionPercent)) / 100;
              const margin = offered > 0 ? ((offered - Number(e.netCost) - commission) / offered) * 100 : 0;
              const doc = e.document && !e.document.deletedAt ? e.document : null;
              return (
                <tr key={e.id}>
                  <td className="whitespace-nowrap">{formatDateTh(e.createdAt)}</td>
                  <td className="max-w-48 truncate" title={e.note ?? ''}>
                    {e.customerName}
                  </td>
                  <td>{PROJECT_TYPES[e.projectType] ?? e.projectType}</td>
                  <td>{e.productName}</td>
                  <td className="text-end tnum">{baht(e.sqft)}</td>
                  <td className="text-end tnum">{baht(e.netCost)}</td>
                  <td className="text-end tnum">{baht(e.suggestedPrice)}</td>
                  <td className="text-end tnum font-semibold">{baht(offered)}</td>
                  <td className="text-end">
                    <span className={`badge ${margin < 0 ? 'badge-danger' : 'badge-info'}`}>{pct(margin)}</span>
                  </td>
                  <td>{e.salesAgent?.name ?? <span className="text-[var(--color-ink-muted)]">-</span>}</td>
                  <td className="whitespace-nowrap">
                    {doc ? (
                      <Link href={`/sales/${doc.id}`} className="text-[var(--color-brand)] hover:underline">
                        {doc.docNumber}
                        <span className="block text-xs text-[var(--color-ink-muted)]">{SALES_STATUS_LABEL[doc.status] ?? doc.status}</span>
                      </Link>
                    ) : canIssue ? (
                      <Link href={`/sales/new?type=quotation&filmEstimate=${e.id}`} className="btn btn-secondary btn-sm">
                        ออกใบเสนอราคา
                      </Link>
                    ) : (
                      <span className="text-[var(--color-ink-muted)]">ยังไม่ออก</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="hint px-4 py-3">* margin หลังหักค่าคอมเซล คิดจากต้นทุน ณ วันที่ประเมิน — เปลี่ยนต้นทุนในตั้งค่าทีหลังไม่ย้อนมาเปลี่ยนใบเดิม</p>
    </Card>
  );
}
