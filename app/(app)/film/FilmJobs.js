'use client';

import { useMemo, useState } from 'react';
import { FileSignature, Plus, Search } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTimeTh } from '@/lib/thai';
import { JOB_STATUS } from '@/lib/film-jobs';

const FILTERS = [
  ['open', 'ยังไม่เสร็จ'],
  ['completed', 'ติดตั้งเสร็จ'],
  ['cancelled', 'ยกเลิก'],
  ['all', 'ทั้งหมด'],
];

/** รายการใบงานติดตั้ง — งานที่ยังไม่เสร็จเรียงวันนัดใกล้สุดก่อน */
/** ปุ่มเอกสารให้เซ็นในแถว — สีบอกสถานะ: ยังไม่ออก / รอเซ็น / เซ็นแล้ว */
function ContractButton({ job, kind, label, onClick }) {
  const c = (job.contracts ?? []).find((x) => x.kind === kind);
  const tone = !c ? 'btn-ghost' : c.status === 'signed' ? 'btn-secondary text-[var(--color-ok)]' : 'btn-secondary text-[var(--color-warn)]';
  const state = !c ? '' : c.status === 'signed' ? ' ✓' : ' · รอเซ็น';
  return (
    <button
      type="button"
      className={`btn btn-sm whitespace-nowrap ${tone}`}
      title={c?.status === 'signed' ? `เซ็นแล้วโดย ${c.signerName ?? ''}` : c ? 'ออกแล้ว รอเซ็น' : 'ยังไม่ได้ออก'}
      onClick={(e) => {
        e.stopPropagation();
        onClick(job.id, kind);
      }}
    >
      <FileSignature size={13} /> {label}
      {state}
    </button>
  );
}

export default function FilmJobs({ jobs, canJobs, onOpen, onNew, onContract }) {
  const [filter, setFilter] = useState('open');
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = jobs.filter((j) =>
      filter === 'all' ? true : filter === 'open' ? ['scheduled', 'in_progress'].includes(j.status) : j.status === filter
    );
    const searched = q
      ? list.filter((j) => `${j.jobNumber} ${j.customerName} ${j.customerPhone ?? ''} ${j.siteName ?? ''} ${j.installerName ?? ''}`.toLowerCase().includes(q))
      : list;
    return [...searched].sort((a, b) =>
      filter === 'open' ? new Date(a.scheduledAt) - new Date(b.scheduledAt) : new Date(b.scheduledAt) - new Date(a.scheduledAt)
    );
  }, [jobs, filter, query]);

  const count = (k) => jobs.filter((j) => (k === 'all' ? true : k === 'open' ? ['scheduled', 'in_progress'].includes(j.status) : j.status === k)).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1">
          {FILTERS.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setFilter(k)} className={`btn btn-sm ${filter === k ? 'btn-primary' : 'btn-ghost'}`}>
              {label} <span className="tnum opacity-70">{count(k)}</span>
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-48">
          <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
          <input className="input ps-9" placeholder="ค้นหาเลขใบงาน ลูกค้า เบอร์ สถานที่ ช่าง…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {canJobs ? (
          <button type="button" className="btn btn-primary" onClick={onNew}>
            <Plus size={16} /> เปิดใบงานติดตั้ง
          </button>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon="Wrench"
          title={jobs.length ? 'ไม่มีงานในตัวกรองนี้' : 'ยังไม่มีงานติดตั้ง'}
          description={canJobs ? 'กด "เปิดใบงานติดตั้ง" แล้วเลือกใบเสนอราคาที่ลูกค้ายืนยันแล้ว' : 'ผู้ประสานงานเปิดใบงานจากใบเสนอราคาที่ลูกค้ายืนยันแล้ว'}
        />
      ) : (
        <Card bodyClass="card-body p-0">
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>ใบงาน</th>
                  <th>วันนัด</th>
                  <th>ลูกค้า</th>
                  <th>สถานที่</th>
                  <th>ฟิล์ม</th>
                  <th>ช่าง</th>
                  <th className="text-end">มูลค่า</th>
                  <th>สถานะ</th>
                  {canJobs ? <th>เอกสารให้เซ็น</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((j) => (
                  <tr key={j.id} className="cursor-pointer hover:bg-[var(--color-surface-muted)]" onClick={() => onOpen(j.id)}>
                    <td className="font-medium tnum whitespace-nowrap">{j.jobNumber}</td>
                    <td className="whitespace-nowrap">{formatDateTimeTh(j.scheduledAt)}</td>
                    <td>
                      {j.customerName}
                      {j.customerPhone ? <span className="block text-xs text-[var(--color-ink-muted)]">{j.customerPhone}</span> : null}
                    </td>
                    <td className="max-w-56 truncate" title={j.installAddress ?? ''}>
                      {j.siteName || j.installAddress || '-'}
                    </td>
                    <td className="max-w-56">
                      <span className="block truncate">{(j.films ?? []).map((f) => f.productName).join(', ')}</span>
                      <span className="text-xs text-[var(--color-ink-muted)] tnum">{Number(j.totalSqft).toLocaleString('th-TH')} ตร.ฟ.</span>
                    </td>
                    <td>
                      {j.installerName || <span className="text-[var(--color-warn)]">ยังไม่ระบุ</span>}
                      {j.installerPhone ? <span className="block text-xs text-[var(--color-ink-muted)]">{j.installerPhone}</span> : null}
                    </td>
                    <td className="text-end tnum">{formatBaht(j.amount, { decimals: 0 })}</td>
                    <td>
                      <span className={`badge ${JOB_STATUS[j.status]?.tone}`}>{JOB_STATUS[j.status]?.label}</span>
                    </td>
                    {canJobs ? (
                      <td>
                        {j.status !== 'cancelled' ? (
                          <span className="flex flex-col gap-1">
                            <ContractButton job={j} kind="film_installer" label="สัญญาช่าง" onClick={onContract} />
                            <ContractButton job={j} kind="film_handover" label="ส่งมอบงาน" onClick={onContract} />
                          </span>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
