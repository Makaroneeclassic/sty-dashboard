'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Stat } from '@/components/ui';
import { formatBaht } from '@/lib/thai';
import { OPEN_CLAIM_STATUSES, customerKeyOf, thaiDayKey, warrantyState } from '@/lib/film-jobs';
import FilmCalculator from './FilmCalculator';
import FilmPackages from './FilmPackages';
import FilmEstimates from './FilmEstimates';
import FilmSettingsPanel from './FilmSettingsPanel';
import FilmJobs from './FilmJobs';
import FilmCalendar from './FilmCalendar';
import FilmCustomers from './FilmCustomers';
import FilmWarranty from './FilmWarranty';
import FilmJobDialog from './FilmJobDialog';
import FilmContractDialog from './FilmContractDialog';

const TABS = [
  ['jobs', 'งานติดตั้ง', 'jobs'],
  ['customers', 'ลูกค้า', 'jobs'],
  ['warranty', 'Warranty', 'jobs'],
  ['calc', 'คำนวณราคา', 'calc'],
  ['packages', 'แพ็กเกจ', 'calc'],
  ['estimates', 'ใบประเมิน', 'calc'],
  ['settings', 'ตั้งค่าต้นทุน', 'manage'],
];

export default function FilmWorkspace(props) {
  const { tab, company, companies, canManage, canJobs, canCalc, jobs, openJobId } = props;
  const router = useRouter();
  const go = (next) => {
    const p = new URLSearchParams({ tab, company: company.id, ...next });
    router.push(`/film?${p.toString()}`, { scroll: false });
  };

  /**
   * ใบงานที่เปิดดูอยู่ — แชร์กันทุกแท็บ (ปฏิทิน ลูกค้า Warranty กดแล้วเปิดใบเดียวกัน)
   * ลิงก์จากปฏิทินหน้าแรก (?job=…) เปิดใบนั้นให้ทันที
   */
  const [dialog, setDialog] = useState(() => (openJobId ? { jobId: openJobId } : null));
  const openJob = (jobId) => setDialog({ jobId });
  const dialogJob = dialog?.jobId ? jobs.find((j) => j.id === dialog.jobId) ?? null : null;
  const [contractFor, setContractFor] = useState(null); // { jobId, kind }
  const contractJob = contractFor ? jobs.find((j) => j.id === contractFor.jobId) ?? null : null;

  const visible = TABS.filter(([, , need]) => (need === 'jobs' ? canJobs || canCalc : need === 'calc' ? canCalc : canManage));
  const kpi = useMemo(() => summarise(jobs), [jobs]);

  return (
    <div className="space-y-5">
      {/* ---- แถบสรุปงาน ---- */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="งานติดตั้งวันนี้" value={kpi.today} sub={`พรุ่งนี้ ${kpi.tomorrow} งาน`} icon="Wrench" tone="brand" />
        <Stat
          label="รอติดตั้ง / กำลังติดตั้ง"
          value={kpi.pending}
          sub={`${kpi.pendingSqft.toLocaleString('th-TH')} ตร.ฟ. · ${formatBaht(kpi.pendingAmount, { decimals: 0 })}`}
          icon="CalendarClock"
          tone="warn"
        />
        <Stat
          label="ติดตั้งเสร็จเดือนนี้"
          value={kpi.doneMonth}
          sub={`${kpi.doneMonthSqft.toLocaleString('th-TH')} ตร.ฟ. · ${formatBaht(kpi.doneMonthAmount, { decimals: 0 })}`}
          icon="CircleCheck"
          tone="ok"
        />
        <Stat
          label="เคลมรับประกันค้างอยู่"
          value={kpi.openClaims}
          sub={`ลูกค้า ${kpi.customers} ราย · ประกันใกล้หมด ${kpi.expiring}`}
          icon="ShieldCheck"
          tone={kpi.openClaims > 0 ? 'danger' : 'ok'}
        />
      </div>

      {/* ---- ปฏิทินงานติดตั้ง — ตรึงไว้บนสุดของทุกแถบ ทีมช่างเปิดหน้ามาต้องเห็นคิวงานก่อน ---- */}
      <FilmCalendar jobs={jobs} onOpen={openJob} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap rounded-lg border border-[var(--color-line)] p-0.5">
          {visible.map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => go({ tab: k })}
              className={`px-3 py-1.5 text-sm rounded-md ${
                tab === k ? 'bg-[var(--color-brand)] text-white font-medium' : 'text-[var(--color-ink-soft)]'
              }`}
            >
              {label}
              {k === 'warranty' && kpi.openClaims > 0 ? (
                <span className="ms-1 inline-grid min-w-4 place-items-center rounded-full bg-[var(--color-danger)] px-1 text-[0.625rem] text-white">
                  {kpi.openClaims}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        {companies.length > 1 ? (
          <select className="select ms-auto" style={{ width: 'auto' }} value={company.id} onChange={(e) => go({ company: e.target.value })} aria-label="บริษัท">
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {tab === 'jobs' ? (
        <FilmJobs {...props} onOpen={openJob} onNew={() => setDialog({ jobId: null })} onContract={(jobId, kind) => setContractFor({ jobId, kind })} />
      ) : null}
      {tab === 'customers' ? <FilmCustomers jobs={jobs} onOpen={openJob} /> : null}
      {tab === 'warranty' ? <FilmWarranty jobs={jobs} canJobs={canJobs} onOpen={openJob} /> : null}
      {tab === 'calc' && canCalc ? <FilmCalculator {...props} /> : null}
      {tab === 'packages' && canCalc ? <FilmPackages {...props} /> : null}
      {tab === 'estimates' && canCalc ? <FilmEstimates {...props} /> : null}
      {tab === 'settings' && canManage ? <FilmSettingsPanel {...props} /> : null}

      {contractJob ? (
        <FilmContractDialog key={`${contractFor.jobId}-${contractFor.kind}`} job={contractJob} kind={contractFor.kind} onClose={() => setContractFor(null)} />
      ) : null}

      {dialog && (dialog.jobId === null || dialogJob) ? (
        <FilmJobDialog
          key={dialog.jobId ?? 'new'}
          job={dialogJob}
          products={props.products}
          canJobs={canJobs}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

function summarise(jobs) {
  const now = new Date();
  const today = thaiDayKey(now);
  const tomorrow = thaiDayKey(new Date(now.getTime() + 86_400_000));
  const month = today.slice(0, 7);
  const live = jobs.filter((j) => j.status !== 'cancelled');
  const pending = live.filter((j) => ['scheduled', 'in_progress'].includes(j.status));
  const doneMonth = live.filter((j) => j.status === 'completed' && j.completedAt && thaiDayKey(j.completedAt).startsWith(month));
  const sum = (list, k) => list.reduce((s, j) => s + Number(j[k] ?? 0), 0);
  return {
    today: pending.filter((j) => thaiDayKey(j.scheduledAt) === today).length,
    tomorrow: pending.filter((j) => thaiDayKey(j.scheduledAt) === tomorrow).length,
    pending: pending.length,
    pendingSqft: Math.round(sum(pending, 'totalSqft')),
    pendingAmount: sum(pending, 'amount'),
    doneMonth: doneMonth.length,
    doneMonthSqft: Math.round(sum(doneMonth, 'totalSqft')),
    doneMonthAmount: sum(doneMonth, 'amount'),
    openClaims: live.reduce((s, j) => s + (j.claims ?? []).filter((c) => OPEN_CLAIM_STATUSES.includes(c.status)).length, 0),
    customers: new Set(live.map(customerKeyOf)).size,
    expiring: live.filter((j) => warrantyState(j).key === 'expiring').length,
  };
}
