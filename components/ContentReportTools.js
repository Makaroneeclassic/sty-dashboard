'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { Copy, ImageDown, Link2, LoaderCircle, Printer, RefreshCw } from 'lucide-react';

/**
 * เครื่องมือของรายงาน AI คอนเทนต์ — พิมพ์ · บันทึกเป็นภาพ · ลิงก์แชร์สาธารณะ
 * ปุ่มทั้งหมดติดคลาส no-capture/no-print ไม่ติดไปในภาพหรือกระดาษ
 */

const skip = (node) => !(node.classList && (node.classList.contains('no-capture') || node.classList.contains('no-print')));

/** แปลงกล่องเป็น PNG — มือถือเปิดแผ่นแชร์ (บันทึกลงคลังภาพได้) · คอมดาวน์โหลดไฟล์ */
export async function saveNodeAsImage(node, filename) {
  const { toBlob } = await import('html-to-image');
  const bg = getComputedStyle(document.body).backgroundColor || '#ffffff';
  // เรนเดอร์สองรอบ — รอบแรกให้ฟอนต์/รูปถูกฝังครบ (Safari มักได้ภาพว่างในรอบแรก)
  await toBlob(node, { pixelRatio: 1, filter: skip, backgroundColor: bg }).catch(() => null);
  const blob = await toBlob(node, { pixelRatio: 2, filter: skip, backgroundColor: bg, style: { margin: '0' } });
  if (!blob) throw new Error('สร้างภาพไม่สำเร็จ');
  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
    await navigator.share({ files: [file] }).catch(() => {});
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function SaveImageButton({ targetId, filename, label = 'บันทึกเป็นภาพ', className = 'btn btn-secondary btn-sm' }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`${className} no-capture no-print`}
      disabled={busy}
      onClick={async (e) => {
        const node = targetId ? document.getElementById(targetId) : e.currentTarget.closest('[data-capture]');
        if (!node) return;
        setBusy(true);
        try {
          await saveNodeAsImage(node, filename);
        } catch (err) {
          toast.error(err.message || 'สร้างภาพไม่สำเร็จ');
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? <LoaderCircle size={14} className="animate-spin" /> : <ImageDown size={14} />} {label}
    </button>
  );
}

export function PrintReportButton() {
  return (
    <button type="button" className="btn btn-secondary btn-sm no-capture no-print" onClick={() => window.print()}>
      <Printer size={14} /> พิมพ์
    </button>
  );
}

export function CopyTextButton({ text, label = 'คัดลอก' }) {
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm no-capture no-print"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          toast.success('คัดลอกแล้ว');
        } catch {
          toast.error('คัดลอกไม่ได้');
        }
      }}
    >
      <Copy size={13} /> {label}
    </button>
  );
}

/** ลิงก์แชร์สาธารณะ — เปิด/ปิด · คัดลอก · ออกลิงก์ใหม่ */
export function ShareLinkPanel({ reportId, initialUrl }) {
  const [url, setUrl] = useState(initialUrl);
  const [busy, setBusy] = useState(null);

  async function post(body, tag) {
    setBusy(tag);
    try {
      const res = await fetch(`/api/content-ai/reports/${reportId}/share`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? 'ทำรายการไม่สำเร็จ');
      setUrl(d.url);
      if (d.url) {
        await navigator.clipboard.writeText(d.url).catch(() => {});
        toast.success(tag === 'rotate' ? 'ออกลิงก์ใหม่และคัดลอกแล้ว — ลิงก์เดิมใช้ไม่ได้' : 'เปิดลิงก์แชร์และคัดลอกแล้ว');
      } else toast.success('ปิดลิงก์แชร์แล้ว');
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  if (!url) {
    return (
      <button type="button" className="btn btn-secondary btn-sm no-capture no-print" disabled={Boolean(busy)} onClick={() => post({ enabled: true }, 'on')}>
        {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Link2 size={14} />} ลิงก์แชร์สาธารณะ
      </button>
    );
  }
  return (
    <div className="no-capture no-print w-full rounded-lg border border-[var(--color-line)] p-2.5 text-sm space-y-2">
      <p className="font-medium flex items-center gap-1.5">
        <Link2 size={14} /> ลิงก์แชร์สาธารณะ <span className="text-xs font-normal text-[var(--color-ink-muted)]">ใครมีลิงก์เปิดดูได้โดยไม่ต้องล็อกอิน (อ่านอย่างเดียว)</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input flex-1 min-w-56 font-mono text-xs" readOnly value={url} onFocus={(e) => e.target.select()} />
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={async () => {
            await navigator.clipboard.writeText(url).then(() => toast.success('คัดลอกลิงก์แล้ว'), () => toast.error('คัดลอกไม่ได้'));
          }}
        >
          <Copy size={14} /> คัดลอก
        </button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => post({ enabled: true, rotate: true }, 'rotate')} title="ออกลิงก์ใหม่ ลิงก์เดิมใช้ไม่ได้">
          {busy === 'rotate' ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />} ลิงก์ใหม่
        </button>
        <button type="button" className="btn btn-ghost btn-sm text-[var(--color-danger)]" disabled={Boolean(busy)} onClick={() => post({ enabled: false }, 'off')}>
          ปิดลิงก์
        </button>
      </div>
    </div>
  );
}
