'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ShieldCheck, ImagePlus, LoaderCircle, Trash2, ExternalLink, Copy } from 'lucide-react';

/**
 * แนบรูปใบรับประกันของผู้ผลิตไว้กับบิล — ลูกค้าสแกน QR บนใบเสร็จแล้วเปิดดูได้เอง
 *
 * ใช้ทั้งในหน้ารายละเอียดเอกสารขาย และหน้าจอ POS หลังขายเสร็จ (คนที่ส่งของให้ลูกค้าคือคนที่
 * ถือใบรับประกันอยู่ในมือตอนนั้น) · เลือกได้ว่ารูปเป็นของรายการไหนในบิล ไม่เลือก = ทั้งบิล
 *
 * @param {{ documentId: string, items?: {id: string, name: string}[], compact?: boolean }} props
 */
export default function WarrantyPanel({ documentId, items = [], compact = false }) {
  const [state, setState] = useState(null);
  const [itemId, setItemId] = useState('');
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/sales/${documentId}/warranty-photos`)
      .then((r) => r.json())
      .then((d) => alive && setState(d))
      .catch(() => alive && setState({ photos: [], error: true }));
    return () => {
      alive = false;
    };
  }, [documentId]);

  if (!state || state.eligible === false) return null;

  async function upload(e) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!files.length) return;
    setBusy('upload');
    try {
      const body = new FormData();
      for (const f of files) body.append('files', f);
      if (itemId) body.append('itemId', itemId);
      const res = await fetch(`/api/sales/${documentId}/warranty-photos`, { method: 'POST', body });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error ?? 'แนบรูปไม่สำเร็จ');
      setState((s) => ({ ...s, photos: [...s.photos, ...data.photos] }));
      toast.success(`แนบใบรับประกัน ${data.photos.length} รูปแล้ว`);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  async function remove(photo) {
    if (!confirm('เอารูปใบรับประกันนี้ออก? ลูกค้าจะไม่เห็นรูปนี้อีก')) return;
    setBusy(photo.id);
    try {
      const res = await fetch(`/api/sales/${documentId}/warranty-photos/${photo.id}`, { method: 'DELETE' });
      if (!res.ok) return toast.error((await res.json()).error ?? 'ลบไม่สำเร็จ');
      setState((s) => ({ ...s, photos: s.photos.filter((p) => p.id !== photo.id) }));
    } finally {
      setBusy(null);
    }
  }

  const itemName = new Map(items.map((i) => [i.id, i.name]));

  return (
    <section className={compact ? 'rounded-lg border border-[var(--color-line)] p-3 text-start' : 'card'}>
      <div className={compact ? 'mb-2' : 'card-header'}>
        <h3 className="card-title flex items-center gap-2">
          <ShieldCheck size={16} /> ใบรับประกัน ({state.photos.length})
        </h3>
      </div>
      <div className={compact ? 'space-y-3' : 'card-body space-y-3'}>
        <p className="text-xs text-[var(--color-ink-muted)]">
          ถ่ายรูปใบรับประกันของผู้ผลิตแนบไว้ ลูกค้าสแกน QR บนใบเสร็จแล้วเปิดดูหรือแจ้งเคลมได้เอง ·
          QR พิมพ์บนใบเสร็จเฉพาะบิลที่แนบรูปแล้ว — แนบเสร็จกด &ldquo;พิมพ์สลิป&rdquo; อีกครั้ง
        </p>

        {state.photos.length ? (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {state.photos.map((p) => (
              <div key={p.id} className="relative group">
                <a href={p.url} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.url}
                    alt={p.fileName ?? 'ใบรับประกัน'}
                    className="w-full aspect-[3/4] object-cover rounded-md border border-[var(--color-line)] bg-[var(--color-surface-muted)]"
                  />
                </a>
                {p.itemId && itemName.get(p.itemId) ? (
                  <span className="block mt-0.5 text-[0.6875rem] text-[var(--color-ink-muted)] truncate">{itemName.get(p.itemId)}</span>
                ) : null}
                {state.canEdit ? (
                  <button
                    type="button"
                    className="absolute top-1 end-1 rounded bg-white/90 p-1 text-[var(--color-danger)] shadow"
                    onClick={() => remove(p)}
                    disabled={Boolean(busy)}
                    aria-label="เอารูปออก"
                  >
                    {busy === p.id ? <LoaderCircle size={12} className="animate-spin" /> : <Trash2 size={12} />}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}

        {state.canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            {items.length > 1 ? (
              <select className="select h-9 text-sm w-auto max-w-[16rem]" value={itemId} onChange={(e) => setItemId(e.target.value)}>
                <option value="">ของทั้งบิล</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            ) : null}
            <label className={`btn btn-secondary btn-sm cursor-pointer ${busy ? 'pointer-events-none opacity-60' : ''}`}>
              {busy === 'upload' ? <LoaderCircle size={14} className="animate-spin" /> : <ImagePlus size={14} />}
              แนบรูปใบรับประกัน
              <input type="file" accept="image/*" multiple className="hidden" onChange={upload} />
            </label>
          </div>
        ) : null}

        {state.page ? (
          <div className="flex items-center gap-3 pt-2 border-t border-[var(--color-line)]">
            <span
              className="w-16 h-16 shrink-0 [&>svg]:w-full [&>svg]:h-full"
              // SVG สร้างที่เซิร์ฟเวอร์ด้วยไลบรารี qrcode จากลิงก์ของเราเอง ไม่มีข้อความจากผู้ใช้
              dangerouslySetInnerHTML={{ __html: state.page.svg }}
            />
            <div className="min-w-0 text-xs space-y-1">
              <p className="text-[var(--color-ink-muted)]">
                {state.photos.length ? 'QR นี้พิมพ์อยู่บนใบเสร็จและใบกำกับภาษี' : 'QR จะขึ้นบนใบเสร็จเมื่อแนบรูปใบรับประกันแล้ว'}
              </p>
              <div className="flex flex-wrap gap-2">
                <a href={state.page.url} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm px-2">
                  <ExternalLink size={13} /> เปิดหน้าที่ลูกค้าเห็น
                </a>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm px-2"
                  onClick={() => navigator.clipboard.writeText(state.page.url).then(() => toast.success('คัดลอกลิงก์แล้ว'))}
                >
                  <Copy size={13} /> คัดลอกลิงก์
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
