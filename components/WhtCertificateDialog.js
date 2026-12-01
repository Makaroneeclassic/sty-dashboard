'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, Plus, Trash2, X } from 'lucide-react';
import { WHT_CATEGORIES, WHT_CONDITIONS, WHT_FORMS } from '@/lib/wht-certificate';
import { bahtText } from '@/lib/tax';

const money = (n) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * ออกหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) — ระบบเติมข้อมูลจากที่มาให้ แก้ได้ก่อนออก
 * ออกแล้วเปิด PDF บนฟอร์มทางการของกรมสรรพากรในแท็บใหม่
 *
 * @param source commission | expense | advance_item | sales_document | manual
 */
export default function WhtCertificateDialog({ source, id, ids, agentId, companyId, title, onClose, onIssued }) {
  const router = useRouter();
  const [form, setForm] = useState(null);
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams({ source });
    if (id) p.set('id', id);
    if (ids?.length) p.set('ids', ids.join(','));
    if (agentId) p.set('agentId', agentId);
    if (companyId) p.set('companyId', companyId);
    fetch(`/api/wht-certificates/prefill?${p}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error ?? 'โหลดข้อมูลไม่สำเร็จ');
        const { direction, memo, sourceType, sourceIds, companyId: cid, ...rest } = d.prefill;
        setMeta({ direction, memo, companyId: cid });
        setForm({
          ...rest,
          formSeq: '',
          payCondition: 'withhold',
          payConditionNote: '',
          lines: rest.lines.map((l) => ({ ...l, amount: String(l.amount ?? ''), tax: String(l.tax ?? '') })),
        });
      })
      .catch((e) => setError(e.message));
  }, [source, id, agentId, companyId, ids?.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const totals = useMemo(() => {
    if (!form) return { amount: 0, tax: 0 };
    return {
      amount: form.lines.reduce((s, l) => s + (Number(l.amount) || 0), 0),
      tax: form.lines.reduce((s, l) => s + (Number(l.tax) || 0), 0),
    };
  }, [form]);

  const setParty = (who, k) => (e) => setForm((f) => ({ ...f, [who]: { ...f[who], [k]: e.target.value } }));
  const setLine = (i, k, v) => setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)) }));
  const used = new Set(form?.lines.map((l) => l.category));

  async function issue() {
    setBusy(true);
    try {
      const res = await fetch('/api/wht-certificates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ source, id, ids, agentId, companyId, ...form }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? 'ออกไม่สำเร็จ');
      const c = d.certificate;
      toast.success(c.bookNo ? `ออก 50 ทวิ เล่ม ${c.bookNo} เลขที่ ${c.runNo} แล้ว` : 'สร้างร่าง 50 ทวิ แล้ว');
      window.open(`/api/wht-certificates/${c.id}/pdf`, '_blank', 'noopener');
      router.refresh();
      onIssued?.(c);
      onClose();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div className="w-full max-w-3xl max-h-[92dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div className="min-w-0">
            <h3 className="font-semibold">{title ?? 'ออกหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ)'}</h3>
            {meta ? (
              <p className="text-xs text-[var(--color-ink-muted)] truncate">
                {meta.direction === 'customer_draft' ? 'ร่างให้ลูกค้าลงนาม/ประทับตรา (ไม่มีเลขที่ของเรา)' : 'บริษัทเป็นผู้หัก · ระบบออกเล่มที่/เลขที่ให้ และประทับลายเซ็นผู้มีอำนาจลงนาม'}
                {meta.memo ? ` · ${meta.memo}` : ''}
              </p>
            ) : null}
          </div>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        {error ? (
          <p className="p-6 text-sm text-[var(--color-danger)]">{error}</p>
        ) : !form ? (
          <p className="flex items-center justify-center gap-2 py-12 text-sm text-[var(--color-ink-muted)]">
            <LoaderCircle size={16} className="animate-spin" /> กำลังเตรียมข้อมูล…
          </p>
        ) : (
          <div className="p-5 space-y-5 text-sm">
            {[
              ['payer', 'ผู้มีหน้าที่หักภาษี ณ ที่จ่าย (ผู้จ่ายเงิน)'],
              ['payee', 'ผู้ถูกหักภาษี ณ ที่จ่าย (ผู้รับเงิน)'],
            ].map(([who, label]) => (
              <section key={who} className="space-y-2">
                <p className="font-semibold">{label}</p>
                <div className="grid gap-2 sm:grid-cols-[1fr_12rem]">
                  <input className="input" placeholder="ชื่อ (บุคคล/นิติบุคคล)" value={form[who].name} onChange={setParty(who, 'name')} />
                  <input
                    className="input tnum"
                    inputMode="numeric"
                    maxLength={17}
                    placeholder="เลขประจำตัวผู้เสียภาษี 13 หลัก"
                    value={form[who].taxId}
                    onChange={setParty(who, 'taxId')}
                  />
                  <input className="input sm:col-span-2" placeholder="ที่อยู่" value={form[who].address} onChange={setParty(who, 'address')} />
                </div>
              </section>
            ))}

            <section className="flex flex-wrap items-end gap-2">
              <div className="field mb-0 w-56">
                <label className="label">ยื่นในแบบ</label>
                <select className="select" value={form.formType} onChange={(e) => setForm((f) => ({ ...f, formType: e.target.value }))}>
                  {Object.entries(WHT_FORMS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field mb-0 w-32">
                <label className="label">ลำดับที่ในแบบ</label>
                <input type="number" min="1" className="input tnum" value={form.formSeq} onChange={(e) => setForm((f) => ({ ...f, formSeq: e.target.value }))} />
              </div>
              <div className="field mb-0 w-44">
                <label className="label">วันที่ออกหนังสือรับรอง</label>
                <input type="date" className="input" value={form.issueDate} onChange={(e) => setForm((f) => ({ ...f, issueDate: e.target.value }))} />
              </div>
            </section>

            <section className="space-y-2">
              <p className="font-semibold">ประเภทเงินได้ที่จ่าย</p>
              {form.lines.map((l, i) => (
                <div key={i} className="rounded-lg border border-[var(--color-line)] p-2.5 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <select className="select flex-1 min-w-64" value={l.category} onChange={(e) => setLine(i, 'category', e.target.value)}>
                      {Object.entries(WHT_CATEGORIES).map(([k, v]) => (
                        <option key={k} value={k} disabled={k !== l.category && used.has(k)}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)] disabled:opacity-30"
                      disabled={form.lines.length === 1}
                      onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))}
                      aria-label="ลบรายการ"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {l.category === '6' ? (
                      <input className="input flex-1 min-w-40" placeholder="ระบุประเภทเงินได้" value={l.note} onChange={(e) => setLine(i, 'note', e.target.value)} />
                    ) : null}
                    <label className="flex items-center gap-1.5">
                      วันที่จ่าย
                      <input className="input w-28" placeholder="3/11/2569" value={l.payDate} onChange={(e) => setLine(i, 'payDate', e.target.value)} />
                    </label>
                    <label className="flex items-center gap-1.5">
                      จำนวนเงิน
                      <input type="number" min="0" step="0.01" className="input tnum text-end w-32" value={l.amount} onChange={(e) => setLine(i, 'amount', e.target.value)} />
                    </label>
                    <label className="flex items-center gap-1.5">
                      ภาษีที่หัก
                      <input type="number" min="0" step="0.01" className="input tnum text-end w-28" value={l.tax} onChange={(e) => setLine(i, 'tax', e.target.value)} />
                    </label>
                  </div>
                </div>
              ))}
              {form.lines.length < Object.keys(WHT_CATEGORIES).length ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      lines: [
                        ...f.lines,
                        { category: Object.keys(WHT_CATEGORIES).find((k) => !used.has(k)), note: '', payDate: f.lines[0]?.payDate ?? '', amount: '', tax: '' },
                      ],
                    }))
                  }
                >
                  <Plus size={13} /> เพิ่มประเภทเงินได้
                </button>
              ) : null}
              <p className="text-right">
                รวมจ่าย <strong className="tnum">{money(totals.amount)}</strong> · ภาษีที่หัก <strong className="tnum">{money(totals.tax)}</strong>
                <span className="block text-xs text-[var(--color-ink-muted)]">({bahtText(totals.tax)})</span>
              </p>
            </section>

            <section className="flex flex-wrap items-center gap-3">
              <span className="font-semibold">ผู้จ่ายเงิน</span>
              {Object.entries(WHT_CONDITIONS).map(([k, v]) => (
                <label key={k} className="flex items-center gap-1.5">
                  <input type="radio" checked={form.payCondition === k} onChange={() => setForm((f) => ({ ...f, payCondition: k }))} /> {v.label}
                </label>
              ))}
              {form.payCondition === 'other' ? (
                <input className="input w-48" placeholder="ระบุ" value={form.payConditionNote} onChange={(e) => setForm((f) => ({ ...f, payConditionNote: e.target.value }))} />
              ) : null}
            </section>

            <div className="flex justify-end gap-2 border-t border-[var(--color-line)] pt-4">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                ยกเลิก
              </button>
              <button type="button" className="btn btn-primary" onClick={issue} disabled={busy}>
                {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
                {meta?.direction === 'customer_draft' ? 'สร้างร่าง 50 ทวิ' : 'ออก 50 ทวิ'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
