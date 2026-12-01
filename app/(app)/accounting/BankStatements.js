'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ChevronLeft, ChevronRight, Download, Eye, FileText, LoaderCircle, Trash2, Upload, X } from 'lucide-react';
import { describeFile, uploadToTarget } from '@/lib/upload-client';
import { MAX_STATEMENT_FILES, STATEMENT_ACCEPT, isPreviewable } from '@/lib/bank-statement';
import SlipViewer from '@/components/SlipViewer';

const MONTHS_TH = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

const fileSize = (n) => (n ? (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : '');
const accountLabel = (s) => [s.bankName, s.accountNo].filter(Boolean).join(' · ');

/**
 * สเตทเม้นธนาคารประจำเดือน — ตาราง 12 เดือนของปีที่เลือก
 *
 * แต่ละเดือนอัปโหลดได้หลายไฟล์ (หลายบัญชี) และกดดูพรีวิวได้ในกล่องซ้อนบนหน้าเดิม
 * แยกปีออกจากช่วงของแถบด้านบน: ผู้ตรวจมักเปิดดูว่า "ปีนี้ขาดเดือนไหน" มากกว่าดูทีละเดือน
 *
 * @param {Array<{id:string, name:string}>} companies บริษัทที่อัปโหลดให้ได้ — มีมากกว่าหนึ่งจึงขึ้นตัวเลือก
 * @param {string|null} viewCompanyId บริษัทที่เลือกบนแถบบนสุด (null = ทุกบริษัทที่เห็นได้)
 */
export default function BankStatements({ initialYear, companies, viewCompanyId, canUpload, showCompany }) {
  const [year, setYear] = useState(initialYear);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploadMonth, setUploadMonth] = useState(null);
  const [preview, setPreview] = useState(null);
  const thisMonth = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ year: String(year) });
      if (viewCompanyId) p.set('companyId', viewCompanyId);
      const res = await fetch(`/api/accounting/statements?${p}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'โหลดสเตทเม้นไม่สำเร็จ');
      setRows(data.statements ?? []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [year, viewCompanyId]);

  useEffect(() => {
    load();
  }, [load]);

  async function remove(row) {
    if (!window.confirm(`เอา "${row.fileName ?? 'ไฟล์นี้'}" ออกจากเดือนนี้?`)) return;
    const res = await fetch(`/api/accounting/statements/${row.id}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return toast.error(data.error ?? 'ลบไม่สำเร็จ');
    toast.success('เอาสเตทเม้นออกแล้ว');
    setRows((list) => list.filter((r) => r.id !== row.id));
  }

  function open(monthRows, row) {
    if (!isPreviewable(row.fileName, row.mimeType)) {
      window.open(`${row.url}?download=1&name=${encodeURIComponent(row.fileName ?? 'statement')}`, '_blank');
      return;
    }
    const files = monthRows.filter((r) => isPreviewable(r.fileName, r.mimeType));
    setPreview({
      files: files.map((r) => ({ url: r.url, fileName: r.fileName, mimeType: r.mimeType })),
      startIndex: Math.max(0, files.findIndex((r) => r.id === row.id)),
    });
  }

  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const byMonth = rows.reduce((m, r) => ((m[r.month] ??= []).push(r), m), {});
  const pastMonths = months.filter((m) => m < thisMonth);
  const missing = pastMonths.filter((m) => !byMonth[m]?.length).length;

  return (
    <section className="card no-print">
      <div className="card-header flex-wrap gap-2">
        <div>
          <h3 className="card-title">สเตทเม้นธนาคารประจำเดือน</h3>
          <p className="text-xs text-[var(--color-ink-muted)]">
            {loading
              ? 'กำลังโหลด…'
              : `${rows.length} ไฟล์ · ${pastMonths.length - missing}/${pastMonths.length} เดือนที่ผ่านมามีสเตทเม้นแล้ว`}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setYear((y) => y - 1)} aria-label="ปีก่อน">
            <ChevronLeft size={15} />
          </button>
          <span className="tnum font-medium min-w-16 text-center">พ.ศ. {year + 543}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setYear((y) => y + 1)} aria-label="ปีถัดไป">
            <ChevronRight size={15} />
          </button>
        </div>
      </div>

      <div className="card-body grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {months.map((m, i) => {
          const list = byMonth[m] ?? [];
          const future = m > thisMonth;
          const gap = !future && m < thisMonth && list.length === 0;
          return (
            <div
              key={m}
              className={`rounded-lg border px-3 py-2.5 flex flex-col gap-2 ${
                gap ? 'border-dashed border-[var(--color-warn)]' : 'border-[var(--color-line)]'
              } ${future ? 'opacity-60' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{MONTHS_TH[i]}</span>
                {list.length ? (
                  <span className="badge badge-ok">{list.length} ไฟล์</span>
                ) : gap ? (
                  <span className="text-xs text-[var(--color-warn)]">ยังไม่มี</span>
                ) : null}
              </div>

              {list.length ? (
                <ul className="space-y-1">
                  {list.map((r) => (
                    <li key={r.id} className="flex items-center gap-1.5 text-sm">
                      <FileText size={14} className="shrink-0 text-[var(--color-ink-muted)]" />
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-start hover:text-[var(--color-brand)]"
                        onClick={() => open(list, r)}
                        title={`${r.fileName ?? ''}${r.uploadedByName ? ` · อัปโหลดโดย ${r.uploadedByName}` : ''}`}
                      >
                        <span className="block truncate">{r.fileName ?? 'สเตทเม้น'}</span>
                        <span className="block truncate text-xs text-[var(--color-ink-muted)]">
                          {[showCompany ? r.company?.code ?? r.company?.name : null, accountLabel(r), fileSize(r.fileSize)]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-brand)]"
                        onClick={() => open(list, r)}
                        aria-label="ดูพรีวิว"
                        title={isPreviewable(r.fileName, r.mimeType) ? 'ดูพรีวิว' : 'ดาวน์โหลด'}
                      >
                        {isPreviewable(r.fileName, r.mimeType) ? <Eye size={14} /> : <Download size={14} />}
                      </button>
                      {r.canDelete ? (
                        <button
                          type="button"
                          className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                          onClick={() => remove(r)}
                          aria-label="เอาออก"
                          title="เอาออก"
                        >
                          <Trash2 size={14} />
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}

              {canUpload && !future ? (
                <button type="button" className="btn btn-secondary btn-sm mt-auto" onClick={() => setUploadMonth(m)}>
                  <Upload size={14} /> อัปโหลด
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      <p className="px-4 pb-3 text-xs text-[var(--color-ink-muted)]">
        รับ PDF · รูปภาพ · Excel/CSV ไม่เกินไฟล์ละ 25 MB · ทุกการอัปโหลดและลบถูกบันทึกในบันทึกการใช้งาน
      </p>

      {uploadMonth ? (
        <UploadDialog
          month={uploadMonth}
          monthLabel={`${MONTHS_TH[Number(uploadMonth.slice(5)) - 1]} ${year + 543}`}
          companies={companies}
          defaultCompanyId={viewCompanyId ?? companies[0]?.id}
          onClose={() => setUploadMonth(null)}
          onDone={() => {
            setUploadMonth(null);
            load();
          }}
        />
      ) : null}

      {preview ? (
        <SlipViewer
          files={preview.files}
          startIndex={preview.startIndex}
          label="สเตทเม้นธนาคาร"
          onClose={() => setPreview(null)}
        />
      ) : null}
    </section>
  );
}

function UploadDialog({ month, monthLabel, companies, defaultCompanyId, onClose, onDone }) {
  const input = useRef(null);
  const [companyId, setCompanyId] = useState(defaultCompanyId ?? '');
  const [bankName, setBankName] = useState('');
  const [accountNo, setAccountNo] = useState('');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);

  function pick(list) {
    const next = [...files, ...Array.from(list ?? [])].slice(0, MAX_STATEMENT_FILES);
    if (files.length + (list?.length ?? 0) > MAX_STATEMENT_FILES) toast.error(`แนบได้ไม่เกิน ${MAX_STATEMENT_FILES} ไฟล์ต่อครั้ง`);
    setFiles(next);
    if (input.current) input.current.value = '';
  }

  async function submit(e) {
    e.preventDefault();
    if (files.length === 0) return toast.error('กรุณาเลือกไฟล์สเตทเม้น');
    if (companies.length > 1 && !companyId) return toast.error('กรุณาเลือกบริษัท');
    setBusy(true);
    try {
      const uploaded = [];
      for (const file of files) {
        const seen = await describeFile(file);
        const res = await fetch('/api/accounting/statements', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'target', companyId, filename: seen.filename, contentType: seen.contentType }),
        });
        const target = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(target.error ?? 'ขอปลายทางอัปโหลดไม่สำเร็จ');
        if (target.maxSizeMb && file.size > target.maxSizeMb * 1024 * 1024) {
          throw new Error(`${file.name} ใหญ่เกิน ${target.maxSizeMb} MB`);
        }
        const put = await uploadToTarget(file, target);
        if (!put.ok) throw new Error(put.error ?? `อัปโหลด ${file.name} ไม่สำเร็จ`);
        uploaded.push({ fileKey: target.key, fileName: file.name, fileSize: file.size, mimeType: seen.contentType });
      }

      const res = await fetch('/api/accounting/statements', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'create', companyId, month, bankName, accountNo, note, files: uploaded }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'บันทึกสเตทเม้นไม่สำเร็จ');
      toast.success(`อัปโหลดสเตทเม้น ${monthLabel} แล้ว`);
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-900/60 p-4" onClick={busy ? undefined : onClose}>
      <form
        className="w-full max-w-md rounded-2xl bg-[var(--color-surface)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--color-line)]">
          <h3 className="font-semibold">อัปโหลดสเตทเม้น · {monthLabel}</h3>
          <button type="button" className="p-1 text-[var(--color-ink-muted)]" onClick={onClose} disabled={busy} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3 px-4 py-4">
          {companies.length > 1 ? (
            <label className="block">
              <span className="label">บริษัท</span>
              <select className="input" value={companyId} onChange={(e) => setCompanyId(e.target.value)} disabled={busy}>
                <option value="">— เลือกบริษัท —</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="label">ธนาคาร (ถ้ามี)</span>
              <input className="input" value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="เช่น กสิกรไทย" maxLength={100} disabled={busy} />
            </label>
            <label className="block">
              <span className="label">เลขบัญชี (ถ้ามี)</span>
              <input className="input tnum" value={accountNo} onChange={(e) => setAccountNo(e.target.value)} placeholder="xxx-x-xxxxx-x" maxLength={50} disabled={busy} />
            </label>
          </div>
          <label className="block">
            <span className="label">หมายเหตุ (ถ้ามี)</span>
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={255} disabled={busy} />
          </label>

          <input ref={input} type="file" className="hidden" multiple accept={STATEMENT_ACCEPT} onChange={(e) => pick(e.target.files)} />
          <button type="button" className="btn btn-secondary w-full" onClick={() => input.current?.click()} disabled={busy}>
            <Upload size={15} /> เลือกไฟล์สเตทเม้น
          </button>
          {files.length ? (
            <ul className="space-y-1 text-sm">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-lg border border-[var(--color-line)] px-3 py-1.5">
                  <FileText size={14} className="shrink-0 text-[var(--color-ink-muted)]" />
                  <span className="truncate flex-1">{f.name}</span>
                  <span className="text-xs text-[var(--color-ink-muted)] tnum">{fileSize(f.size)}</span>
                  <button
                    type="button"
                    className="p-0.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                    onClick={() => setFiles((l) => l.filter((_, j) => j !== i))}
                    disabled={busy}
                    aria-label="เอาออก"
                  >
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">PDF · รูปภาพ · Excel/CSV — เลือกได้หลายไฟล์ (หลายบัญชีหรือหลายหน้า)</p>
          )}
        </div>

        <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--color-line)]">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            ยกเลิก
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || files.length === 0}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Upload size={15} />}
            {busy ? 'กำลังอัปโหลด…' : 'อัปโหลด'}
          </button>
        </div>
      </form>
    </div>
  );
}
