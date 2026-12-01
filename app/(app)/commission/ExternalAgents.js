'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Copy, FileSignature, Link2, LoaderCircle, Phone, Search, X } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import ContractDoc from '@/components/ContractDoc';
import SignaturePad from '@/components/SignaturePad';
import { formatDateTh } from '@/lib/thai';
import { agentRateLabel } from '@/lib/commission-tiers';

async function call(url, method, body) {
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'บันทึกไม่สำเร็จ');
  return data;
}

/** สถานะสัญญาของเซลหนึ่งคน */
function contractState(contract) {
  if (!contract) return { key: 'none', label: 'ยังไม่มีสัญญา', tone: 'badge-neutral' };
  if (contract.counterSignedAt) return { key: 'done', label: 'ลงนามครบสองฝ่าย', tone: 'badge-ok' };
  if (contract.status === 'signed') return { key: 'await', label: 'รอกรรมการลงนาม', tone: 'badge-warn' };
  return { key: 'pending', label: 'รอเซลเซ็น', tone: 'badge-info' };
}

/**
 * แถบเซลภายนอก — รายชื่อพร้อมข้อมูลติดต่อ/บัญชีรับเงิน · สถานะสัญญา · ลิงก์เชิญลงทะเบียน
 * เซลที่ลงทะเบียนเองผ่านลิงก์ยังไม่เปิดใช้งาน จนกว่ากรรมการลงนามฝั่งบริษัท
 */
export default function ExternalAgents({ agents, contracts, invites, companies, canManage }) {
  const [query, setQuery] = useState('');
  const [signing, setSigning] = useState(null); // contract
  const contractOf = useMemo(() => {
    const map = new Map();
    for (const c of contracts) if (!map.has(c.jobId)) map.set(c.jobId, c);
    return map;
  }, [contracts]);

  const q = query.trim().toLowerCase();
  const rows = agents
    .filter((a) => !q || `${a.name} ${a.phone ?? ''} ${a.email ?? ''} ${a.lineId ?? ''} ${a.taxId ?? ''}`.toLowerCase().includes(q))
    .sort((a, b) => {
      // รอกรรมการลงนามขึ้นก่อน — เป็นงานที่ต้องทำ
      const wa = contractState(contractOf.get(a.id)).key === 'await' ? 0 : 1;
      const wb = contractState(contractOf.get(b.id)).key === 'await' ? 0 : 1;
      return wa - wb || new Date(b.createdAt) - new Date(a.createdAt);
    });
  const awaiting = agents.filter((a) => contractState(contractOf.get(a.id)).key === 'await').length;

  return (
    <div className="space-y-5">
      {canManage ? <InvitePanel companies={companies} invites={invites} /> : null}

      {awaiting > 0 ? (
        <p className="rounded-lg bg-[var(--color-warn-soft)] px-3 py-2 text-sm text-[var(--color-warn)]">
          มีเซลลงทะเบียนรอกรรมการลงนามสัญญา {awaiting} คน — เซลจะเริ่มใช้งานได้เมื่อลงนามครบ
        </p>
      ) : null}

      <Card
        title={`รายชื่อเซลภายนอก (${agents.length})`}
        action={
          <div className="relative w-56">
            <Search size={14} className="absolute start-2.5 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
            <input className="input h-8 ps-8 text-sm" placeholder="ค้นหาชื่อ เบอร์ เลขภาษี…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        }
        bodyClass="card-body p-0"
      >
        {rows.length === 0 ? (
          <EmptyState icon="Users" title="ยังไม่มีเซลภายนอก" description="สร้างลิงก์เชิญด้านบนแล้วส่งให้ผู้สมัคร หรือเพิ่มเองที่แท็บเซลและเรทค่าคอม" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>ชื่อ</th>
                  <th>ติดต่อ</th>
                  <th>เลขผู้เสียภาษี</th>
                  <th>บัญชีรับเงิน</th>
                  <th>เรทค่าคอม</th>
                  <th>สัญญา</th>
                  <th>สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const c = contractOf.get(a.id);
                  const st = contractState(c);
                  return (
                    <tr key={a.id} className={a.isActive ? '' : 'opacity-80'}>
                      <td>
                        <span className="font-medium">{a.name}</span>
                        <span className="block text-xs text-[var(--color-ink-muted)]">
                          {a.registeredVia === 'invite' ? 'ลงทะเบียนผ่านลิงก์' : 'เพิ่มโดยบริษัท'} · {formatDateTh(a.createdAt)}
                        </span>
                      </td>
                      <td className="text-sm">
                        {a.phone ? (
                          <a href={`tel:${a.phone}`} className="inline-flex items-center gap-1 text-[var(--color-brand)]">
                            <Phone size={12} /> {a.phone}
                          </a>
                        ) : (
                          '-'
                        )}
                        {a.email ? <span className="block text-xs text-[var(--color-ink-muted)]">{a.email}</span> : null}
                        {a.lineId ? <span className="block text-xs text-[var(--color-ink-muted)]">LINE {a.lineId}</span> : null}
                      </td>
                      <td className="tnum text-sm">{a.taxId ?? '-'}</td>
                      <td className="text-sm">
                        {a.bankAccountNo ? (
                          <>
                            {a.bankName} <span className="tnum">{a.bankAccountNo}</span>
                            <span className="block text-xs text-[var(--color-ink-muted)]">{a.bankAccountName}</span>
                          </>
                        ) : (
                          <span className="text-[var(--color-ink-muted)]">-</span>
                        )}
                      </td>
                      <td className="text-xs whitespace-nowrap">{agentRateLabel(a)}</td>
                      <td className="whitespace-nowrap">
                        <span className={`badge ${st.tone}`}>{st.label}</span>
                        {c ? (
                          <span className="flex gap-2 mt-1">
                            <Link href={`/contracts/${c.id}`} target="_blank" className="text-xs text-[var(--color-brand)] hover:underline">
                              ดูสัญญา
                            </Link>
                            {canManage && st.key === 'await' ? (
                              <button type="button" className="text-xs text-[var(--color-brand)] font-medium hover:underline" onClick={() => setSigning(c)}>
                                กรรมการลงนาม
                              </button>
                            ) : null}
                          </span>
                        ) : null}
                      </td>
                      <td>
                        <span className={`badge ${a.isActive ? 'badge-ok' : 'badge-neutral'}`}>{a.isActive ? 'ใช้งาน' : 'ยังไม่เปิดใช้งาน'}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {signing ? (
        <CountersignDialog contract={signing} company={companies.find((c) => c.id === signing.companyId)} onClose={() => setSigning(null)} />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------

function InvitePanel({ companies, invites }) {
  const router = useRouter();
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? '');
  const [days, setDays] = useState('14');
  const [multi, setMulti] = useState(false);
  const [maxUses, setMaxUses] = useState('20');
  const [note, setNote] = useState('');
  const [autoSign, setAutoSign] = useState(true);
  const [link, setLink] = useState(null);
  const company = companies.find((c) => c.id === companyId);
  const hasSignature = Boolean(company?.signatureKey);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    try {
      const d = await call('/api/commission/invites', 'POST', {
        companyId,
        days: Number(days),
        maxUses: multi ? Number(maxUses) : 1,
        note,
        autoCountersign: autoSign && hasSignature,
      });
      setLink(d.url);
      setNote('');
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function copy(url) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('คัดลอกลิงก์แล้ว — ส่งทางไลน์/อีเมลให้ผู้สมัครได้เลย');
    } catch {
      toast('คัดลอกไม่ได้ — กดค้างที่ลิงก์เพื่อคัดลอกเอง');
    }
  }
  async function revoke(id) {
    if (!confirm('ยกเลิกลิงก์นี้? คนที่ได้ลิงก์ไปแล้วจะลงทะเบียนไม่ได้')) return;
    try {
      await call(`/api/commission/invites?id=${id}`, 'DELETE');
      toast.success('ยกเลิกลิงก์แล้ว');
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    }
  }

  return (
    <Card title="ลิงก์เชิญลงทะเบียนเซลฟรีแลนซ์">
      <p className="hint mb-3">
        ผู้สมัครเปิดลิงก์ กรอกข้อมูล (ติดต่อ เลขบัตรประชาชน บัญชีรับเงิน) อ่านสัญญาแล้วเซ็นบนมือถือ → กรรมการลงนามฝั่งบริษัทในรายชื่อด้านล่าง →
        เซลเปิดใช้งาน · แก้ข้อความสัญญาได้ที่เมนูจัดการ → สัญญา
      </p>
      <div className="flex flex-wrap items-end gap-2">
        {companies.length > 1 ? (
          <div className="field mb-0 w-56">
            <label className="label">ในนามบริษัท</label>
            <select className="select" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="field mb-0 w-28">
          <label className="label">อายุลิงก์ (วัน)</label>
          <input type="number" min="1" max="90" className="input tnum" value={days} onChange={(e) => setDays(e.target.value)} />
        </div>
        <label className="flex items-center gap-1.5 text-sm self-center">
          <input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> ใช้ได้หลายคน
        </label>
        {multi ? (
          <div className="field mb-0 w-28">
            <label className="label">ไม่เกิน (คน)</label>
            <input type="number" min="1" max="500" className="input tnum" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
          </div>
        ) : null}
        <div className="field mb-0 flex-1 min-w-44">
          <label className="label">หมายเหตุ (เช่น ส่งให้ใคร)</label>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={create} disabled={busy}>
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Link2 size={14} />} สร้างลิงก์เชิญ
        </button>
      </div>
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={autoSign && hasSignature} disabled={!hasSignature} onChange={(e) => setAutoSign(e.target.checked)} />
        <span>
          บริษัทลงนามอัตโนมัติด้วยลายเซ็นในระบบ ทันทีที่ผู้สมัครเซ็น (เซลเปิดใช้งานเลย)
          <span className="block text-xs text-[var(--color-ink-muted)]">
            {hasSignature
              ? `ใช้ลายเซ็นผู้มีอำนาจลงนาม${company?.authorizedSigner ? ` (${company.authorizedSigner})` : ''} จากหน้าข้อมูลบริษัท · ไม่ติ๊ก = กรรมการตรวจแล้วลงนามเองที่รายชื่อด้านล่าง`
              : 'บริษัทนี้ยังไม่ได้อัปโหลดลายเซ็นผู้มีอำนาจลงนาม — ตั้งได้ที่หน้าข้อมูลบริษัท (ตัวเดียวกับที่ใช้บนเอกสารขาย)'}
          </span>
        </span>
      </label>

      {link ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--color-brand-soft)] px-3 py-2 text-sm">
          <span className="break-all flex-1 min-w-0">{link}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => copy(link)}>
            <Copy size={13} /> คัดลอก
          </button>
          <span className="w-full text-xs text-[var(--color-ink-muted)]">ลิงก์แสดงครั้งเดียว — ถ้าทำหายให้สร้างใหม่</span>
        </div>
      ) : null}

      {invites.length ? (
        <div className="mt-4">
          <p className="label mb-1">ลิงก์ที่ยังใช้ได้</p>
          <ul className="space-y-1 text-sm">
            {invites.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2">
                <span>
                  สร้าง {formatDateTh(i.createdAt)} · หมดอายุ {formatDateTh(i.expiresAt)} · ใช้แล้ว {i.usedCount}/{i.maxUses}
                  {i.autoCountersign ? ' · ลงนามอัตโนมัติ' : ' · กรรมการลงนามเอง'}
                  {i.note ? ` · ${i.note}` : ''}
                </span>
                <button type="button" className="text-xs text-[var(--color-danger)] hover:underline" onClick={() => revoke(i.id)}>
                  ยกเลิก
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------------------

function CountersignDialog({ contract, company, onClose }) {
  const router = useRouter();
  const pad = useRef(null);
  const hasSystemSignature = Boolean(company?.signatureKey);
  // ตั้งต้นใช้ลายเซ็นในระบบถ้ามี — กดปุ่มเดียวจบ · วาดเองได้ถ้าต้องการให้กรรมการอีกคนลงนาม
  const [mode, setMode] = useState(hasSystemSignature ? 'system' : 'draw');
  const [name, setName] = useState(company?.authorizedSigner ?? '');
  const [title, setTitle] = useState(company?.signerPosition ?? 'กรรมการผู้มีอำนาจลงนาม');
  const [hasInk, setHasInk] = useState(false);
  const [busy, setBusy] = useState(false);

  async function sign() {
    if (mode === 'draw') {
      if (name.trim().length < 2) return toast.error('กรอกชื่อกรรมการผู้ลงนาม');
      if (!pad.current || pad.current.isEmpty()) return toast.error('เซ็นชื่อในกรอบ');
    }
    setBusy(true);
    try {
      const d = await call(
        `/api/contracts/${contract.id}`,
        'PATCH',
        mode === 'system'
          ? { action: 'countersign', useCompanySignature: true }
          : { action: 'countersign', name, title, signature: pad.current.toDataURL() }
      );
      toast.success(d.activated ? 'ลงนามแล้ว — เปิดใช้งานเซลคนนี้แล้ว' : 'ลงนามแล้ว');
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
      <div className="w-full max-w-4xl max-h-[92dvh] overflow-y-auto rounded-2xl bg-[var(--color-page)] shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <h3 className="font-semibold flex items-center gap-2">
            <FileSignature size={16} /> กรรมการลงนามสัญญา · {contract.signerName}
          </h3>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>
        <div className="p-4 sm:p-5 space-y-4">
          <ContractDoc contract={contract} />
          <div className="card">
            <div className="card-body space-y-3">
              <p className="font-semibold">ลงนามฝั่งบริษัท</p>
              <div className="flex flex-wrap gap-2 text-sm">
                {[
                  ['system', 'ใช้ลายเซ็นบริษัทในระบบ', !hasSystemSignature],
                  ['draw', 'เซ็นเองในกรอบ', false],
                ].map(([k, label, disabled]) => (
                  <label
                    key={k}
                    className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 ${disabled ? 'opacity-50' : 'cursor-pointer'} ${
                      mode === k ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)]' : 'border-[var(--color-line)]'
                    }`}
                  >
                    <input type="radio" disabled={disabled} checked={mode === k} onChange={() => setMode(k)} /> {label}
                  </label>
                ))}
              </div>
              {mode === 'system' ? (
                <p className="text-sm text-[var(--color-ink-soft)]">
                  ลงนามโดย <strong>{company?.authorizedSigner || 'ผู้มีอำนาจลงนาม'}</strong> ({company?.signerPosition || 'กรรมการผู้มีอำนาจลงนาม'}) ด้วยลายเซ็นที่อัปโหลดไว้ในหน้าข้อมูลบริษัท
                </p>
              ) : (
                <>
                  {!hasSystemSignature ? (
                    <p className="text-xs text-[var(--color-ink-muted)]">บริษัทยังไม่ได้อัปโหลดลายเซ็นผู้มีอำนาจลงนาม — อัปโหลดได้ที่หน้าข้อมูลบริษัท แล้วครั้งต่อไปกดลงนามได้ในคลิกเดียว</p>
                  ) : null}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="field mb-0">
                      <label className="label">ชื่อ-นามสกุลกรรมการ</label>
                      <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
                    </div>
                    <div className="field mb-0">
                      <label className="label">ตำแหน่ง</label>
                      <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
                    </div>
                  </div>
                  <SignaturePad ref={pad} onChange={(v) => setHasInk(Boolean(v))} />
                </>
              )}
              <button type="button" className="btn btn-primary w-full" onClick={sign} disabled={busy || (mode === 'draw' && !hasInk)}>
                {busy ? <LoaderCircle size={16} className="animate-spin" /> : null} ลงนามและเปิดใช้งานเซล
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
