'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

/**
 * ช่องเลือกที่พิมพ์ค้นหาได้ — ใช้แทน <select> เมื่อรายการยาวจนเลื่อนหาไม่ไหว
 *
 * ทำไมไม่ใช้ <datalist> หรือไลบรารีสำเร็จรูป: datalist บังคับให้ค่าที่เลือกเป็น
 * "ข้อความที่เห็น" ไม่ใช่ id ทำให้ชื่อซ้ำกันสองคนแยกไม่ออก ส่วนไลบรารี combobox
 * ที่ครบเครื่องมักมาพร้อม CSS ของตัวเองที่ต้องมานั่งไล่ทับให้เข้ากับระบบ
 *
 * คีย์บอร์ด: ↑ ↓ เลื่อน · Enter เลือก · Esc ปิด — คนกรอกงานทั้งวันไม่ต้องละมือจากคีย์บอร์ด
 *
 * @param {Array<{value: string, label: string, hint?: string}>} options
 * @param {string} value ค่าที่เลือกอยู่ ('' = ยังไม่เลือก)
 * @param {(value: string) => void} onChange
 */
export default function SearchSelect({
  options = [],
  value = '',
  onChange,
  placeholder = 'เลือกจากรายการ',
  emptyLabel = null,
  searchPlaceholder = 'พิมพ์เพื่อค้นหา…',
  disabled = false,
  id,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const boxRef = useRef(null);
  const inputRef = useRef(null);

  const selected = options.find((o) => String(o.value) === String(value)) ?? null;

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    // ค้นทั้งชื่อและคำอธิบาย (เบอร์โทร/ที่อยู่) — คนจำเบอร์ได้แต่จำชื่อบริษัทเต็มไม่ได้
    return options.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(q));
  }, [options, query]);

  // ปิดเมื่อคลิกนอกกล่อง
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!boxRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // เปิดแล้วโฟกัสช่องค้นหาทันที ผู้ใช้พิมพ์ต่อได้เลยโดยไม่ต้องคลิกซ้ำ
  useEffect(() => {
    if (open) {
      setQuery('');
      setCursor(0);
      inputRef.current?.focus();
    }
  }, [open]);

  function pick(next) {
    onChange?.(next);
    setOpen(false);
  }

  function onKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const total = matches.length + (emptyLabel ? 1 : 0);
      if (total === 0) return;
      setCursor((c) => (event.key === 'ArrowDown' ? (c + 1) % total : (c - 1 + total) % total));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (emptyLabel && cursor === 0) return pick('');
      const item = matches[emptyLabel ? cursor - 1 : cursor];
      if (item) pick(String(item.value));
      return;
    }
    if (event.key === 'Escape') setOpen(false);
  }

  return (
    <div className="relative" ref={boxRef}>
      <button
        type="button"
        id={id}
        className="select text-start flex items-center gap-2 w-full"
        onClick={() => !disabled && setOpen((v) => !v)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={`flex-1 min-w-0 truncate ${selected ? '' : 'text-[var(--color-ink-muted)]'}`}>
          {selected ? selected.label : (emptyLabel ?? placeholder)}
          {selected?.hint ? (
            <span className="text-[var(--color-ink-muted)]"> · {selected.hint}</span>
          ) : null}
        </span>
        {selected ? (
          <span
            role="button"
            tabIndex={-1}
            className="p-0.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
            onClick={(e) => {
              e.stopPropagation();
              pick('');
            }}
            aria-label="ล้างที่เลือกไว้"
          >
            <X size={14} />
          </span>
        ) : null}
        <ChevronDown size={15} className="shrink-0 text-[var(--color-ink-muted)]" />
      </button>

      {open ? (
        <div
          className="absolute z-30 mt-1 w-full rounded-lg border border-[var(--color-line)]
                     bg-[var(--color-surface)] shadow-lg overflow-hidden"
        >
          <div className="p-2 border-b border-[var(--color-line)]">
            <div className="relative">
              <Search
                size={14}
                className="absolute start-2.5 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]"
              />
              <input
                ref={inputRef}
                className="input ps-8"
                placeholder={searchPlaceholder}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setCursor(0);
                }}
                onKeyDown={onKeyDown}
              />
            </div>
          </div>

          <ul className="max-h-64 overflow-y-auto py-1" role="listbox">
            {emptyLabel ? (
              <Row
                active={cursor === 0}
                selected={!value}
                onClick={() => pick('')}
                onHover={() => setCursor(0)}
                label={emptyLabel}
              />
            ) : null}

            {matches.map((o, i) => {
              const index = emptyLabel ? i + 1 : i;
              return (
                <Row
                  key={o.value}
                  active={cursor === index}
                  selected={String(o.value) === String(value)}
                  onClick={() => pick(String(o.value))}
                  onHover={() => setCursor(index)}
                  label={o.label}
                  hint={o.hint}
                />
              );
            })}

            {matches.length === 0 ? (
              <li className="px-3 py-4 text-sm text-center text-[var(--color-ink-muted)]">
                ไม่พบรายการที่ตรงกับ “{query.trim()}”
              </li>
            ) : null}
          </ul>

          {options.length > 0 ? (
            <p className="px-3 py-1.5 text-xs text-[var(--color-ink-muted)] border-t border-[var(--color-line)]">
              {query.trim() ? `พบ ${matches.length} จาก ${options.length} รายการ` : `ทั้งหมด ${options.length} รายการ`}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Row({ active, selected, onClick, onHover, label, hint }) {
  return (
    <li>
      <button
        type="button"
        role="option"
        aria-selected={selected}
        onClick={onClick}
        onMouseEnter={onHover}
        className={`w-full text-start px-3 py-2 flex items-center gap-2 text-sm ${
          active ? 'bg-[var(--color-surface-muted)]' : ''
        }`}
      >
        <span className="flex-1 min-w-0">
          <span className="block truncate">{label}</span>
          {hint ? (
            <span className="block text-xs text-[var(--color-ink-muted)] truncate">{hint}</span>
          ) : null}
        </span>
        {selected ? <Check size={14} className="shrink-0 text-[var(--color-brand)]" /> : null}
      </button>
    </li>
  );
}
