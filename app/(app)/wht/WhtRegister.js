'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { ChevronLeft, ChevronRight, FileBadge } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTh } from '@/lib/thai';
import { WHT_CATEGORIES, WHT_DIRECTION, WHT_FORMS, WHT_SOURCES } from '@/lib/wht-certificate';
import WhtCertificateDialog from '@/components/WhtCertificateDialog';

const MONTHS_TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const shift = (ym, d) => {
  const [y, m] = ym.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + d, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`;
};

export default function WhtRegister({ month, certs, companies, canIssue }) {
  const router = useRouter();
  const [filter, setFilter] = useState('issued');
  const [manual, setManual] = useState(null); // companyId
  const [y, m] = month.split('-').map(Number);

  const rows = certs.filter((c) => (filter === 'all' ? true : filter === 'void' ? c.status === 'void' : c.direction === filter && c.status === 'issued'));

  async function voidIt(c) {
    const reason = window.prompt(`เหตุผลที่ยกเลิก 50 ทวิ ${c.bookNo ? `${c.bookNo}/${c.runNo}` : ''} (เลขที่นี้จะไม่ถูกนำกลับมาใช้)`);
    if (!reason?.trim()) return;
    const res = await fetch(`/api/wht-certificates/${c.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'void', reason }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return toast.error(d.error ?? 'ยกเลิกไม่สำเร็จ');
    toast.success('ยกเลิกแล้ว');
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button className="btn btn-ghost btn-sm px-2" onClick={() => router.push(`/wht?month=${shift(month, -1)}`)} aria-label="เดือนก่อนหน้า">
            <ChevronLeft size={16} />
          </button>
          <span className="text-sm font-medium w-24 text-center">
            {MONTHS_TH[m - 1]} {y + 543}
          </span>
          <button className="btn btn-ghost btn-sm px-2" onClick={() => router.push(`/wht?month=${shift(month, 1)}`)} aria-label="เดือนถัดไป">
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="flex flex-wrap gap-1">
          {[
            ['issued', 'บริษัทเป็นผู้หัก'],
            ['customer_draft', 'ร่างให้ลูกค้า'],
            ['void', 'ยกเลิก'],
            ['all', 'ทั้งหมด'],
          ].map(([k, label]) => (
            <button key={k} type="button" className={`btn btn-sm ${filter === k ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setFilter(k)}>
              {label}
            </button>
          ))}
        </div>
        {canIssue && companies.length ? (
          <span className="ms-auto flex items-center gap-2">
            {companies.length > 1 ? (
              <select className="select" style={{ width: 'auto' }} id="wht-company" defaultValue={companies[0].id}>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setManual(companies.length > 1 ? document.getElementById('wht-company').value : companies[0].id)}
            >
              <FileBadge size={14} /> ออก 50 ทวิ ใหม่
            </button>
          </span>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <EmptyState icon="FileBadge" title="ยังไม่มี 50 ทวิ ในเดือนนี้" description="ออกได้จากหน้าค่าคอม (เซลภายนอกที่จ่ายแล้ว) · ใบเบิก/เงินทดรองที่หัก ณ ที่จ่าย · หรือปุ่มออก 50 ทวิ ใหม่" />
      ) : (
        <Card bodyClass="card-body p-0">
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>เล่ม/เลขที่</th>
                  <th>วันที่</th>
                  <th>ผู้ถูกหัก</th>
                  <th>แบบ</th>
                  <th>ประเภทเงินได้</th>
                  <th className="text-end">จำนวนเงิน</th>
                  <th className="text-end">ภาษีที่หัก</th>
                  <th>ที่มา</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className={c.status === 'void' ? 'opacity-60 line-through' : ''}>
                    <td className="tnum whitespace-nowrap">
                      {c.bookNo ? `${c.bookNo}/${c.runNo}` : <span className="badge badge-ok">{WHT_DIRECTION.customer_draft}</span>}
                      {companies.length > 1 ? <span className="block text-xs text-[var(--color-ink-muted)]">{c.company?.code}</span> : null}
                    </td>
                    <td className="whitespace-nowrap">{formatDateTh(c.issueDate)}</td>
                    <td>
                      {c.direction === 'customer_draft' ? c.payerName : c.payeeName}
                      <span className="block text-xs text-[var(--color-ink-muted)] tnum">{c.direction === 'customer_draft' ? c.payerTaxId : c.payeeTaxId}</span>
                    </td>
                    <td className="whitespace-nowrap">{WHT_FORMS[c.formType]?.label.split(' ')[0]}</td>
                    <td className="text-xs max-w-56">{(c.lines ?? []).map((l) => WHT_CATEGORIES[l.category]?.label.split(' ').slice(0, 3).join(' ') + (l.note ? ` (${l.note})` : '')).join(' · ')}</td>
                    <td className="text-end tnum">{formatBaht(c.totalAmount, { decimals: 2 })}</td>
                    <td className="text-end tnum font-medium">{formatBaht(c.totalTax, { decimals: 2 })}</td>
                    <td className="text-xs">
                      {WHT_SOURCES[c.sourceType] ?? c.sourceType}
                      {c.status === 'void' ? <span className="block text-[var(--color-danger)] no-underline">ยกเลิก: {c.voidReason}</span> : null}
                    </td>
                    <td className="whitespace-nowrap text-end">
                      <a href={`/api/wht-certificates/${c.id}/pdf`} target="_blank" rel="noreferrer" className="text-sm text-[var(--color-brand)] hover:underline">
                        PDF
                      </a>
                      {canIssue && c.status !== 'void' ? (
                        <button type="button" className="ms-3 text-xs text-[var(--color-danger)] hover:underline" onClick={() => voidIt(c)}>
                          ยกเลิก
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {manual ? <WhtCertificateDialog source="manual" companyId={manual} onClose={() => setManual(null)} /> : null}
    </div>
  );
}
