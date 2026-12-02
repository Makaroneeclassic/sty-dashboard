'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, RotateCcw } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import ContractDoc from '@/components/ContractDoc';
import { formatDateTh } from '@/lib/thai';
import { CONTRACT_KINDS, CONTRACT_VARS, kindsOfLine } from '@/lib/contract-kinds';

const STATUS = {
  pending: { label: 'รอเซ็น', tone: 'badge-warn' },
  signed: { label: 'เซ็นแล้ว', tone: 'badge-ok' },
  void: { label: 'ยกเลิก', tone: 'badge-neutral' },
};

/** ข้อมูลตัวอย่างสำหรับพรีวิวแบบสัญญา */
const SAMPLE_VARS = {
  companyName: 'บริษัท ตัวอย่าง จำกัด',
  companyPhone: '02-000-0000',
  jobNumber: 'FJ-2569-0001',
  customerName: 'คุณลูกค้า ตัวอย่าง',
  customerPhone: '081-000-0000',
  site: 'คอนโดตัวอย่าง ห้อง 1201',
  films: 'Nano Ceramic Film 200 ตร.ฟ. (ห้องนอน)',
  totalSqft: '200',
  extraWork: 'ไม่มี',
  scheduledAt: '1 พฤศจิกายน 2569 09:00 น.',
  scheduledEndAt: '1 พฤศจิกายน 2569 17:00 น.',
  installerName: 'ช่างตัวอย่าง',
  installerPhone: '089-000-0000',
  teamSize: 2,
  warrantyYears: 5,
  amount: '12,000.00',
  agentName: 'นายตัวอย่าง ขายเก่ง',
  agentTaxId: '1100000000000',
  agentAddress: '99 ถนนตัวอย่าง แขวงตัวอย่าง เขตตัวอย่าง กรุงเทพฯ 10000',
  agentPhone: '089-000-0000',
  referralRate: 10,
  closedRate: 15,
  whtRate: 3,
  bankName: 'กสิกรไทย',
  bankAccountNo: '000-0-00000-0',
  bankAccountName: 'นายตัวอย่าง ขายเก่ง',
};

export default function ContractCenter({ company, companies, lines, templates, contracts, canManage }) {
  const router = useRouter();
  const [tab, setTab] = useState(canManage ? 'templates' : 'issued');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-[var(--color-line)] p-0.5">
          {[
            ...(canManage ? [['templates', 'แบบสัญญาแต่ละธุรกิจ']] : []),
            ['issued', `สัญญาที่ออกแล้ว (${contracts.length})`],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`px-3 py-1.5 text-sm rounded-md ${tab === k ? 'bg-[var(--color-brand)] text-white font-medium' : 'text-[var(--color-ink-soft)]'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {companies.length > 1 ? (
          <select className="select ms-auto" style={{ width: 'auto' }} value={company.id} onChange={(e) => router.push(`/contracts?company=${e.target.value}`)} aria-label="บริษัท">
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {tab === 'templates' && canManage ? (
        lines.map((line) => {
          const kinds = kindsOfLine(line.key);
          return (
            <Card key={line.key} title={line.label}>
              {kinds.length === 0 ? (
                <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่มีแบบสัญญาของธุรกิจนี้</p>
              ) : (
                <div className="space-y-4">
                  {kinds.map((k) => (
                    <TemplateEditor key={k.key} company={company} spec={k} template={templates.find((t) => t.kind === k.key)} />
                  ))}
                </div>
              )}
            </Card>
          );
        })
      ) : null}

      {tab === 'issued' ? (
        contracts.length === 0 ? (
          <EmptyState icon="FileSignature" title="ยังไม่มีสัญญาที่ออก" description="สัญญาที่ออกให้เซ็นจะแสดงที่นี่" />
        ) : (
          <Card bodyClass="card-body p-0">
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>ออกเมื่อ</th>
                    <th>ชนิด</th>
                    <th>ใบงาน</th>
                    <th>ลูกค้า / เซล</th>
                    <th>ผู้เซ็น</th>
                    <th>สถานะ</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {contracts.map((c) => (
                    <tr key={c.id}>
                      <td className="whitespace-nowrap">{formatDateTh(c.createdAt)}</td>
                      <td>{CONTRACT_KINDS[c.kind]?.short ?? c.kind}</td>
                      <td className="tnum">{c.jobNumber ?? '-'}</td>
                      <td>{c.customerName ?? '-'}</td>
                      <td>
                        {c.signerName ?? '-'}
                        {c.signedAt ? (
                          <span className="block text-xs text-[var(--color-ink-muted)]">
                            {formatDateTh(c.signedAt)} · {c.signedVia === 'link' ? 'ผ่านลิงก์' : 'หน้างาน'}
                          </span>
                        ) : null}
                      </td>
                      <td>
                        <span className={`badge ${STATUS[c.status]?.tone}`}>{STATUS[c.status]?.label}</span>
                        {c.counterSignedAt ? <span className="badge badge-ok ms-1">บริษัทลงนามแล้ว</span> : null}
                      </td>
                      <td className="text-end">
                        <Link href={`/contracts/${c.id}`} target="_blank" className="text-sm text-[var(--color-brand)] hover:underline">
                          ดู / พิมพ์
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )
      ) : null}
    </div>
  );
}

function TemplateEditor({ company, spec, template }) {
  const router = useRouter();
  const [title, setTitle] = useState(template?.title ?? spec.title);
  const [body, setBody] = useState(template?.body ?? spec.body);
  const [busy, setBusy] = useState(null);
  const [preview, setPreview] = useState(false);
  const dirty = title !== (template?.title ?? spec.title) || body !== (template?.body ?? spec.body);

  async function save() {
    setBusy('save');
    try {
      const res = await fetch('/api/contracts/templates', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ companyId: company.id, kind: spec.key, title, body }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? 'บันทึกไม่สำเร็จ');
      toast.success('บันทึกแบบสัญญาแล้ว — ใช้กับฉบับที่ออกหลังจากนี้');
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }
  async function reset() {
    if (!confirm('กลับไปใช้ข้อความตั้งต้นของระบบ? ข้อความที่แก้ไว้จะหายไป')) return;
    setBusy('reset');
    try {
      const res = await fetch(`/api/contracts/templates?companyId=${company.id}&kind=${spec.key}`, { method: 'DELETE' });
      if (!res.ok) throw new Error((await res.json()).error ?? 'ไม่สำเร็จ');
      setTitle(spec.title);
      setBody(spec.body);
      toast.success('กลับไปใช้ข้อความตั้งต้นแล้ว');
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-xl border border-[var(--color-line)] p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">
            {spec.label}{' '}
            {template?.custom ? <span className="badge badge-info">แก้ไขแล้ว {formatDateTh(template.updatedAt)}</span> : <span className="badge badge-neutral">ข้อความตั้งต้น</span>}
          </p>
          <p className="text-xs text-[var(--color-ink-muted)]">{spec.hint}</p>
        </div>
        <span className="flex gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreview((v) => !v)}>
            {preview ? 'แก้ข้อความ' : 'ดูตัวอย่าง'}
          </button>
          {template?.custom ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={reset} disabled={busy === 'reset'}>
              <RotateCcw size={13} /> ข้อความตั้งต้น
            </button>
          ) : null}
          <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={!dirty || busy === 'save'}>
            {busy === 'save' ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก
          </button>
        </span>
      </div>

      {preview ? (
        <div className="rounded-xl bg-[var(--color-page)] p-2">
          <ContractDoc contract={{ kind: spec.key, title, body, vars: SAMPLE_VARS }} companyName={SAMPLE_VARS.companyName} />
        </div>
      ) : (
        <>
          <div className="field mb-0">
            <label className="label">ชื่อเอกสาร</label>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="field mb-0">
            <label className="label">ข้อความ</label>
            <textarea className="input font-mono text-sm leading-relaxed" rows={18} value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          <div className="text-xs text-[var(--color-ink-muted)] space-y-1">
            <p>
              รูปแบบ: บรรทัดที่ขึ้นต้นด้วย <code>## </code> = หัวข้อ · <code>- </code> = ข้อย่อย · บรรทัดอื่น = ย่อหน้า · ช่องลายเซ็นท้ายเอกสารระบบใส่ให้เอง
            </p>
            <p className="flex flex-wrap gap-x-3 gap-y-1">
              ตัวแปร:
              {/* เฉพาะตัวแปรที่แบบสัญญานี้ใช้ — สัญญาเซลไม่ต้องเห็นตัวแปรของงานติดตั้ง */}
              {Object.entries(CONTRACT_VARS)
                .filter(([k]) => `${spec.body ?? ''}\n${spec.title ?? ''}\n${body}`.includes(`{{${k}}}`))
                .map(([k, v]) => (
                <span key={k} title={v}>
                  <code>{`{{${k}}}`}</code> {v}
                </span>
              ))}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
