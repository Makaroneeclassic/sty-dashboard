'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { ImagePlus, LoaderCircle, RefreshCw, Wand2 } from 'lucide-react';

/**
 * ลำดับช็อตของไอเดีย + ภาพตัวอย่างของแต่ละช็อต
 * สร้างภาพเมื่อกดเท่านั้น (canGenerate = ในระบบ) · ลิงก์แชร์สาธารณะเห็นเฉพาะภาพที่สร้างไว้แล้ว
 *
 * @param images   plan.scene_images — { "<idea>-<scene>": { at } }
 * @param imageBase ปลายทางรูป ต่อท้ายด้วย slot
 */
export default function SceneShots({ reportId, ideaIdx, scenes, images, imageBase, canGenerate }) {
  const initial = Object.fromEntries(
    scenes.map((_, s) => {
      const e = images?.[`${ideaIdx}-${s}`];
      return [s, e ? `${imageBase}${ideaIdx}-${s}?v=${encodeURIComponent(e.at)}` : null];
    })
  );
  const [urls, setUrls] = useState(initial);
  const [busy, setBusy] = useState({});
  const [batch, setBatch] = useState(false);

  async function gen(s) {
    setBusy((b) => ({ ...b, [s]: true }));
    try {
      const res = await fetch(`/api/content-ai/reports/${reportId}/scenes/${ideaIdx}-${s}`, { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? 'สร้างภาพไม่สำเร็จ');
      setUrls((u) => ({ ...u, [s]: d.url }));
      return true;
    } catch (e) {
      toast.error(`ช็อต ${s + 1}: ${e.message}`);
      return false;
    } finally {
      setBusy((b) => ({ ...b, [s]: false }));
    }
  }

  // ทีละช็อต ไม่ยิงพร้อมกัน — ไม่ชนอัตราเรียกของบริการสร้างภาพ
  async function genMissing() {
    const todo = scenes.map((_, s) => s).filter((s) => !urls[s]);
    if (!todo.length) return;
    setBatch(true);
    for (const s of todo) await gen(s);
    setBatch(false);
  }

  const missing = scenes.filter((_, s) => !urls[s]).length;
  if (!canGenerate && !Object.values(urls).some(Boolean)) {
    return (
      <ol className="list-decimal ps-5 space-y-0.5">
        {scenes.map((s, k) => (
          <li key={k}>{s}</li>
        ))}
      </ol>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-[var(--color-ink-soft)]">ลำดับช็อต</p>
        {canGenerate && missing > 0 ? (
          <button type="button" className="btn btn-ghost btn-sm no-capture no-print" onClick={genMissing} disabled={batch}>
            {batch ? <LoaderCircle size={13} className="animate-spin" /> : <Wand2 size={13} />} สร้างภาพทุกช็อตที่ยังไม่มี ({missing})
          </button>
        ) : null}
      </div>
      <ol className="space-y-2">
        {scenes.map((text, s) => (
          <li key={s} className="flex items-start gap-3 rounded-lg border border-[var(--color-line)] p-2">
            <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[var(--color-surface-muted)] text-xs font-semibold">{s + 1}</span>
            <p className="flex-1 min-w-0 leading-relaxed">{text}</p>
            <div className="w-20 shrink-0">
              {urls[s] ? (
                <div className="relative">
                  <a href={urls[s]} target="_blank" rel="noopener noreferrer" title="เปิดภาพเต็ม">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={urls[s]} alt={`ภาพตัวอย่างช็อต ${s + 1}`} className={`aspect-[9/16] w-full rounded-md object-cover ${busy[s] ? 'opacity-40' : ''}`} />
                  </a>
                  {canGenerate ? (
                    <button
                      type="button"
                      onClick={() => gen(s)}
                      disabled={busy[s] || batch}
                      className="no-capture no-print absolute bottom-1 end-1 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-white disabled:opacity-50"
                      aria-label={`สร้างภาพช็อต ${s + 1} ใหม่`}
                      title="สร้างภาพใหม่"
                    >
                      {busy[s] ? <LoaderCircle size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                    </button>
                  ) : null}
                </div>
              ) : canGenerate ? (
                <button
                  type="button"
                  onClick={() => gen(s)}
                  disabled={busy[s] || batch}
                  className="no-capture no-print grid aspect-[9/16] w-full place-items-center rounded-md border border-dashed border-[var(--color-line)] text-[11px] text-[var(--color-ink-muted)] hover:border-[#fe2c55] hover:text-[#fe2c55] disabled:opacity-60"
                >
                  <span className="flex flex-col items-center gap-1">
                    {busy[s] ? <LoaderCircle size={16} className="animate-spin" /> : <ImagePlus size={16} />}
                    {busy[s] ? 'กำลังสร้าง' : 'สร้างภาพ'}
                  </span>
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
