'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { BadgePercent, LoaderCircle } from 'lucide-react';
import { Card } from '@/components/ui';
import { formatBaht } from '@/lib/thai';
import { formatPeriodTh } from '@/lib/payroll';
import { EXTERNAL_MODES, agentTiers, describeTiers, externalModeRate, flatAgentRate, normaliseMode } from '@/lib/commission-tiers';

const TYPE_SHORT = { internal: 'พนักงาน', external: 'เซลภายนอก' };

/** เรทอัตราเดียวของเซล (null = ขั้นบันได) — สูตรเดียวกับ lib/commission.agentRate */
const defaultRate = (agent, mode) => (agent ? flatAgentRate(agent, agent.company, mode) : 0);

/**
 * เซลผู้ขายของใบนี้ + ค่าคอมที่จะได้
 *
 * ค่าคอมเกิดเมื่อลูกค้าชำระครบ (ดู lib/commission.js) — แผงนี้บอกสถานะให้เซลเห็นว่า
 * งานนี้ "รอลูกค้าจ่าย" "รอตัดเข้ารอบเงินเดือน" หรือ "จ่ายแล้ว"
 */
export default function SalesAgentPanel({ document: doc, agents, settled, canEdit }) {
  const router = useRouter();
  const effectiveId = doc.salesAgentId ?? doc.inheritedAgentId ?? '';
  const effectivePercent = doc.salesAgentId ? doc.commissionPercent : doc.inheritedPercent;
  const [agentId, setAgentId] = useState(effectiveId);
  const effectiveMode = doc.salesAgentId ? doc.commissionMode : doc.inheritedMode;
  const [percent, setPercent] = useState(effectivePercent == null ? '' : String(effectivePercent));
  const [mode, setMode] = useState(effectiveMode ?? 'referral');
  const [busy, setBusy] = useState(false);

  const agent = agents.find((a) => a.id === agentId) ?? null;
  // เซลขั้นบันไดที่ไม่ได้ตกลง % พิเศษ — รู้ % ตอนลูกค้าชำระครบ (ลำดับงานในเดือน)
  const tiers = percent === '' ? agentTiers(agent) : null;
  const external = agent?.type === 'external';
  const rate = percent === '' ? defaultRate(agent, mode) : Number(percent) || 0;
  const amount = agent && rate != null ? Math.round(doc.baseAmount * rate) / 100 : 0;
  const dirty =
    agentId !== effectiveId ||
    percent !== (effectivePercent == null ? '' : String(effectivePercent)) ||
    (external && mode !== (normaliseMode(agent, effectiveMode) ?? 'referral'));
  const locked = Boolean(settled);

  async function save() {
    setBusy(true);
    try {
      const res = await fetch(`/api/sales/${doc.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'setSalesAgent', salesAgentId: agentId || null, commissionPercent: percent, commissionMode: external ? mode : null }),
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
      toast.success(agentId ? 'บันทึกเซลผู้ขายแล้ว' : 'เอาเซลออกแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  const status = locked
    ? settled.payslip
      ? `เข้าสลิปเงินเดือนรอบ ${formatPeriodTh(settled.payslip.period.period)} แล้ว (${formatBaht(settled.amount)})`
      : `จ่ายแล้ว ${formatBaht(settled.amount)}`
    : !agent
      ? null
      : doc.status === 'paid'
        ? 'ลูกค้าชำระครบแล้ว — รอตัดจ่าย (พนักงาน: เข้ารอบเงินเดือนถัดไปอัตโนมัติ)'
        : doc.docType === 'quotation'
          ? 'นับค่าคอมเมื่อใบปลายทาง (ใบแจ้งหนี้/ใบเสร็จ) ชำระครบ'
          : 'รอลูกค้าชำระครบ';

  return (
    <Card
      title="เซลผู้ขาย / ค่าคอมมิชชั่น"
      className="mt-5"
      action={
        <Link href="/commission" className="text-xs text-[var(--color-brand)] hover:underline">
          หน้าค่าคอมมิชชั่น
        </Link>
      }
    >
      {canEdit && !locked ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="field mb-0 flex-1 min-w-56">
            <label className="label">เซลผู้ขาย</label>
            <select className="select" value={agentId} onChange={(e) => { setAgentId(e.target.value); setPercent(''); }}>
              <option value="">— ไม่มีเซล —</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id} disabled={!a.isActive && a.id !== effectiveId}>
                  {a.name} · {TYPE_SHORT[a.type] ?? a.type}
                  {a.company?.code ? ` · ${a.company.code}` : ''}
                  {a.isActive ? '' : ' (ปิดใช้งาน)'}
                </option>
              ))}
            </select>
          </div>
          {agent ? (
            <div className="field mb-0 w-36">
              <label className="label">% ค่าคอม</label>
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                className="input tnum text-end"
                placeholder={agentTiers(agent) ? 'ขั้นบันได' : `เรทเซล ${defaultRate(agent, mode)}`}
                value={percent}
                onChange={(e) => setPercent(e.target.value)}
              />
            </div>
          ) : null}
          <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy || !dirty}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก
          </button>
          {external ? (
            <div className="w-full flex flex-wrap gap-2 text-sm">
              {Object.entries(EXTERNAL_MODES).map(([k, m]) => (
                <label
                  key={k}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 cursor-pointer ${
                    mode === k ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)]' : 'border-[var(--color-line)]'
                  }`}
                >
                  <input
                    type="radio"
                    name="commission-mode"
                    checked={mode === k}
                    onChange={() => {
                      setMode(k);
                      setPercent('');
                    }}
                  />
                  {m.label} <span className="tnum font-medium">{externalModeRate(agent, k)}%</span>
                </label>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-sm">
          {agent ? (
            <>
              <strong>{agent.name}</strong> · {TYPE_SHORT[agent.type]}
              {external ? ` · ${EXTERNAL_MODES[mode]?.label}` : ''}
            </>
          ) : (
            'ยังไม่ได้ระบุเซล'
          )}
        </p>
      )}

      {agent && tiers && !locked ? (
        <p className="mt-3 flex items-start gap-2 text-sm">
          <BadgePercent size={15} className="mt-0.5 text-[var(--color-brand)]" />
          <span>
            ฐาน (ก่อน VAT) {formatBaht(doc.baseAmount)} × % ตามขั้นบันได — คิดตอนลูกค้าชำระครบ จากลำดับงานของเดือนนั้น
            <span className="block text-xs text-[var(--color-ink-muted)]">{describeTiers(tiers)}</span>
          </span>
        </p>
      ) : agent ? (
        <p className="mt-3 flex items-center gap-2 text-sm">
          <BadgePercent size={15} className="text-[var(--color-brand)]" />
          ฐาน (ก่อน VAT) {formatBaht(doc.baseAmount)} × {locked ? Number(settled.ratePercent) : rate}% ={' '}
          <strong className="tnum">{formatBaht(locked ? settled.amount : amount)}</strong>
        </p>
      ) : null}
      {doc.inheritedAgentId && !doc.salesAgentId ? (
        <p className="hint mt-1">เซลตามใบต้นทาง</p>
      ) : null}
      {status ? <p className="hint mt-1">{status}</p> : null}
      {canEdit && !locked && agent ? (
        <p className="hint mt-1">
          {agentTiers(agent)
            ? 'เว้นช่อง % ว่าง = คิดตามขั้นบันได · ใส่ % = ตกลงพิเศษเฉพาะใบนี้ (ยังนับเป็นหนึ่งงานในลำดับของเดือน)'
            : 'เว้นช่อง % ว่าง = ใช้เรทของเซลคนนี้ ณ ตอนบันทึก (ตรึงไว้กับใบนี้ เปลี่ยนเรททีหลังไม่ย้อนมา)'}
        </p>
      ) : null}
    </Card>
  );
}
