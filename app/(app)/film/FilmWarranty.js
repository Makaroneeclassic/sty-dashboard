'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, Phone, Plus, Search, X } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import { formatDateTh, formatDateTimeTh } from '@/lib/thai';
import { CLAIM_STATUS, OPEN_CLAIM_STATUSES, toThaiLocalInput, warrantyState } from '@/lib/film-jobs';
import { callApi } from './shared';

const FILTERS = [
  ['claims', 'เคลมค้างอยู่'],
  ['active', 'อยู่ในประกัน'],
  ['expiring', 'ใกล้หมดประกัน'],
  ['expired', 'หมดประกัน'],
  ['all', 'งานที่ติดตั้งเสร็จทั้งหมด'],
];

/**
 * งานรับประกัน — ดึงจากใบงานติดตั้งที่ปิดงานแล้ว (status = completed)
 *
 * รับแจ้งเคลม นัดเข้าแก้ และปิดเคลมได้จากที่นี่ · งานหมดประกันยังรับเรื่องได้
 * (ติ๊ก "อยู่ในเงื่อนไขรับประกัน" ออกให้อัตโนมัติ = งานคิดเงิน)
 */
export default function FilmWarranty({ jobs, canJobs, onOpen }) {
  const [filter, setFilter] = useState('claims');
  const [query, setQuery] = useState('');
  const [claimFor, setClaimFor] = useState(null); // { job, claim? }

  const done = useMemo(() => jobs.filter((j) => j.status === 'completed'), [jobs]);
  const openClaimsOf = (j) => (j.claims ?? []).filter((c) => OPEN_CLAIM_STATUSES.includes(c.status));

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return done
      .filter((j) => {
        if (filter === 'all') return true;
        if (filter === 'claims') return openClaimsOf(j).length > 0;
        const k = warrantyState(j).key;
        return filter === 'active' ? k === 'active' || k === 'expiring' : k === filter;
      })
      .filter((j) => !q || `${j.jobNumber} ${j.customerName} ${j.customerPhone ?? ''} ${j.siteName ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => new Date(a.warrantyUntil ?? 0) - new Date(b.warrantyUntil ?? 0));
  }, [done, filter, query]);

  const count = (k) =>
    done.filter((j) => {
      if (k === 'all') return true;
      if (k === 'claims') return openClaimsOf(j).length > 0;
      const s = warrantyState(j).key;
      return k === 'active' ? s === 'active' || s === 'expiring' : s === k;
    }).length;

  if (done.length === 0) {
    return <EmptyState icon="ShieldCheck" title="ยังไม่มีงานที่ติดตั้งเสร็จ" description="ปิดงานติดตั้งที่แท็บงานติดตั้ง แล้วงานจะเข้ามาอยู่ในประกันที่นี่" />;
  }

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
          <input className="input ps-9" placeholder="ค้นหาลูกค้า เบอร์ ใบงาน…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState icon="ShieldCheck" title={filter === 'claims' ? 'ไม่มีเคลมค้างอยู่' : 'ไม่มีงานในตัวกรองนี้'} />
      ) : (
        rows.map((j) => {
          const w = warrantyState(j);
          return (
            <Card
              key={j.id}
              title={
                <button type="button" className="text-start hover:underline" onClick={() => onOpen(j.id)}>
                  {j.customerName} <span className="text-xs font-normal text-[var(--color-ink-muted)]">{j.jobNumber} · {j.siteName || j.installAddress || '-'}</span>
                </button>
              }
              action={
                <span className="flex items-center gap-2">
                  <span className={`badge ${w.tone}`}>{w.label}</span>
                  {canJobs ? (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setClaimFor({ job: j })}>
                      <Plus size={13} /> แจ้งเคลม
                    </button>
                  ) : null}
                </span>
              }
            >
              <p className="text-sm text-[var(--color-ink-soft)]">
                ติดตั้งเสร็จ {formatDateTh(j.completedAt)} · ประกัน {j.warrantyYears} ปี ถึง {formatDateTh(j.warrantyUntil)} ·{' '}
                {(j.films ?? []).map((f) => `${f.productName} ${Number(f.sqft).toLocaleString('th-TH')} ตร.ฟ.`).join(', ')}
                {j.customerPhone ? (
                  <a href={`tel:${j.customerPhone}`} className="ms-2 inline-flex items-center gap-1 text-[var(--color-brand)]">
                    <Phone size={12} /> {j.customerPhone}
                  </a>
                ) : null}
              </p>
              {(j.claims ?? []).length > 0 ? (
                <ul className="mt-3 space-y-1.5">
                  {j.claims.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-start gap-2 rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm">
                      <span className={`badge ${CLAIM_STATUS[c.status]?.tone}`}>{CLAIM_STATUS[c.status]?.label}</span>
                      {!c.isCovered ? <span className="badge badge-warn">คิดเงิน</span> : null}
                      <span className="flex-1 min-w-48">
                        {c.issue}
                        <span className="block text-xs text-[var(--color-ink-muted)]">
                          แจ้ง {formatDateTh(c.reportedAt)}
                          {c.scheduledAt ? ` · นัด ${formatDateTimeTh(c.scheduledAt)}` : ''}
                          {c.technicianName ? ` · ช่าง ${c.technicianName}` : ''}
                          {c.resolution ? ` · ผล: ${c.resolution}` : ''}
                        </span>
                      </span>
                      {canJobs ? (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setClaimFor({ job: j, claim: c })}>
                          จัดการ
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </Card>
          );
        })
      )}

      {claimFor ? <ClaimDialog {...claimFor} onClose={() => setClaimFor(null)} /> : null}
    </div>
  );
}

function ClaimDialog({ job, claim, onClose }) {
  const router = useRouter();
  const expired = warrantyState(job).key === 'expired';
  const [form, setForm] = useState(() => ({
    issue: claim?.issue ?? '',
    isCovered: claim ? claim.isCovered : !expired,
    scheduledAt: toThaiLocalInput(claim?.scheduledAt),
    technicianName: claim?.technicianName ?? job.installerName ?? '',
    technicianPhone: claim?.technicianPhone ?? job.installerPhone ?? '',
    resolution: claim?.resolution ?? '',
  }));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  async function save(status) {
    setBusy(true);
    try {
      if (claim) {
        await callApi(`/api/film/jobs/${job.id}/claims?claimId=${claim.id}`, 'PATCH', { ...form, ...(status ? { status } : {}) });
      } else {
        await callApi(`/api/film/jobs/${job.id}/claims`, 'POST', form);
      }
      toast.success(claim ? 'บันทึกเคลมแล้ว' : 'รับแจ้งเคลมแล้ว');
      router.refresh();
      onClose();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-[var(--color-surface)] shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--color-line)]">
          <h3 className="font-semibold">
            {claim ? 'จัดการเคลม' : 'แจ้งเคลมรับประกัน'} · {job.customerName}
          </h3>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>
        <div className="p-5 space-y-3">
          {expired ? <p className="rounded-lg bg-[var(--color-warn-soft)] px-3 py-2 text-sm text-[var(--color-warn)]">งานนี้หมดประกันแล้ว ({formatDateTh(job.warrantyUntil)}) — ถือเป็นงานคิดเงิน</p> : null}
          <div className="field mb-0">
            <label className="label">อาการ / ปัญหาที่ลูกค้าแจ้ง</label>
            <textarea className="input" rows={3} placeholder="เช่น ฟิล์มห้องนอนลอกขอบ มีฟองอากาศ" value={form.issue} onChange={set('issue')} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.isCovered} onChange={set('isCovered')} /> อยู่ในเงื่อนไขรับประกัน (ไม่คิดเงิน)
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field mb-0 sm:col-span-2">
              <label className="label">นัดเข้าแก้</label>
              <input type="datetime-local" className="input" value={form.scheduledAt} onChange={set('scheduledAt')} />
            </div>
            <div className="field mb-0">
              <label className="label">ช่าง</label>
              <input className="input" value={form.technicianName} onChange={set('technicianName')} />
            </div>
            <div className="field mb-0">
              <label className="label">เบอร์โทรช่าง</label>
              <input className="input" value={form.technicianPhone} onChange={set('technicianPhone')} />
            </div>
          </div>
          {claim ? (
            <div className="field mb-0">
              <label className="label">ผลการแก้ไข / เหตุผล</label>
              <textarea className="input" rows={2} value={form.resolution} onChange={set('resolution')} />
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap justify-end gap-2 px-5 pb-5">
          {claim && OPEN_CLAIM_STATUSES.includes(claim.status) ? (
            <>
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => save('rejected')}>
                ไม่อยู่ในเงื่อนไข
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => save('resolved')}>
                แก้เสร็จแล้ว
              </button>
            </>
          ) : null}
          {claim && !OPEN_CLAIM_STATUSES.includes(claim.status) ? (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => save('open')}>
              เปิดเคลมอีกครั้ง
            </button>
          ) : null}
          <button type="button" className="btn btn-primary btn-sm" disabled={busy || !form.issue.trim()} onClick={() => save()}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} {claim ? 'บันทึก' : 'รับแจ้งเคลม'}
          </button>
        </div>
      </div>
    </div>
  );
}
