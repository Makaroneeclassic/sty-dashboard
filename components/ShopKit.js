'use client';

/**
 * ชิ้นส่วนที่หน้าสินค้าและหน้าคู่ค้าใช้ร่วมกัน
 *
 * สองหน้านี้แบ่งหน้าที่เซิร์ฟเวอร์ (ข้อมูลหลักพันแถว) สถานะการค้น/กรอง/หน้า จึงอยู่ใน URL
 * — กดย้อนกลับได้ ส่งลิงก์ให้กันได้ และรีเฟรชแล้วไม่หาย
 */

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, LoaderCircle, Search, X } from 'lucide-react';

/** เปลี่ยนค่าใน URL query (ค่าว่าง = ลบทิ้ง) และกลับหน้าแรกเมื่อเปลี่ยนตัวกรอง */
export function useQueryUpdater() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const update = (patch, { resetPage = true } = {}) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v == null) next.delete(k);
      else next.set(k, String(v));
    }
    if (resetPage && !('page' in patch)) next.delete('page');
    const qs = next.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };
  return { update, pending };
}

/** ช่องค้นที่อัปเดต URL หลังหยุดพิมพ์ 350 ms */
export function SearchBox({ value, onSearch, placeholder, className = '' }) {
  const [text, setText] = useState(value ?? '');
  const first = useRef(true);

  useEffect(() => setText(value ?? ''), [value]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    const t = setTimeout(() => {
      if (text.trim() !== (value ?? '').trim()) onSearch(text.trim());
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  return (
    <div className={`relative ${className}`}>
      <Search size={14} className="absolute start-2.5 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
      <input
        className="input h-9 ps-8 pe-8 w-full"
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {text ? (
        <button
          type="button"
          className="absolute end-2 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]"
          onClick={() => setText('')}
          aria-label="ล้างคำค้น"
        >
          <X size={14} />
        </button>
      ) : null}
    </div>
  );
}

/** แถบเปลี่ยนหน้าแบบแบ่งที่เซิร์ฟเวอร์ */
export function ServerPager({ page, pageSize, total, onChange, pending, unit = 'รายการ' }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 border-t border-[var(--color-line)]">
      <p className="text-xs text-[var(--color-ink-muted)] tnum flex items-center gap-1.5">
        {pending ? <LoaderCircle size={12} className="animate-spin" /> : null}
        {from.toLocaleString('th-TH')}–{to.toLocaleString('th-TH')} จาก {total.toLocaleString('th-TH')} {unit}
      </p>
      {pages > 1 ? (
        <div className="flex items-center gap-1">
          <button className="btn btn-ghost btn-sm px-2" disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label="หน้าก่อน">
            <ChevronLeft size={14} />
          </button>
          <span className="text-xs tnum px-1">
            {page} / {pages}
          </span>
          <button className="btn btn-ghost btn-sm px-2" disabled={page >= pages} onClick={() => onChange(page + 1)} aria-label="หน้าถัดไป">
            <ChevronRight size={14} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** กล่องโต้ตอบกลางจอ — ปิดด้วยปุ่ม Esc หรือคลิกนอกกล่อง */
export function Dialog({ title, subtitle, onClose, children, footer, wide = false }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${wide ? 'max-w-4xl' : 'max-w-2xl'} max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl text-start`}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div className="min-w-0">
            <h3 className="font-semibold">{title}</h3>
            {subtitle ? <div className="text-xs text-[var(--color-ink-muted)] mt-0.5">{subtitle}</div> : null}
          </div>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>
        <div className="p-5">{children}</div>
        {footer ? (
          <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)] bg-[var(--color-surface)]">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Field({ label, hint, children, className = '' }) {
  return (
    <label className={`field ${className}`}>
      <span className="label">{label}</span>
      {children}
      {hint ? <span className="text-xs text-[var(--color-ink-muted)]">{hint}</span> : null}
    </label>
  );
}

/** ป้ายบอกว่าแถวนี้ซิงค์มาจากระบบอื่น และจะถูกทับตอนซิงค์รอบถัดไป */
export function SyncedNotice({ source }) {
  if (!source) return null;
  return (
    <div className="rounded-lg border border-[var(--color-warn)]/40 bg-[var(--color-warn-soft)] px-3 py-2 text-xs text-[var(--color-ink)]">
      ข้อมูลนี้ซิงค์มาจาก <b>{source}</b> ทุกคืน — ระหว่างที่ {source} ยังเป็นระบบหลัก ให้แก้ที่ {source}
      เพราะค่าที่แก้ที่นี่จะถูกทับในการซิงค์รอบถัดไป
    </div>
  );
}

/** อ่าน error จาก API แบบเดียวกันทุกที่ */
export async function apiJson(res) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || data?.message || `เกิดข้อผิดพลาด (${res.status})`);
  return data;
}
