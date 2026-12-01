'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { ChevronLeft, ChevronRight, FileBadge, LoaderCircle, Plus, Trash2, Undo2 } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTh } from '@/lib/thai';
import { formatPeriodTh } from '@/lib/payroll';
import ExternalAgents from './ExternalAgents';
import WhtIssueButton from '@/components/WhtIssueButton';
import { EXTERNAL_MODES, agentRateLabel, agentTiers, describeTiers, externalModeRate, normaliseTiers } from '@/lib/commission-tiers';

const TYPE_LABEL = { internal: 'พนักงาน', external: 'เซลภายนอก' };
const MONTHS_TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

function shiftMonth(ym, step) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + step, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTHS_TH[m - 1]} ${y + 543}`;
}
/** ตัวอย่างขั้นบันไดตอนเปิดใช้ครั้งแรก — ตามที่เจ้าของระบบยกตัวอย่างไว้ */
const SAMPLE_TIERS = [
  { from: 1, percent: 0 },
  { from: 4, percent: 2 },
  { from: 7, percent: 3 },
  { from: 11, percent: 5 },
];

async function call(url, method, body) {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'บันทึกไม่สำเร็จ');
  return data;
}

export default function CommissionBoard({ tab, month, agents, pending, settled, companies, employees, canManage, external }) {
  const router = useRouter();
  const go = (next) => {
    const p = new URLSearchParams({ month, tab, ...next });
    router.push(`/commission?${p.toString()}`, { scroll: false });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-[var(--color-line)] p-0.5">
          {[
            ['summary', 'ค่าคอมรายเซล'],
            ['agents', 'เซลและเรทค่าคอม'],
            ['external', 'เซลภายนอก'],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => go({ tab: k })}
              className={`px-3 py-1.5 text-sm rounded-md ${
                tab === k ? 'bg-[var(--color-brand)] text-white font-medium' : 'text-[var(--color-ink-soft)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'summary' ? (
          <div className="flex items-center gap-1 ms-auto">
            <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => go({ month: shiftMonth(month, -1) })} aria-label="เดือนก่อนหน้า">
              <ChevronLeft size={16} />
            </button>
            <span className="text-sm font-medium w-28 text-center">ตัดจ่าย {monthLabel(month)}</span>
            <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => go({ month: shiftMonth(month, 1) })} aria-label="เดือนถัดไป">
              <ChevronRight size={16} />
            </button>
          </div>
        ) : null}
      </div>

      {tab === 'summary' ? <Summary agents={agents} pending={pending} settled={settled} canManage={canManage} /> : null}
      {tab === 'agents' ? <AgentSettings agents={agents} companies={companies} employees={employees} canManage={canManage} /> : null}
      {tab === 'external' && external ? (
        <ExternalAgents agents={agents.filter((a) => a.type === 'external')} {...external} companies={companies} canManage={canManage} />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ค่าคอมรายเซล
// ---------------------------------------------------------------------------

function Summary({ agents, pending, settled, canManage }) {
  const groups = useMemo(() => {
    return agents
      .map((a) => {
        const p = pending.filter((r) => r.agentId === a.id);
        const s = settled.filter((r) => r.agentId === a.id);
        return {
          agent: a,
          pending: p,
          settled: s,
          pendingAmount: p.reduce((t, r) => t + r.amount, 0),
          settledAmount: s.reduce((t, r) => t + Number(r.amount), 0),
        };
      })
      .filter((g) => g.pending.length || g.settled.length);
  }, [agents, pending, settled]);

  if (agents.length === 0) {
    return (
      <EmptyState
        icon="BadgePercent"
        title="ยังไม่มีเซล"
        description={canManage ? 'เพิ่มพนักงานหรือเซลภายนอกที่แท็บ "เซลและเรทค่าคอม" แล้วเลือกเซลในหน้าเอกสารขาย' : 'ผู้บริหารยังไม่ได้ตั้งคุณเป็นเซล'}
      />
    );
  }
  if (groups.length === 0) {
    return (
      <EmptyState
        icon="BadgePercent"
        title="ยังไม่มีค่าคอมในช่วงนี้"
        description="ค่าคอมขึ้นเมื่อเอกสารขายที่ผูกเซลไว้ถูกชำระครบ — เลือกเซลได้ที่หน้าเอกสารขายแต่ละใบ"
      />
    );
  }

  return groups.map((g) => <AgentCard key={g.agent.id} group={g} canManage={canManage} />);
}

function AgentCard({ group, canManage }) {
  const router = useRouter();
  const { agent } = group;
  const external = agent.type === 'external';
  const [picked, setPicked] = useState(() => new Set(group.pending.map((r) => r.documentId)));
  const [paidAt, setPaidAt] = useState(() => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10));
  const [paidRef, setPaidRef] = useState('');
  const [busy, setBusy] = useState(false);

  const chosen = group.pending.filter((r) => picked.has(r.documentId));
  const chosenAmount = chosen.reduce((t, r) => t + r.amount, 0);
  const chosenWht = chosen.reduce((t, r) => t + r.withholdingAmount, 0);

  async function payout() {
    if (chosen.length === 0) return toast.error('เลือกรายการที่จ่ายก่อน');
    setBusy(true);
    try {
      await call('/api/commission/payouts', 'POST', {
        agentId: agent.id,
        documentIds: chosen.map((r) => r.documentId),
        paidAt,
        paidRef,
      });
      toast.success(`บันทึกจ่าย ${agent.name} แล้ว`);
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  /**
   * เปลี่ยนแบบของงานเซลภายนอก (ส่งงาน ↔ ปิดเอง) ก่อนกดจ่าย — แก้ที่ใบที่ผูกเซลไว้
   * % ถูกตั้งใหม่ตามเรทของแบบนั้น (ใบที่เคยตกลง % พิเศษจะถูกแทนด้วยเรทของแบบที่เลือก)
   */
  async function changeMode(row, mode) {
    setBusy(true);
    try {
      await call(`/api/sales/${row.ownerDocumentId}`, 'PATCH', { action: 'setSalesAgent', salesAgentId: agent.id, commissionMode: mode, commissionPercent: '' });
      toast.success(`${row.docNumber}: ${EXTERNAL_MODES[mode].label} (${externalModeRate(agent, mode)}%)`);
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function undo(row) {
    if (!confirm(`ยกเลิกการบันทึกจ่าย ${row.document.docNumber}? ค่าคอมจะกลับไปค้างจ่าย`)) return;
    try {
      await call(`/api/commission/payouts?id=${row.id}`, 'DELETE');
      toast.success('ยกเลิกแล้ว');
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    }
  }

  const toggle = (id) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Card
      title={
        <span>
          {agent.name}{' '}
          <span className="text-xs font-normal text-[var(--color-ink-muted)]">
            {TYPE_LABEL[agent.type]}
            {agent.employee?.employeeCode ? ` · ${agent.employee.employeeCode}` : ''}
            {agent.company?.code ? ` · ${agent.company.code}` : ''}
          </span>
        </span>
      }
      action={
        <span className="text-sm tnum">
          ค้าง <strong>{formatBaht(group.pendingAmount)}</strong>
          {group.settledAmount ? <span className="text-[var(--color-ink-muted)]"> · ตัดจ่ายเดือนนี้ {formatBaht(group.settledAmount)}</span> : null}
        </span>
      }
      bodyClass="card-body p-0"
    >
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              {external && canManage ? <th className="w-8" /> : null}
              <th>เอกสาร</th>
              <th>ลูกค้า</th>
              <th>ชำระครบ</th>
              <th className="text-end">ฐาน (ก่อน VAT)</th>
              <th className="text-end">%</th>
              <th className="text-end">ค่าคอม</th>
              {external ? <th className="text-end">หัก ณ ที่จ่าย</th> : null}
              <th>สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {group.pending.map((r) => (
              <tr key={`p-${r.documentId}`}>
                {external && canManage ? (
                  <td>
                    <input type="checkbox" checked={picked.has(r.documentId)} onChange={() => toggle(r.documentId)} aria-label="เลือกจ่าย" />
                  </td>
                ) : null}
                <td>
                  <Link href={`/sales/${r.documentId}`} className="text-[var(--color-brand)] hover:underline">
                    {r.docNumber}
                  </Link>
                </td>
                <td className="max-w-48 truncate" title={r.customerName}>{r.customerName}</td>
                <td>{formatDateTh(r.earnedAt)}</td>
                <td className="text-end tnum">{formatBaht(r.baseAmount)}</td>
                <td className="text-end tnum">
                  {r.ratePercent}
                  {r.tierRank ? <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">งานที่ {r.tierRank} ของเดือน</span> : null}
                  {external ? (
                    canManage ? (
                      <select
                        className="select mt-1 h-7 py-0 text-xs w-auto"
                        value={r.mode ?? 'referral'}
                        disabled={busy}
                        onChange={(e) => changeMode(r, e.target.value)}
                        aria-label="แบบของงาน"
                      >
                        {Object.entries(EXTERNAL_MODES).map(([k, m]) => (
                          <option key={k} value={k}>
                            {m.label} ({externalModeRate(agent, k)}%)
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">{EXTERNAL_MODES[r.mode ?? 'referral']?.label}</span>
                    )
                  ) : null}
                </td>
                <td className="text-end tnum font-medium">{formatBaht(r.amount)}</td>
                {external ? <td className="text-end tnum">{formatBaht(r.withholdingAmount)}</td> : null}
                <td>
                  <span className="badge badge-warn">{external ? 'รอจ่าย' : 'รอเข้ารอบเงินเดือน'}</span>
                </td>
              </tr>
            ))}
            {group.settled.map((r) => (
              <tr key={`s-${r.id}`}>
                {external && canManage ? <td /> : null}
                <td>
                  <Link href={`/sales/${r.document.id}`} className="text-[var(--color-brand)] hover:underline">
                    {r.document.docNumber}
                  </Link>
                </td>
                <td className="max-w-48 truncate" title={r.document.customerName}>{r.document.customerName}</td>
                <td>{formatDateTh(r.earnedAt)}</td>
                <td className="text-end tnum">{formatBaht(r.baseAmount)}</td>
                <td className="text-end tnum">
                  {Number(r.ratePercent)}
                  {r.commissionMode ? <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">{EXTERNAL_MODES[r.commissionMode]?.label}</span> : null}
                </td>
                <td className="text-end tnum font-medium">{formatBaht(r.amount)}</td>
                {external ? <td className="text-end tnum">{formatBaht(r.withholdingAmount)}</td> : null}
                <td>
                  {r.payslip ? (
                    <span className="badge badge-ok">สลิปรอบ {formatPeriodTh(r.payslip.period.period)}</span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="badge badge-ok" title={r.paidRef ?? ''}>จ่ายแล้ว {formatDateTh(r.paidAt)}</span>
                      {r.whtCertificateId ? (
                        <a
                          href={`/api/wht-certificates/${r.whtCertificateId}/pdf`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-[var(--color-brand)] hover:underline"
                        >
                          <FileBadge size={12} /> 50 ทวิ
                        </a>
                      ) : null}
                      {canManage ? (
                        <button type="button" className="text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]" onClick={() => undo(r)} title="ยกเลิกการบันทึกจ่าย">
                          <Undo2 size={13} />
                        </button>
                      ) : null}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {external && canManage && group.settled.some((r) => !r.payslip && r.paidAt && !r.whtCertificateId && Number(r.withholdingAmount) > 0) ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-line)] px-4 py-3 text-sm">
          <span className="text-[var(--color-ink-muted)]">
            จ่ายแล้วแต่ยังไม่ออก 50 ทวิ{' '}
            {group.settled.filter((r) => !r.payslip && r.paidAt && !r.whtCertificateId && Number(r.withholdingAmount) > 0).length} รายการ — ออกรวมเป็นใบเดียว
            (ค่านายหน้า 40(2) · ภ.ง.ด.3)
          </span>
          <WhtIssueButton
            source="commission"
            agentId={agent.id}
            ids={group.settled.filter((r) => !r.payslip && r.paidAt && !r.whtCertificateId && Number(r.withholdingAmount) > 0).map((r) => r.id)}
          />
        </div>
      ) : null}

      {external && canManage && group.pending.length > 0 ? (
        <div className="flex flex-wrap items-end gap-2 border-t border-[var(--color-line)] px-4 py-3">
          <div className="field mb-0 w-40">
            <label className="label">วันที่จ่าย</label>
            <input type="date" className="input" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
          </div>
          <div className="field mb-0 flex-1 min-w-48">
            <label className="label">อ้างอิงการโอน</label>
            <input className="input" placeholder="เช่น เลขที่สลิปโอน" value={paidRef} onChange={(e) => setPaidRef(e.target.value)} />
          </div>
          <div className="text-sm tnum">
            จ่ายสุทธิ <strong>{formatBaht(chosenAmount - chosenWht)}</strong>
            <span className="block text-xs text-[var(--color-ink-muted)]">
              ค่าคอม {formatBaht(chosenAmount)} − หัก ณ ที่จ่าย {formatBaht(chosenWht)}
            </span>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={payout} disabled={busy || chosen.length === 0}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกจ่าย {chosen.length} ใบ
          </button>
        </div>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// เซลและเรทค่าคอม
// ---------------------------------------------------------------------------

const pct = (v) => (v == null || v === '' ? '' : String(Number(v)));

/**
 * วิธีคิดค่าคอมของพนักงาน — แปลงไปเป็นค่าที่บันทึกจริง (ratePercent)
 *   tiered / standard = ratePercent null (ใช้ของบริษัท: ขั้นบันไดถ้าเปิดไว้ ไม่งั้นอัตรามาตรฐาน)
 *   fixed             = ratePercent = ตัวเลขที่กรอก (เรทคงที่เฉพาะคน ไม่ใช้ขั้นบันได)
 */
function internalMethodOf(agent) {
  return agent.ratePercent == null ? 'company' : 'fixed';
}

function companyOf(companies, agentLike) {
  return companies.find((c) => c.id === agentLike.companyId) ?? agentLike.company ?? null;
}

/** สรุปสั้น ๆ ว่าเซลคนนี้ได้ค่าคอมอย่างไร */
function rateSummary(agent, company) {
  const a = { ...agent, company };
  if (agent.type === 'external') return agentRateLabel(a);
  const tiers = agentTiers(a);
  if (tiers) return describeTiers(tiers);
  return `${agent.ratePercent != null ? Number(agent.ratePercent) : Number(company?.commissionInternalPercent ?? 0)}% ทุกงาน${agent.ratePercent != null ? ' (เรทเฉพาะคน)' : ''}`;
}

function AgentSettings({ agents, companies, employees, canManage }) {
  return (
    <>
      {canManage && companies.length > 0 ? <CompanyRates companies={companies} /> : null}
      {canManage ? <NewAgent employees={employees} companies={companies} /> : null}
      <Card title={`รายชื่อเซล (${agents.length})`} bodyClass="card-body p-0">
        {agents.length === 0 ? (
          <p className="text-center text-sm text-[var(--color-ink-muted)] py-6">ยังไม่มีเซล — เพิ่มได้ที่การ์ดด้านบน</p>
        ) : (
          <ul className="divide-y divide-[var(--color-line)]">
            {agents.map((a) => (
              <AgentRow key={a.id} agent={a} company={companyOf(companies, a)} canManage={canManage} />
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

// ---- เรทมาตรฐานของบริษัท ---------------------------------------------------

function CompanyRates({ companies }) {
  const router = useRouter();
  const [form, setForm] = useState(() =>
    Object.fromEntries(
      companies.map((c) => {
        const tiers = normaliseTiers(c.commissionInternalTiers);
        return [
          c.id,
          {
            internal: pct(c.commissionInternalPercent),
            external: pct(c.commissionExternalPercent),
            externalClosed: pct(c.commissionExternalClosedPercent ?? 15),
            useTiers: tiers.length > 0,
            tiers: (tiers.length ? tiers : SAMPLE_TIERS).map((t) => ({ from: String(t.from), percent: String(t.percent) })),
          },
        ];
      })
    )
  );
  const [busy, setBusy] = useState(null);
  const patch = (id, fn) => setForm((f) => ({ ...f, [id]: fn(f[id]) }));

  // override = ค่าที่เพิ่งเปลี่ยน (เช่นติ๊กเปิด/ปิดขั้นบันได) — state ยังไม่อัปเดตในรอบนี้
  async function save(companyId, override) {
    const f = { ...form[companyId], ...(override ?? {}) };
    setBusy(companyId);
    try {
      await call('/api/commission/rates', 'PATCH', {
        companyId,
        internal: f.internal,
        external: f.external,
        externalClosed: f.externalClosed,
        internalTiers: f.useTiers ? f.tiers.filter((t) => t.from !== '').map((t) => ({ from: Number(t.from), percent: Number(t.percent) || 0 })) : [],
      });
      toast.success(
        override && 'useTiers' in override
          ? override.useTiers
            ? 'เปิดค่าคอมขั้นบันไดแล้ว'
            : 'ปิดค่าคอมขั้นบันไดแล้ว — พนักงานที่ใช้มาตรฐานบริษัทกลับไปได้อัตราเดียว'
          : 'บันทึกเรทมาตรฐานแล้ว'
      );
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  const input = (id, k) => (
    <input
      type="number"
      min="0"
      max="100"
      step="0.01"
      className="input tnum text-end w-24"
      value={form[id][k]}
      onChange={(e) => patch(id, (f) => ({ ...f, [k]: e.target.value }))}
    />
  );

  return (
    <Card title="เรทค่าคอมมาตรฐานของบริษัท (% ของยอดก่อน VAT)">
      <p className="hint mb-3">ใช้กับเซลที่เลือก &quot;ตามมาตรฐานบริษัท&quot; · ใบที่ตรึง % ไว้แล้วไม่เปลี่ยนตาม</p>
      <div className="space-y-4">
        {companies.map((c) => {
          const f = form[c.id];
          return (
            <div key={c.id} className="rounded-xl border border-[var(--color-line)] p-4 space-y-4">
              {companies.length > 1 ? <p className="font-semibold">{c.name}</p> : null}
              <div className="grid gap-4 lg:grid-cols-2">
                {/* ---- พนักงาน ---- */}
                <section className="space-y-2">
                  <p className="text-sm font-medium">พนักงาน (เข้าสลิปเงินเดือน)</p>
                  <label className="flex items-center gap-2 text-sm">
                    อัตรามาตรฐาน {input(c.id, 'internal')} %
                    <span className="text-xs text-[var(--color-ink-muted)]">{f.useTiers ? '(ใช้เมื่อปิดขั้นบันได)' : 'ทุกงาน'}</span>
                  </label>
                  <TierEditor
                    value={f}
                    onChange={(fn) => patch(c.id, fn)}
                    busy={busy === c.id}
                    // ติ๊กเปิด/ปิด = บันทึกทันที — เดิมต้องกดปุ่มบันทึกแยก คนติ๊กแล้วนึกว่าเสร็จ
                    onToggle={(useTiers) => {
                      patch(c.id, (x) => ({ ...x, useTiers }));
                      save(c.id, { useTiers });
                    }}
                  />
                </section>
                {/* ---- เซลภายนอก ---- */}
                <section className="space-y-2">
                  <p className="text-sm font-medium">เซลภายนอก (จ่ายแยก หัก ณ ที่จ่าย) — เลือกแบบรายงาน</p>
                  <label className="flex items-center gap-2 text-sm">
                    <span className="w-44">{EXTERNAL_MODES.referral.label}</span> {input(c.id, 'external')} %
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <span className="w-44">{EXTERNAL_MODES.closed.label}</span> {input(c.id, 'externalClosed')} %
                  </label>
                </section>
              </div>
              <div className="flex justify-end border-t border-[var(--color-line)] pt-3">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => save(c.id)} disabled={busy === c.id}>
                  {busy === c.id ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกเรทมาตรฐาน
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/**
 * ขั้นบันไดค่าคอมพนักงาน — ตั้งเป็น "ตั้งแต่งานที่ N ของเดือน ได้ X%"
 * ขั้นสุดท้ายคือเพดาน (ได้ % นั้นทุกงานถัดไป) · พนักงานที่ตั้งเรทคงที่เฉพาะคนไม่ใช้ตารางนี้
 */
function TierEditor({ value, onChange, onToggle, busy }) {
  const tiers = normaliseTiers(value.tiers.map((t) => ({ from: Number(t.from), percent: Number(t.percent) })));
  const setTier = (i, k, v) => onChange((f) => ({ ...f, tiers: f.tiers.map((t, j) => (j === i ? { ...t, [k]: v } : t)) }));

  return (
    <div className="rounded-lg bg-[var(--color-surface-muted)] p-3 space-y-2">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={value.useTiers} disabled={busy} onChange={(e) => onToggle(e.target.checked)} />
        ใช้ขั้นบันไดตามจำนวนงานที่ชำระครบในเดือน
      </label>
      {value.useTiers ? (
        <>
          <div className="space-y-1.5">
            {value.tiers.map((t, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <span>ตั้งแต่งานที่</span>
                <input type="number" min="1" step="1" className="input tnum text-end w-20" value={t.from} onChange={(e) => setTier(i, 'from', e.target.value)} />
                <span>ได้</span>
                <input type="number" min="0" max="100" step="0.01" className="input tnum text-end w-24" value={t.percent} onChange={(e) => setTier(i, 'percent', e.target.value)} />
                <span>%</span>
                <button
                  type="button"
                  className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)] disabled:opacity-30"
                  disabled={value.tiers.length === 1}
                  onClick={() => onChange((f) => ({ ...f, tiers: f.tiers.filter((_, j) => j !== i) }))}
                  aria-label="ลบขั้น"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                onChange((f) => {
                  const last = Number(f.tiers[f.tiers.length - 1]?.from) || 0;
                  return { ...f, tiers: [...f.tiers, { from: String(last + 3), percent: '' }] };
                })
              }
            >
              <Plus size={13} /> เพิ่มขั้น
            </button>
          </div>
          {tiers.length ? (
            <p className="text-xs text-[var(--color-ink-muted)]">
              {describeTiers(tiers)} · ขั้นสุดท้ายคือเพดาน · คิดทีละงานตามลำดับวันที่ชำระครบ (ไม่ปรับย้อนงานก่อนหน้า) · นับใหม่ทุกเดือน · แก้ตัวเลขแล้วกด
              &quot;บันทึกเรทมาตรฐาน&quot;
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-xs text-[var(--color-ink-muted)]">ปิดอยู่ — พนักงานที่ใช้มาตรฐานบริษัทได้อัตราเดียวทุกงาน</p>
      )}
    </div>
  );
}

// ---- วิธีคิดค่าคอมรายคน -----------------------------------------------------

/**
 * ตัวเลือกวิธีคิดของพนักงาน: ตามมาตรฐานบริษัท (ขั้นบันไดถ้าบริษัทเปิดไว้) / เรทคงที่เฉพาะคน
 * value = { method: 'company' | 'fixed', rate: '' }
 */
function InternalRateField({ value, onChange, company, compact = false }) {
  const tiers = normaliseTiers(company?.commissionInternalTiers);
  const companyLabel = tiers.length ? 'ขั้นบันไดของบริษัท' : `มาตรฐานบริษัท ${Number(company?.commissionInternalPercent ?? 0)}%`;
  return (
    <div className={`flex flex-wrap items-center gap-2 text-sm ${compact ? '' : 'mt-1'}`}>
      {[
        ['company', companyLabel],
        ['fixed', 'เรทคงที่เฉพาะคน'],
      ].map(([k, label]) => (
        <label
          key={k}
          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 cursor-pointer ${
            value.method === k ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)]' : 'border-[var(--color-line)]'
          }`}
        >
          <input type="radio" checked={value.method === k} onChange={() => onChange({ ...value, method: k })} />
          {label}
        </label>
      ))}
      {value.method === 'fixed' ? (
        <span className="flex items-center gap-1">
          <input
            type="number"
            min="0"
            max="100"
            step="0.01"
            className="input tnum text-end w-24"
            placeholder={String(Number(company?.commissionInternalPercent ?? 0))}
            value={value.rate}
            onChange={(e) => onChange({ ...value, rate: e.target.value })}
          />
          %
        </span>
      ) : null}
    </div>
  );
}

function ExternalRateFields({ value, onChange, company }) {
  const field = (k, mode, fallback) => (
    <label className="flex items-center gap-1.5 text-sm">
      <span className="text-[var(--color-ink-soft)]">{EXTERNAL_MODES[mode].short}</span>
      <input
        type="number"
        min="0"
        max="100"
        step="0.01"
        className="input tnum text-end w-20"
        placeholder={String(fallback)}
        value={value[k]}
        onChange={(e) => onChange({ ...value, [k]: e.target.value })}
      />
      %
    </label>
  );
  return (
    <div className="flex flex-wrap items-center gap-3">
      {field('rate', 'referral', Number(company?.commissionExternalPercent ?? 10))}
      {field('closedRate', 'closed', Number(company?.commissionExternalClosedPercent ?? 15))}
      <label className="flex items-center gap-1.5 text-sm">
        <span className="text-[var(--color-ink-soft)]">หัก ณ ที่จ่าย</span>
        <input
          type="number"
          min="0"
          max="100"
          step="0.01"
          className="input tnum text-end w-20"
          placeholder="3"
          value={value.wht}
          onChange={(e) => onChange({ ...value, wht: e.target.value })}
        />
        %
      </label>
    </div>
  );
}

/** ค่าในฟอร์ม → ฟิลด์ที่ส่งไป API (ช่องว่าง = ใช้มาตรฐานบริษัท) */
function rateBody(type, v) {
  if (type === 'external') return { ratePercent: v.rate, closedRatePercent: v.closedRate, withholdingPercent: v.wht };
  return { ratePercent: v.method === 'fixed' ? v.rate : '' };
}

function initialRates(agent) {
  return {
    method: internalMethodOf(agent),
    rate: pct(agent.ratePercent),
    closedRate: pct(agent.closedRatePercent),
    wht: pct(agent.withholdingPercent),
  };
}

function AgentRow({ agent, company, canManage }) {
  const router = useRouter();
  const [rates, setRates] = useState(() => initialRates(agent));
  const [busy, setBusy] = useState(false);
  const external = agent.type === 'external';
  const dirty = JSON.stringify(rates) !== JSON.stringify(initialRates(agent));

  async function patch(body, message) {
    setBusy(true);
    try {
      await call(`/api/commission/agents/${agent.id}`, 'PATCH', body);
      toast.success(message);
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!external && rates.method === 'fixed' && rates.rate === '') return toast.error('กรอก % ของเรทคงที่');
    await patch(rateBody(agent.type, rates), `บันทึกเรทของ ${agent.name} แล้ว`);
  }
  async function remove() {
    if (!confirm(`ลบเซล ${agent.name}?`)) return;
    setBusy(true);
    try {
      await call(`/api/commission/agents/${agent.id}`, 'DELETE');
      toast.success('ลบแล้ว');
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className={`px-4 py-3 ${agent.isActive ? '' : 'opacity-60'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">
            {agent.name} <span className={`badge ${external ? 'badge-warn' : 'badge-info'}`}>{TYPE_LABEL[agent.type]}</span>
            {!agent.isActive ? <span className="badge badge-neutral ms-1">ปิดใช้งาน</span> : null}
          </p>
          <p className="text-xs text-[var(--color-ink-muted)]">
            {[agent.employee?.employeeCode, agent.company?.code, agent.phone, agent.taxId ? `เลขภาษี ${agent.taxId}` : null].filter(Boolean).join(' · ')}
          </p>
          <p className="text-xs text-[var(--color-ink-soft)] mt-0.5">ได้ค่าคอม: {rateSummary(agent, company)}</p>
        </div>
        {canManage ? (
          <span className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={agent.isActive}
                disabled={busy}
                onChange={(e) => patch({ isActive: e.target.checked }, e.target.checked ? 'เปิดใช้งานแล้ว' : 'ปิดใช้งานแล้ว')}
              />
              ใช้งาน
            </label>
            <button type="button" className="btn btn-ghost btn-sm px-2 text-[var(--color-danger)]" onClick={remove} disabled={busy} aria-label="ลบ" title="ลบ (ได้เฉพาะเซลที่ยังไม่เคยผูกเอกสาร)">
              <Trash2 size={14} />
            </button>
          </span>
        ) : null}
      </div>

      {canManage ? (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {external ? (
            <ExternalRateFields value={rates} onChange={setRates} company={company} />
          ) : (
            <InternalRateField value={rates} onChange={setRates} company={company} compact />
          )}
          {dirty ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

// ---- เพิ่มเซล -----------------------------------------------------------------

function NewAgent({ employees, companies }) {
  const router = useRouter();
  const EMPTY = {
    type: 'internal',
    employeeId: '',
    name: '',
    phone: '',
    taxId: '',
    companyId: companies[0]?.id ?? '',
    rates: { method: 'company', rate: '', closedRate: '', wht: '' },
  };
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const employee = employees.find((e) => e.id === form.employeeId);
  // เรทมาตรฐานที่จะได้ = ของบริษัทที่พนักงานสังกัด (คนนอก = บริษัทที่เลือก)
  const company =
    form.type === 'internal' ? companies.find((c) => c.code === employee?.company?.code) ?? companies[0] : companies.find((c) => c.id === form.companyId);

  async function add() {
    if (form.type === 'internal' && !form.employeeId) return toast.error('เลือกพนักงานก่อน');
    if (form.type === 'external' && !form.name.trim()) return toast.error('กรอกชื่อเซล');
    if (form.type === 'internal' && form.rates.method === 'fixed' && form.rates.rate === '') return toast.error('กรอก % ของเรทคงที่');
    setBusy(true);
    try {
      const { rates, ...rest } = form;
      await call('/api/commission/agents', 'POST', { ...rest, ...rateBody(form.type, rates) });
      toast.success('เพิ่มเซลแล้ว');
      setForm(EMPTY);
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="เพิ่มเซล">
      <div className="space-y-3">
        <div className="flex rounded-lg border border-[var(--color-line)] p-0.5 w-fit">
          {[
            ['internal', 'พนักงาน'],
            ['external', 'เซลภายนอก'],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setForm((f) => ({ ...f, type: k }))}
              className={`px-3 py-1.5 text-sm rounded-md ${form.type === k ? 'bg-[var(--color-brand)] text-white font-medium' : 'text-[var(--color-ink-soft)]'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {form.type === 'internal' ? (
          <>
            <div className="field mb-0 max-w-md">
              <label className="label">พนักงาน</label>
              <select className="select" value={form.employeeId} onChange={set('employeeId')}>
                <option value="">— เลือกพนักงาน —</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.employeeCode} · {e.firstName} {e.lastName}
                    {e.nickname ? ` (${e.nickname})` : ''}
                  </option>
                ))}
              </select>
              {employees.length === 0 ? <p className="hint">พนักงานทุกคนเป็นเซลแล้ว</p> : null}
            </div>
            <div>
              <p className="label mb-1">วิธีคิดค่าคอม</p>
              <InternalRateField value={form.rates} onChange={(rates) => setForm((f) => ({ ...f, rates }))} company={company} />
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <div className="field mb-0 flex-1 min-w-48">
                <label className="label">ชื่อเซล</label>
                <input className="input" value={form.name} onChange={set('name')} />
              </div>
              <div className="field mb-0 w-40">
                <label className="label">เบอร์โทร</label>
                <input className="input" inputMode="tel" value={form.phone} onChange={set('phone')} />
              </div>
              <div className="field mb-0 w-44">
                <label className="label">เลขผู้เสียภาษี (ออก 50 ทวิ)</label>
                <input className="input" inputMode="numeric" value={form.taxId} onChange={set('taxId')} />
              </div>
              {companies.length > 1 ? (
                <div className="field mb-0 w-56">
                  <label className="label">สังกัดบริษัท (ใช้เรทมาตรฐาน)</label>
                  <select className="select" value={form.companyId} onChange={set('companyId')}>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
            <div>
              <p className="label mb-1">เรทค่าคอม (เว้นว่าง = มาตรฐานบริษัท)</p>
              <ExternalRateFields value={form.rates} onChange={(rates) => setForm((f) => ({ ...f, rates }))} company={company} />
            </div>
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-line)] pt-3">
          <p className="hint">
            {form.type === 'internal'
              ? 'พนักงานได้ค่าคอมเข้าสลิปเงินเดือนอัตโนมัติเมื่อลูกค้าชำระครบ'
              : 'เซลภายนอกจ่ายแยกพร้อมหัก ณ ที่จ่าย · เลือกแบบงาน (ส่งงาน / ปิดเอง) ได้ที่ใบขายหรือก่อนกดบันทึกจ่าย'}
          </p>
          <button type="button" className="btn btn-primary btn-sm" onClick={add} disabled={busy}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Plus size={14} />} เพิ่มเซล
          </button>
        </div>
      </div>
    </Card>
  );
}
