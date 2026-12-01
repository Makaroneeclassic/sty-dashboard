'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Plus, LoaderCircle, Megaphone, X } from 'lucide-react';
import { PROJECT_STATUS, SERVICE_TYPE, suggestCode, validateProject } from '@/lib/project';
import { formatBaht, toISODate } from '@/lib/thai';

const EMPTY = {
  name: '',
  clientName: '',
  code: '',
  serviceType: 'content',
  budget: '',
  startDate: '',
  dueDate: '',
  status: 'active',
};

/**
 * ฟอร์มสร้างโครงการเอเจนซี่ — รหัสถูกเสนอให้อัตโนมัติแต่แก้ได้
 *
 * เลือกที่มาได้สองแบบ: งานที่ขายให้ลูกค้า (ตั้งต้นจากใบเสนอราคาที่ยืนยันแล้ว)
 * กับงานการตลาดของบริษัทเราเอง ซึ่งไม่มีลูกค้าและไม่มีใบเสนอราคา — แยกไว้เพื่อให้
 * รายงานรายได้ไม่เอางบที่ลงกับโปรดักต์ตัวเองไปนับเป็นยอดขาย
 */
export default function ProjectCreate() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState('quotation'); // quotation | internal
  const [quotations, setQuotations] = useState(null);
  const [quotationId, setQuotationId] = useState('');
  const [form, setForm] = useState({ ...EMPTY, startDate: toISODate(new Date()) });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const autoCode = suggestCode(form.clientName, form.name);
  const quotation = (quotations ?? []).find((q) => q.id === quotationId) ?? null;

  useEffect(() => {
    if (!open || mode !== 'quotation' || quotations) return;
    fetch('/api/sales/confirmed?module=project')
      .then((r) => r.json())
      .then((d) => setQuotations(d.quotations ?? []))
      .catch(() => setQuotations([]));
  }, [open, mode, quotations]);

  /** ยกชื่อลูกค้า ชื่องาน และงบจากใบเสนอราคามาให้ */
  function pickQuotation(id) {
    setQuotationId(id);
    const doc = (quotations ?? []).find((q) => q.id === id);
    if (!doc) return;
    setForm((f) => ({
      ...f,
      clientName: doc.customerName ?? f.clientName,
      name: f.name || (doc.items?.[0]?.name ?? `งานตามใบเสนอราคา ${doc.docNumber}`),
      budget: String(doc.grandTotal ?? ''),
    }));
  }

  async function submit(event) {
    event.preventDefault();
    const isInternal = mode === 'internal';

    if (!isInternal && !quotationId) {
      toast.error('กรุณาเลือกใบเสนอราคา หรือเปลี่ยนเป็นโครงการภายในบริษัท');
      return;
    }

    const payload = {
      ...form,
      isInternal,
      quotationId: isInternal ? null : quotationId,
    };

    // งานภายในไม่ต้องกรอกชื่อลูกค้า — เซิร์ฟเวอร์เติมชื่อบริษัทให้เอง
    const invalid = validateProject(
      isInternal && !payload.clientName.trim() ? { ...payload, clientName: 'ภายในบริษัท' } : payload
    );
    if (invalid) {
      toast.error(invalid);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(`สร้างโครงการ ${data.project.code} แล้ว`);
      setForm({ ...EMPTY, startDate: toISODate(new Date()) });
      setQuotationId('');
      setQuotations(null);
      setOpen(false);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
        <Plus size={15} /> สร้างโครงการ
      </button>
    );
  }

  // หน้าต่างกลางจอ ไม่ใช่การ์ดในแถบหัวเรื่อง — ฟอร์มยาวเกินกว่าจะยัดลงช่องปุ่มด้านขวา
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setOpen(false)}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl text-start"
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <h3 className="font-semibold flex items-center gap-2">
            <Megaphone size={16} /> โครงการใหม่
          </h3>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setOpen(false)} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
        {/* ---- ที่มาของโครงการ ---- */}
        <div className="rounded-lg border border-[var(--color-line)] p-3 space-y-3">
          <div className="flex flex-wrap gap-2">
            {[
              { key: 'quotation', label: 'จากใบเสนอราคา (งานของลูกค้า)' },
              { key: 'internal', label: 'โครงการภายในบริษัท' },
            ].map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={`btn btn-sm ${mode === opt.key ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => {
                  setMode(opt.key);
                  if (opt.key === 'internal') setQuotationId('');
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {mode === 'quotation' ? (
            <Field
              label="ใบเสนอราคาที่ลูกค้ายืนยันแล้ว"
              required
              hint={
                quotation
                  ? `${quotation.customerName} · ${formatBaht(quotation.grandTotal)}`
                  : 'เห็นเฉพาะใบของสายเอเจนซี่การตลาด (และใบที่ยังไม่ระบุธุรกิจ) ที่ยืนยันแล้ว'
              }
            >
              <select className="select" value={quotationId} onChange={(e) => pickQuotation(e.target.value)}>
                <option value="">{quotations === null ? 'กำลังโหลด…' : 'เลือกใบเสนอราคา'}</option>
                {(quotations ?? []).map((q) => (
                  <option key={q.id} value={q.id} disabled={q.used}>
                    {q.docNumber} · {q.customerName} · {formatBaht(q.grandTotal, { decimals: 0 })}
                    {q.businessLine ? '' : ' · ยังไม่ระบุธุรกิจ'}
                    {q.used ? ` (เปิดเป็น ${q.usedBy} แล้ว)` : ''}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <p className="hint">
              งานการตลาดของบริษัทเราเอง เช่น ทำคอนเทนต์โปรโมตโปรดักต์ในเครือ —
              ไม่มีลูกค้าและไม่มีใบเสนอราคา งบที่ใส่คือค่าใช้จ่ายของงาน ไม่ใช่รายได้
            </p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={mode === 'internal' ? 'ชื่อลูกค้า / เจ้าของงาน' : 'ชื่อลูกค้า'}
            required={mode !== 'internal'}
            hint={mode === 'internal' ? 'เว้นว่างได้ ระบบจะใส่ชื่อบริษัทให้' : undefined}
          >
            <input
              className="input"
              value={form.clientName}
              onChange={set('clientName')}
              required={mode !== 'internal'}
            />
          </Field>

          <Field label="ชื่อโครงการ" required>
            <input
              className="input"
              placeholder="เช่น แคมเปญเปิดตัวเมนูใหม่ Q4"
              value={form.name}
              onChange={set('name')}
              required
            />
          </Field>

          <Field label="รหัสโครงการ" hint={form.code ? undefined : `ปล่อยว่างจะใช้ ${autoCode}`}>
            <input
              className="input"
              placeholder={autoCode}
              value={form.code}
              onChange={set('code')}
            />
          </Field>

          <Field label="ประเภทงาน" hint={SERVICE_TYPE[form.serviceType]?.hint}>
            <select className="select" value={form.serviceType} onChange={set('serviceType')}>
              {Object.entries(SERVICE_TYPE).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </Field>

          <Field
            label="งบประมาณ (บาท)"
            hint={Number(form.budget) > 0 ? formatBaht(Number(form.budget)) : undefined}
          >
            <input
              type="number"
              min="0"
              step="0.01"
              className="input tnum text-end"
              value={form.budget}
              onChange={set('budget')}
            />
          </Field>

          <Field label="สถานะ">
            <select className="select" value={form.status} onChange={set('status')}>
              {Object.entries(PROJECT_STATUS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </Field>

          <Field label="วันเริ่มงาน">
            <input type="date" className="input" value={form.startDate} onChange={set('startDate')} />
          </Field>

          <Field label="กำหนดส่ง">
            <input type="date" className="input" value={form.dueDate} onChange={set('dueDate')} />
          </Field>
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
            ยกเลิก
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : null} สร้างโครงการ
          </button>
        </div>
        </div>
      </form>
    </div>
  );
}

function Field({ label, hint, required, children }) {
  return (
    <div className="field">
      <label className="label">
        {label} {required ? <span className="text-[var(--color-danger)]">*</span> : null}
      </label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}
