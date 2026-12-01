'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { FileCheck2, LoaderCircle, Paperclip, Trash2, TriangleAlert } from 'lucide-react';
import { Card } from '@/components/ui';
import { formatBaht, formatDateTh, toISODate } from '@/lib/thai';
import { uploadToTarget } from '@/lib/upload-client';
import SlipViewer from '@/components/SlipViewer';
import WhtIssueButton from '@/components/WhtIssueButton';

/**
 * หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) ที่ลูกค้าส่งมา
 *
 * ขึ้นเฉพาะใบที่ลูกค้าหักภาษีไว้ (หรือมีใบแนบอยู่แล้ว) — ใบนี้คือหลักฐานที่ใช้เครดิต
 * ภาษีถูกหักตอนยื่น ภ.ง.ด.50/51 การ์ดจึงเตือนแดงจนกว่าจะแนบ ไม่งั้นจะลืมทวงลูกค้า
 */
export default function WhtCertificatePanel({ document: doc, certificates: initial, canIssue, drafts = [] }) {
  const router = useRouter();
  const fileInput = useRef(null);
  const [certs, setCerts] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(null);
  const [form, setForm] = useState({ certDate: toISODate(new Date()), taxAmount: doc.withholdingAmount > 0 ? String(doc.withholdingAmount) : '' });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const attachedTax = certs.reduce((s, c) => s + Number(c.taxAmount ?? 0), 0);
  const missing = doc.withholdingAmount > 0 && certs.length === 0;

  async function attach(file) {
    if (!file) return;
    setBusy(true);
    try {
      const targetRes = await fetch('/api/files/target', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ filename: file.name, contentType: file.type, category: 'receipt', companyId: doc.companyId }),
      });
      const target = await targetRes.json();
      if (!targetRes.ok) return toast.error(target.error ?? 'ขอปลายทางอัปโหลดไม่สำเร็จ');
      if (file.size > target.maxSizeMb * 1024 * 1024) return toast.error(`ไฟล์ใหญ่เกิน ${target.maxSizeMb} MB`);

      const uploaded = await uploadToTarget(file, target);
      if (!uploaded.ok) return toast.error(uploaded.error ?? 'อัปโหลดไม่สำเร็จ');

      const res = await fetch(`/api/sales/${doc.id}/wht-certificates`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fileKey: uploaded.key, fileName: file.name, ...form }),
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error ?? 'บันทึกไม่สำเร็จ');

      setCerts((list) => [...list, data.certificate]);
      toast.success('แนบหนังสือรับรอง 50 ทวิ แล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function remove(cert) {
    if (!confirm(`เอาหนังสือรับรอง ${cert.fileName ?? ''} ออก?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/sales/${doc.id}/wht-certificates?certId=${cert.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error ?? 'ลบไม่สำเร็จ');
      setCerts((list) => list.filter((c) => c.id !== cert.id));
      toast.success('เอาออกแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ)" className="mt-5">
      <p className="text-sm">
        ลูกค้าหัก ณ ที่จ่าย <strong className="tnum">{formatBaht(doc.withholdingAmount)}</strong>
        {certs.length > 0 && attachedTax > 0 ? (
          <span className="text-[var(--color-ink-muted)]"> · ตามใบที่แนบ {formatBaht(attachedTax)}</span>
        ) : null}
      </p>

      {missing ? (
        <p className="mt-2 flex gap-2 text-xs rounded-lg px-2.5 py-2 bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
          <TriangleAlert size={14} className="mt-0.5 shrink-0" />
          ยังไม่ได้รับใบ 50 ทวิ — ทวงจากลูกค้าแล้วแนบไว้ที่นี่ ใช้เครดิตภาษีตอนยื่น ภ.ง.ด.50/51 และผู้ตรวจบัญชีจะขอดู
        </p>
      ) : null}

      {certs.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {certs.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <FileCheck2 size={15} className="text-[var(--color-ok)]" />
              <button
                type="button"
                className="text-[var(--color-brand)] hover:underline"
                onClick={() =>
                  setView({ href: `/api/files/${c.fileKey.split('/').map(encodeURIComponent).join('/')}`, name: c.fileName ?? '' })
                }
              >
                {c.fileName || 'หนังสือรับรอง'}
              </button>
              <span className="text-xs text-[var(--color-ink-muted)]">
                {c.certDate ? `ลงวันที่ ${formatDateTh(c.certDate)}` : ''}
                {c.taxAmount != null ? ` · ภาษี ${formatBaht(c.taxAmount)}` : ''}
              </span>
              {canIssue ? (
                <button
                  type="button"
                  className="text-xs text-[var(--color-ink-muted)] hover:text-[var(--color-danger)] inline-flex items-center gap-1"
                  onClick={() => remove(c)}
                  disabled={busy}
                >
                  <Trash2 size={11} /> เอาออก
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {canIssue ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="field mb-0 w-40">
            <label className="label">วันที่บนใบ</label>
            <input type="date" className="input" value={form.certDate} onChange={set('certDate')} />
          </div>
          <div className="field mb-0 w-36">
            <label className="label">ภาษีที่ถูกหัก</label>
            <input type="number" min="0" step="0.01" className="input tnum text-end" value={form.taxAmount} onChange={set('taxAmount')} />
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileInput.current?.click()} disabled={busy}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Paperclip size={14} />}
            แนบใบ 50 ทวิ
          </button>
          <input ref={fileInput} type="file" accept="image/*,application/pdf" hidden onChange={(e) => attach(e.target.files?.[0])} />
        </div>
      ) : null}

      {canIssue ? (
        <div className="mt-4 border-t border-[var(--color-line)] pt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-[var(--color-ink-muted)]">
            ลูกค้ายังไม่มีแบบฟอร์ม? สร้างร่าง 50 ทวิ บนฟอร์มกรมสรรพากรที่เติมข้อมูลเราและยอดหักให้แล้ว ส่งให้ลูกค้าลงนาม/ประทับตรา แล้วแนบกลับด้านบน
          </span>
          <WhtIssueButton source="sales_document" id={doc.id} certificates={drafts} label="ร่าง 50 ทวิ ให้ลูกค้า" />
        </div>
      ) : null}

      {view ? <SlipViewer href={view.href} name={view.name} onClose={() => setView(null)} /> : null}
    </Card>
  );
}
