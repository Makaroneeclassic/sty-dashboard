'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Camera, FileText, LoaderCircle, Paperclip, Trash2, X } from 'lucide-react';
import { BILL_FILE_ACCEPT, MAX_BILL_FILES, billFileProblem } from '@/lib/purchase-attachments';

/**
 * รูป/ไฟล์บิลตัวจริงที่มากับสินค้า
 *
 * สองโหมด:
 *   • มี documentId — ใบรับสินค้าที่บันทึกแล้ว: โหลด/อัปโหลด/ลบกับเซิร์ฟเวอร์ตรง ๆ
 *   • ไม่มี documentId (หน้ารับสินค้า ก่อนกดบันทึก) — เก็บไฟล์ไว้ในเครื่องผ่าน `pending`/`onPendingChange`
 *     แล้วฟอร์มเรียก uploadBillFiles() หลังได้เลขที่ใบ
 */
export default function PurchaseBillFiles({ documentId = null, pending = [], onPendingChange, compact = false }) {
  const [state, setState] = useState(documentId ? null : { attachments: [], canEdit: true });
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    if (!documentId) return undefined;
    let alive = true;
    fetch(`/api/purchases/${documentId}/attachments`)
      .then((r) => r.json())
      .then((d) => alive && setState({ attachments: d.attachments ?? [], canEdit: Boolean(d.canEdit) }))
      .catch(() => alive && setState({ attachments: [], canEdit: false }));
    return () => {
      alive = false;
    };
  }, [documentId]);

  if (!state) return null;
  const saved = state.attachments;
  const count = saved.length + pending.length;

  async function pick(e) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!files.length) return;
    if (count + files.length > MAX_BILL_FILES) return toast.error(`แนบได้สูงสุด ${MAX_BILL_FILES} ไฟล์ต่อใบ`);
    for (const f of files) {
      const problem = billFileProblem(f);
      if (problem) return toast.error(problem);
    }
    if (!documentId) {
      onPendingChange?.([...pending, ...files.map((file) => ({ file, url: file.type.startsWith('image/') ? URL.createObjectURL(file) : null }))]);
      return;
    }
    setBusy('upload');
    try {
      const rows = await uploadBillFiles(documentId, files);
      setState((s) => ({ ...s, attachments: [...s.attachments, ...rows] }));
      toast.success(`แนบบิล ${rows.length} ไฟล์แล้ว`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  }

  async function remove(a) {
    if (!confirm('เอาไฟล์บิลนี้ออก?')) return;
    setBusy(a.id);
    try {
      const res = await fetch(`/api/purchases/${documentId}/attachments/${a.id}`, { method: 'DELETE' });
      if (!res.ok) return toast.error((await res.json().catch(() => ({}))).error ?? 'ลบไม่สำเร็จ');
      setState((s) => ({ ...s, attachments: s.attachments.filter((x) => x.id !== a.id) }));
    } finally {
      setBusy(null);
    }
  }

  function dropPending(i) {
    const p = pending[i];
    if (p?.url) URL.revokeObjectURL(p.url);
    onPendingChange?.(pending.filter((_, j) => j !== i));
  }

  const tiles = [
    ...saved.map((a) => ({ key: a.id, name: a.fileName, url: a.url, image: String(a.mimeType ?? '').startsWith('image/') || !a.mimeType, onRemove: () => remove(a), removing: busy === a.id })),
    ...pending.map((p, i) => ({ key: `p${i}`, name: p.file.name, url: p.url, image: Boolean(p.url), onRemove: () => dropPending(i), pending: true })),
  ];

  return (
    <section className={compact ? 'space-y-2' : 'card'}>
      {compact ? (
        <p className="text-xs text-[var(--color-ink-muted)] flex items-center gap-1.5">
          <Paperclip size={13} /> รูปบิลจากผู้จำหน่าย ({count})
        </p>
      ) : (
        <div className="card-header">
          <h3 className="card-title flex items-center gap-2">
            <Paperclip size={16} /> บิลตัวจริงจากผู้จำหน่าย ({count})
          </h3>
        </div>
      )}
      <div className={compact ? 'space-y-2' : 'card-body space-y-3'}>
        {tiles.length ? (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {tiles.map((t) => (
              <div key={t.key} className="relative">
                <a href={t.url ?? undefined} target="_blank" rel="noreferrer" className="block">
                  {t.image && t.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={t.url}
                      alt={t.name ?? 'บิล'}
                      className="w-full aspect-[3/4] object-cover rounded-md border border-[var(--color-line)] bg-[var(--color-surface-muted)]"
                    />
                  ) : (
                    <span className="w-full aspect-[3/4] rounded-md border border-[var(--color-line)] bg-[var(--color-surface-muted)] grid place-items-center text-[var(--color-ink-muted)]">
                      <FileText size={22} />
                    </span>
                  )}
                </a>
                <span className="block mt-0.5 text-[0.6875rem] text-[var(--color-ink-muted)] truncate">
                  {t.pending ? 'รอบันทึก · ' : ''}
                  {t.name}
                </span>
                {state.canEdit ? (
                  <button
                    type="button"
                    className="absolute top-1 end-1 rounded bg-white/90 p-1 text-[var(--color-danger)] shadow"
                    onClick={t.onRemove}
                    disabled={Boolean(busy)}
                    aria-label="เอาไฟล์ออก"
                  >
                    {t.removing ? <LoaderCircle size={12} className="animate-spin" /> : t.pending ? <X size={12} /> : <Trash2 size={12} />}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        ) : !compact ? (
          <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่ได้แนบบิล — ถ่ายรูปใบส่งของ/ใบกำกับภาษีที่มากับสินค้าเก็บไว้เป็นหลักฐาน</p>
        ) : null}

        {state.canEdit ? (
          <label className={`btn btn-secondary btn-sm cursor-pointer ${busy ? 'pointer-events-none opacity-60' : ''}`}>
            {busy === 'upload' ? <LoaderCircle size={14} className="animate-spin" /> : <Camera size={14} />}
            ถ่ายรูป / แนบบิล
            <input type="file" accept={BILL_FILE_ACCEPT} multiple className="hidden" onChange={pick} />
          </label>
        ) : null}
      </div>
    </section>
  );
}

/** อัปโหลดไฟล์บิลเข้าใบรับสินค้า — คืนแถวที่บันทึกแล้ว */
export async function uploadBillFiles(documentId, files) {
  const body = new FormData();
  for (const f of files) body.append('files', f);
  const res = await fetch(`/api/purchases/${documentId}/attachments`, { method: 'POST', body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'แนบบิลไม่สำเร็จ');
  return data.attachments ?? [];
}
