'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { CheckCircle2, LoaderCircle, MapPin, Phone, Play, Plus, Search, Trash2, X } from 'lucide-react';
import { formatBaht, formatDateTh, formatDateTimeTh } from '@/lib/thai';
import { PROJECT_TYPES } from '@/lib/film-pricing';
import { JOB_STATUS, toThaiLocalInput, warrantyState } from '@/lib/film-jobs';
import { callApi } from './shared';

const EMPTY_FILM = { productId: '', productName: '', sqft: '', location: '' };

/** ค่าตั้งต้นของฟอร์มจากเอกสารที่เลือก (ใบแรกเป็นตัวแทนลูกค้า) */
function formFromDocs(docs, products) {
  const head = docs[0];
  const est = docs.map((d) => d.estimate).find(Boolean);
  const films = est
    ? [{ productId: est.productId ?? '', productName: est.productName, sqft: String(est.sqft), location: '' }]
    : docs
        .flatMap((d) => d.items)
        .filter((i) => /ฟิล์ม|film/i.test(`${i.name} ${i.description ?? ''}`))
        .map((i) => {
          const product = products.find((p) => `${i.name} ${i.description ?? ''}`.toLowerCase().includes(p.name.toLowerCase()));
          const sqft = /([\d,.]+)\s*ตร\.?\s*ฟ/.exec(`${i.name} ${i.description ?? ''}`)?.[1]?.replace(/,/g, '');
          return { productId: product?.id ?? '', productName: product?.name ?? '', sqft: sqft ?? (i.unitLabel?.includes('ตร') ? String(i.quantity) : ''), location: '' };
        });
  return {
    customerName: head.customerName ?? '',
    customerPhone: head.customerPhone ?? '',
    contactPerson: head.contactPerson ?? '',
    customerEmail: head.customerEmail ?? '',
    customerAddress: head.customerAddress ?? '',
    siteName: '',
    installAddress: head.customerAddress ?? '',
    mapUrl: '',
    projectType: est?.projectType ?? 'condo',
    films: films.length ? films : [{ ...EMPTY_FILM }],
    removalOldFilm: Number(est?.removalSqft ?? 0) > 0,
    needsScaffold: Number(est?.scaffoldSqft ?? 0) > 0,
    scheduledAt: '',
    scheduledEndAt: '',
    installerName: '',
    installerPhone: '',
    teamSize: '',
    warrantyYears: '5',
    note: head.notes ?? '',
  };
}

function formFromJob(job) {
  return {
    customerName: job.customerName ?? '',
    customerPhone: job.customerPhone ?? '',
    contactPerson: job.contactPerson ?? '',
    customerEmail: job.customerEmail ?? '',
    customerAddress: job.customerAddress ?? '',
    siteName: job.siteName ?? '',
    installAddress: job.installAddress ?? '',
    mapUrl: job.mapUrl ?? '',
    projectType: job.projectType ?? 'condo',
    films: (job.films ?? []).map((f) => ({ productId: f.productId ?? '', productName: f.productName ?? '', sqft: String(f.sqft ?? ''), location: f.location ?? '' })),
    removalOldFilm: Boolean(job.removalOldFilm),
    needsScaffold: Boolean(job.needsScaffold),
    scheduledAt: toThaiLocalInput(job.scheduledAt),
    scheduledEndAt: toThaiLocalInput(job.scheduledEndAt),
    installerName: job.installerName ?? '',
    installerPhone: job.installerPhone ?? '',
    teamSize: job.teamSize == null ? '' : String(job.teamSize),
    warrantyYears: String(job.warrantyYears ?? 5),
    note: job.note ?? '',
  };
}

/**
 * ใบงานติดตั้ง — ใบใหม่: เลือกใบเสนอราคาก่อน แล้วกรอกรายละเอียด · ใบเดิม: ดู/แก้/เปลี่ยนสถานะ
 */
export default function FilmJobDialog({ job, products, canJobs, onClose }) {
  const router = useRouter();
  const isNew = !job;
  const [step, setStep] = useState(isNew ? 'pick' : 'view');
  const [docs, setDocs] = useState(job?.documents ?? []);
  const [form, setForm] = useState(() => (job ? formFromJob(job) : null));
  const [busy, setBusy] = useState(null);

  function picked(list) {
    setDocs(list);
    setForm((f) => (isNew ? formFromDocs(list, products) : f));
    setStep('edit');
  }

  async function save() {
    setBusy('save');
    try {
      const payload = { ...form, documentIds: docs.map((d) => d.id) };
      if (isNew) await callApi('/api/film/jobs', 'POST', payload);
      else await callApi(`/api/film/jobs/${job.id}`, 'PATCH', { action: 'update', ...payload });
      toast.success(isNew ? 'เปิดใบงานติดตั้งแล้ว' : 'บันทึกใบงานแล้ว');
      router.refresh();
      if (isNew) onClose();
      else setStep('view');
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  async function act(action, extra = {}) {
    setBusy(action);
    try {
      await callApi(`/api/film/jobs/${job.id}`, 'PATCH', { action, ...extra });
      toast.success(
        { start: 'เริ่มติดตั้งแล้ว', complete: 'ปิดงานติดตั้งแล้ว — งานเข้าแท็บ Warranty', cancel: 'ยกเลิกงานแล้ว', reopen: 'เปิดงานกลับแล้ว' }[action]
      );
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div className="w-full max-w-3xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div className="min-w-0">
            <h3 className="font-semibold truncate">
              {isNew ? 'เปิดใบงานติดตั้ง' : `ใบงานติดตั้ง ${job.jobNumber}`}
              {!isNew ? <span className={`badge ms-2 ${JOB_STATUS[job.status]?.tone}`}>{JOB_STATUS[job.status]?.label}</span> : null}
            </h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {step === 'pick' ? 'เลือกใบเสนอราคาที่ลูกค้ายืนยันแล้ว หรือใบแจ้งหนี้ — ระบบยกลูกค้าและรายการฟิล์มมาให้' : null}
              {step === 'edit' ? `อ้างอิง ${docs.map((d) => d.docNumber).join(', ')}` : null}
            </p>
          </div>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        {step === 'pick' ? <PickDocuments jobId={job?.id} initial={docs} onPicked={picked} /> : null}
        {step === 'edit' && form ? (
          <JobForm
            form={form}
            setForm={setForm}
            products={products}
            docs={docs}
            onChangeDocs={() => setStep('pick')}
            onCancel={() => (isNew ? setStep('pick') : setStep('view'))}
            onSave={save}
            busy={busy === 'save'}
            isNew={isNew}
          />
        ) : null}
        {step === 'view' && job ? <JobView job={job} canJobs={canJobs} busy={busy} onEdit={() => setStep('edit')} onAct={act} /> : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function PickDocuments({ jobId, initial, onPicked }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState(initial ?? []);

  useEffect(() => {
    fetch(`/api/film/quotations${jobId ? `?jobId=${jobId}` : ''}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error ?? 'โหลดรายการเอกสารไม่สำเร็จ');
        return d;
      })
      .then((d) => setList(d.quotations ?? []))
      .catch((e) => {
        setList([]);
        setError(e.message);
      });
  }, [jobId]);

  const toggle = (doc) => setPicked((p) => (p.some((d) => d.id === doc.id) ? p.filter((d) => d.id !== doc.id) : [...p, doc]));
  const q = query.trim().toLowerCase();
  const filtered = (list ?? []).filter((d) => `${d.docNumber} ${d.customerName}`.toLowerCase().includes(q));

  return (
    <div className="p-5 space-y-3">
      <div className="relative">
        <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
        <input className="input ps-9" placeholder="ค้นหาเลขที่เอกสารหรือชื่อลูกค้า…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {list === null ? (
        <div className="space-y-2">
          <div className="skeleton h-14" />
          <div className="skeleton h-14" />
        </div>
      ) : filtered.length === 0 ? (
        <p className="py-6 text-center text-sm text-[var(--color-ink-muted)]">
          {error ? <span className="text-[var(--color-danger)]">{error}</span> : 'ไม่พบใบเสนอราคาที่ยืนยันแล้ว หรือใบแจ้งหนี้สายฟิล์ม — ยืนยันใบเสนอราคาที่หน้าเอกสารขายก่อน'}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {filtered.map((d) => {
            const on = picked.some((p) => p.id === d.id);
            return (
              <li key={d.id}>
                <button
                  type="button"
                  disabled={d.used && !on}
                  onClick={() => toggle(d)}
                  aria-pressed={on}
                  className={`w-full text-start rounded-xl border p-3 transition-colors ${
                    on
                      ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)]'
                      : d.used
                        ? 'border-[var(--color-line)] opacity-50 cursor-not-allowed'
                        : 'border-[var(--color-line)] hover:border-[var(--color-brand)]'
                  }`}
                >
                  <span className="flex items-center justify-between gap-3">
                    <span className="font-medium tnum flex items-center gap-1.5">
                      {d.docNumber}
                      <span className={`badge ${d.docType === 'invoice' ? 'badge-warn' : 'badge-neutral'}`}>{d.docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสนอราคา'}</span>
                      {d.estimate ? <span className="badge badge-violet">มีใบประเมิน</span> : null}
                    </span>
                    <span className="tnum font-semibold">{formatBaht(d.grandTotal, { decimals: 0 })}</span>
                  </span>
                  <span className="block text-sm text-[var(--color-ink-soft)] mt-0.5">
                    {d.customerName} · {formatDateTh(d.issueDate)}
                    {d.used ? <span className="text-[var(--color-warn)]"> · เปิดงานแล้ว ({d.usedBy})</span> : null}
                  </span>
                  <span className="block text-xs text-[var(--color-ink-muted)] truncate">{d.items.map((i) => i.name).join(' · ')}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" className="btn btn-primary" disabled={picked.length === 0} onClick={() => onPicked(picked)}>
          ต่อไป ({picked.length} ใบ)
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function JobForm({ form, setForm, products, docs, onChangeDocs, onCancel, onSave, busy, isNew }) {
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const setFilm = (i, k, v) => setForm((f) => ({ ...f, films: f.films.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));
  const total = form.films.reduce((s, f) => s + (Number(f.sqft) || 0), 0);
  // มูลค่าก่อน VAT มีเฉพาะเอกสารที่เพิ่งเลือกจากรายการ — ใบเดิมของงานแสดงยอดที่หน้าดูใบงาน
  const amount = docs.reduce((s, d) => s + Number(d.amount ?? 0), 0);

  return (
    <div className="p-5 space-y-5">
      <Section title="ลูกค้า">
        <Grid>
          <Field label="ชื่อลูกค้า *" wide>
            <input className="input" value={form.customerName} onChange={set('customerName')} />
          </Field>
          <Field label="เบอร์โทร">
            <input className="input" inputMode="tel" value={form.customerPhone} onChange={set('customerPhone')} />
          </Field>
          <Field label="ผู้ติดต่อหน้างาน">
            <input className="input" value={form.contactPerson} onChange={set('contactPerson')} />
          </Field>
          <Field label="อีเมล">
            <input className="input" type="email" value={form.customerEmail} onChange={set('customerEmail')} />
          </Field>
          <Field label="ที่อยู่ลูกค้า (ตามเอกสาร)" wide>
            <textarea className="input" rows={2} value={form.customerAddress} onChange={set('customerAddress')} />
          </Field>
        </Grid>
      </Section>

      <Section title="สถานที่ติดตั้ง">
        <Grid>
          <Field label="ชื่อโครงการ / อาคาร / ห้อง">
            <input className="input" placeholder="เช่น The Line สุขุมวิท ห้อง 2805 ชั้น 28" value={form.siteName} onChange={set('siteName')} />
          </Field>
          <Field label="ประเภทงาน">
            <select className="select" value={form.projectType} onChange={set('projectType')}>
              {Object.entries(PROJECT_TYPES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="ที่อยู่ติดตั้ง" wide>
            <textarea className="input" rows={2} value={form.installAddress} onChange={set('installAddress')} />
          </Field>
          <Field label="ลิงก์แผนที่ (Google Maps)" wide>
            <input className="input" placeholder="https://maps.app.goo.gl/…" value={form.mapUrl} onChange={set('mapUrl')} />
          </Field>
        </Grid>
      </Section>

      <Section title={`ฟิล์มที่ติดตั้ง · รวม ${total.toLocaleString('th-TH')} ตร.ฟ.`}>
        <div className="space-y-2">
          {form.films.map((f, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                className="select flex-1 min-w-44"
                value={f.productId}
                onChange={(e) => {
                  const p = products.find((x) => x.id === e.target.value);
                  setFilm(i, 'productId', e.target.value);
                  setFilm(i, 'productName', p?.name ?? '');
                }}
              >
                <option value="">— เลือกรุ่นฟิล์ม —</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input type="number" min="0" className="input tnum text-end w-28" placeholder="ตร.ฟ." value={f.sqft} onChange={(e) => setFilm(i, 'sqft', e.target.value)} />
              <input className="input flex-1 min-w-36" placeholder="ตำแหน่ง เช่น ห้องนอน / ระเบียง" value={f.location} onChange={(e) => setFilm(i, 'location', e.target.value)} />
              <button
                type="button"
                className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)] disabled:opacity-30"
                disabled={form.films.length === 1}
                onClick={() => setForm((x) => ({ ...x, films: x.films.filter((_, j) => j !== i) }))}
                aria-label="ลบรายการ"
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setForm((x) => ({ ...x, films: [...x.films, { ...EMPTY_FILM }] }))}>
            <Plus size={13} /> เพิ่มรายการฟิล์ม
          </button>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.removalOldFilm} onChange={set('removalOldFilm')} /> ลอกฟิล์มเก่า
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.needsScaffold} onChange={set('needsScaffold')} /> ที่สูง / ใช้นั่งร้าน
            </label>
          </div>
        </div>
      </Section>

      <Section title="นัดหมายและช่าง">
        <Grid>
          <Field label="วันเวลานัดติดตั้ง *">
            <input type="datetime-local" className="input" value={form.scheduledAt} onChange={set('scheduledAt')} />
          </Field>
          <Field label="คาดว่าเสร็จ (งานหลายวัน)">
            <input type="datetime-local" className="input" value={form.scheduledEndAt} onChange={set('scheduledEndAt')} />
          </Field>
          <Field label="ช่างผู้ติดตั้ง / หัวหน้าทีม">
            <input className="input" value={form.installerName} onChange={set('installerName')} />
          </Field>
          <Field label="เบอร์โทรช่าง">
            <input className="input" inputMode="tel" value={form.installerPhone} onChange={set('installerPhone')} />
          </Field>
          <Field label="จำนวนช่าง (คน)">
            <input type="number" min="1" className="input tnum" value={form.teamSize} onChange={set('teamSize')} />
          </Field>
          <Field label="รับประกัน (ปี)">
            <input type="number" min="0" max="30" className="input tnum" value={form.warrantyYears} onChange={set('warrantyYears')} />
          </Field>
          <Field label="หมายเหตุถึงช่าง (ที่จอดรถ เวลาเข้าอาคาร ฯลฯ)" wide>
            <textarea className="input" rows={2} value={form.note} onChange={set('note')} />
          </Field>
        </Grid>
      </Section>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-line)] pt-4">
        <button type="button" className="text-sm text-[var(--color-brand)] hover:underline" onClick={onChangeDocs}>
          เอกสารอ้างอิง: {docs.map((d) => d.docNumber).join(', ')} {amount > 0 ? `· ${formatBaht(amount, { decimals: 0 })} (ก่อน VAT)` : ''} — เปลี่ยน
        </button>
        <span className="flex gap-2">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            {isNew ? 'ย้อนกลับ' : 'ยกเลิกการแก้ไข'}
          </button>
          <button type="button" className="btn btn-primary" onClick={onSave} disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : null} {isNew ? 'เปิดใบงาน' : 'บันทึก'}
          </button>
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function JobView({ job, canJobs, busy, onEdit, onAct }) {
  const [completing, setCompleting] = useState(false);
  const [completedAt, setCompletedAt] = useState(() => toThaiLocalInput(new Date()));
  const [completionNote, setCompletionNote] = useState('');
  const w = warrantyState(job);
  const open = ['scheduled', 'in_progress'].includes(job.status);

  return (
    <div className="p-5 space-y-5 text-sm">
      <div className="grid gap-4 sm:grid-cols-2">
        <Info title="ลูกค้า">
          <p className="font-medium">{job.customerName}</p>
          {job.customerPhone ? (
            <a href={`tel:${job.customerPhone}`} className="inline-flex items-center gap-1 text-[var(--color-brand)]">
              <Phone size={13} /> {job.customerPhone}
            </a>
          ) : null}
          {job.contactPerson ? <p>ผู้ติดต่อ: {job.contactPerson}</p> : null}
          {job.customerEmail ? <p>{job.customerEmail}</p> : null}
        </Info>
        <Info title="สถานที่ติดตั้ง">
          <p className="font-medium">{job.siteName || PROJECT_TYPES[job.projectType]}</p>
          {job.installAddress ? <p className="whitespace-pre-line">{job.installAddress}</p> : null}
          {job.mapUrl ? (
            <a href={job.mapUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--color-brand)]">
              <MapPin size={13} /> เปิดแผนที่
            </a>
          ) : null}
        </Info>
        <Info title="นัดหมาย">
          <p>
            {formatDateTimeTh(job.scheduledAt)}
            {job.scheduledEndAt ? ` – ${formatDateTimeTh(job.scheduledEndAt)}` : ''}
          </p>
          {job.completedAt ? <p className="text-[var(--color-ok)]">ติดตั้งเสร็จ {formatDateTimeTh(job.completedAt)}</p> : null}
          {job.cancelReason ? <p className="text-[var(--color-danger)]">ยกเลิก: {job.cancelReason}</p> : null}
        </Info>
        <Info title="ช่างผู้ติดตั้ง">
          <p className="font-medium">{job.installerName || '— ยังไม่ระบุ —'}</p>
          {job.installerPhone ? (
            <a href={`tel:${job.installerPhone}`} className="inline-flex items-center gap-1 text-[var(--color-brand)]">
              <Phone size={13} /> {job.installerPhone}
            </a>
          ) : null}
          {job.teamSize ? <p>ทีม {job.teamSize} คน</p> : null}
        </Info>
      </div>

      <Info title={`ฟิล์มที่ติดตั้ง · รวม ${Number(job.totalSqft).toLocaleString('th-TH')} ตร.ฟ.`}>
        <ul className="space-y-0.5">
          {(job.films ?? []).map((f, i) => (
            <li key={i}>
              {f.productName} · <span className="tnum">{Number(f.sqft).toLocaleString('th-TH')}</span> ตร.ฟ.{f.location ? ` · ${f.location}` : ''}
            </li>
          ))}
        </ul>
        <p className="text-[var(--color-ink-muted)]">
          {[job.removalOldFilm ? 'ลอกฟิล์มเก่า' : null, job.needsScaffold ? 'ที่สูง/นั่งร้าน' : null].filter(Boolean).join(' · ')}
        </p>
      </Info>

      <div className="grid gap-4 sm:grid-cols-2">
        <Info title="เอกสารขาย">
          {job.documents.length ? (
            job.documents.map((d) => (
              <Link key={d.id} href={`/sales/${d.id}`} className="block text-[var(--color-brand)] hover:underline">
                {d.docNumber} · {formatBaht(d.grandTotal, { decimals: 0 })}
              </Link>
            ))
          ) : (
            <p className="text-[var(--color-warn)]">ยังไม่ผูกเอกสาร — กดแก้ไขแล้วเลือกเอกสาร</p>
          )}
          <p className="text-[var(--color-ink-muted)]">มูลค่างาน (ก่อน VAT) {formatBaht(job.amount, { decimals: 0 })}</p>
        </Info>
        <Info title="รับประกัน">
          <p>{job.warrantyYears} ปี</p>
          {job.warrantyUntil ? (
            <p>
              ถึง {formatDateTh(job.warrantyUntil)} <span className={`badge ${w.tone}`}>{w.label}</span>
            </p>
          ) : (
            <p className="text-[var(--color-ink-muted)]">เริ่มนับเมื่อปิดงานติดตั้ง</p>
          )}
          {job.claims?.length ? <p>เคลมแล้ว {job.claims.length} ครั้ง</p> : null}
        </Info>
      </div>

      {job.note ? <Info title="หมายเหตุถึงช่าง"><p className="whitespace-pre-line">{job.note}</p></Info> : null}
      {job.completionNote ? <Info title="บันทึกตอนปิดงาน"><p className="whitespace-pre-line">{job.completionNote}</p></Info> : null}

      {canJobs ? (
        completing ? (
          <div className="rounded-xl border border-[var(--color-ok)] p-3 space-y-2">
            <p className="font-medium">ปิดงานติดตั้ง — ประกันเริ่มนับจากวันนี้ {job.warrantyYears} ปี</p>
            <div className="flex flex-wrap gap-2">
              <input type="datetime-local" className="input w-56" value={completedAt} onChange={(e) => setCompletedAt(e.target.value)} />
              <input className="input flex-1 min-w-48" placeholder="บันทึกหน้างาน (ไม่บังคับ)" value={completionNote} onChange={(e) => setCompletionNote(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCompleting(false)}>
                ยกเลิก
              </button>
              <button type="button" className="btn btn-primary btn-sm" disabled={busy === 'complete'} onClick={() => onAct('complete', { completedAt, completionNote })}>
                {busy === 'complete' ? <LoaderCircle size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} ยืนยันติดตั้งเสร็จ
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--color-line)] pt-4">
            {job.status !== 'cancelled' ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onEdit}>
                แก้ไขใบงาน
              </button>
            ) : null}
            {job.status === 'scheduled' ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy === 'start'}
                onClick={() => {
                  // สัญญาช่างคือเงื่อนไขก่อนเริ่มงาน — เตือน ไม่บล็อก (งานด่วนหน้างานยังเริ่มได้)
                  const signed = (job.contracts ?? []).some((c) => c.kind === 'film_installer' && c.status === 'signed');
                  if (!signed && !confirm('ช่างยังไม่ได้เซ็นสัญญารับงาน — เริ่มติดตั้งเลยหรือไม่?')) return;
                  onAct('start');
                }}
              >
                <Play size={14} /> เริ่มติดตั้ง
              </button>
            ) : null}
            {open ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setCompleting(true)}>
                <CheckCircle2 size={14} /> ติดตั้งเสร็จ
              </button>
            ) : null}
            {open ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm text-[var(--color-danger)]"
                onClick={() => {
                  const reason = window.prompt('เหตุผลที่ยกเลิกงานนี้');
                  if (reason?.trim()) onAct('cancel', { reason });
                }}
              >
                ยกเลิกงาน
              </button>
            ) : null}
            {['cancelled', 'completed'].includes(job.status) ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  if (confirm('เปิดงานนี้กลับเป็นนัดติดตั้ง?')) onAct('reopen');
                }}
              >
                เปิดงานกลับ
              </button>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}

function Section({ title, children }) {
  return (
    <section>
      <h4 className="text-sm font-semibold mb-2">{title}</h4>
      {children}
    </section>
  );
}
function Grid({ children }) {
  return <div className="grid gap-3 sm:grid-cols-2">{children}</div>;
}
function Field({ label, wide, children }) {
  return (
    <div className={`field mb-0 ${wide ? 'sm:col-span-2' : ''}`}>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}
function Info({ title, children }) {
  return (
    <div className="rounded-xl border border-[var(--color-line)] p-3 space-y-0.5">
      <p className="text-xs font-medium text-[var(--color-ink-muted)] mb-1">{title}</p>
      {children}
    </div>
  );
}
