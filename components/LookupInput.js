'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import CameraScanButton from './CameraScanButton';

/**
 * ช่องพิมพ์ที่ขึ้นรายการให้เลือกระหว่างพิมพ์ — ใช้กับชื่อสินค้า ลูกค้า ผู้จำหน่าย ทุกหน้า
 *
 * พิมพ์เองได้เสมอ (ลูกค้าใหม่ / ของที่ยังไม่มีในคลัง) แต่ถ้ามีของเดิมจะขึ้นให้เลือกตั้งแต่ตัวอักษรแรก
 * ค้นที่เซิร์ฟเวอร์ (/api/lookup/*) ซึ่งไม่สนช่องว่าง/ขีด/เครื่องหมายคำพูด และเรียงตัวที่ตรงที่สุดก่อน
 *
 * คีย์บอร์ด: ↑ ↓ เลื่อน · Enter เลือก · Esc ปิด
 *
 * @param {object} props
 * @param {string} props.endpoint เช่น '/api/lookup/products'
 * @param {Record<string,string>} [props.params] query เพิ่ม เช่น { type: 'customer' }
 * @param {string} props.value ข้อความในช่อง (controlled)
 * @param {(text: string) => void} [props.onChange] พิมพ์เอง
 * @param {(item: object) => void} props.onSelect เลือกจากรายการ
 * @param {'items'|'partners'} [props.resultKey]
 * @param {(item: object) => React.ReactNode} [props.renderItem]
 * @param {boolean} [props.scan] มีปุ่มกล้องสแกนบาร์โค้ด (มือถือ) — อ่านได้แล้วค้นให้ และเลือกให้เลยถ้ารหัสตรงตัว
 */
export default function LookupInput({
  endpoint,
  params,
  value,
  onChange,
  onSelect,
  resultKey = 'items',
  renderItem,
  placeholder,
  className = 'input',
  id,
  autoFocus = false,
  minChars = 1,
  disabled = false,
  required = false,
  icon = null,
  scan = false,
}) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState([]);
  const [cursor, setCursor] = useState(-1);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef(null);
  const typedRef = useRef(false);
  const autoPickRef = useRef(null);
  const listId = useId();
  const paramKey = JSON.stringify(params ?? {});

  // ค้นเมื่อผู้ใช้พิมพ์เท่านั้น — ค่าที่ตั้งจากโปรแกรม (เช่น เลือกแล้วเติมชื่อ) ไม่ต้องเปิดรายการ
  useEffect(() => {
    if (!typedRef.current) return undefined;
    const text = String(value ?? '').trim();
    if (text.length < minChars) {
      setList([]);
      return undefined;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ q: text, ...JSON.parse(paramKey) });
        const res = await fetch(`${endpoint}?${qs}`, { signal: ctrl.signal });
        const data = await res.json();
        const rows = Array.isArray(data?.[resultKey]) ? data[resultKey] : [];
        // สแกนด้วยกล้องแล้วรหัสตรงกับตัวแรกเป๊ะ — เลือกให้เลย ไม่ต้องแตะรายการอีกครั้ง
        const scanned = autoPickRef.current;
        autoPickRef.current = null;
        const first = rows[0];
        if (scanned && first && [first.sku, first.barcode, first.code].some((v) => v && String(v).toLowerCase() === scanned.toLowerCase())) {
          pick(first);
          return;
        }
        setList(rows);
        setCursor(-1);
      } catch (err) {
        if (err?.name !== 'AbortError') setList([]);
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [value, endpoint, paramKey, resultKey, minChars]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!boxRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  function onScan(code) {
    typedRef.current = true;
    autoPickRef.current = code;
    setOpen(true);
    onChange?.(code);
  }

  function pick(item) {
    typedRef.current = false;
    setOpen(false);
    setList([]);
    onSelect?.(item);
  }

  function onKeyDown(e) {
    if (!open || list.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, list.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === 'Enter' && cursor >= 0) {
      e.preventDefault();
      pick(list[cursor]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  const showList = open && String(value ?? '').trim().length >= minChars && (list.length > 0 || loading);

  return (
    <div className="relative" ref={boxRef}>
      {icon ? (
        <span className="absolute start-2.5 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)] pointer-events-none">
          {icon}
        </span>
      ) : null}
      <input
        id={id}
        className={`${className} ${icon ? 'ps-8' : ''} ${scan ? 'pe-11' : ''}`}
        value={value ?? ''}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoComplete="off"
        disabled={disabled}
        required={required}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        onChange={(e) => {
          typedRef.current = true;
          setOpen(true);
          onChange?.(e.target.value);
        }}
        onFocus={() => list.length && setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {loading ? (
        <LoaderCircle
          size={14}
          className={`absolute ${scan ? 'end-11' : 'end-2.5'} top-1/2 -translate-y-1/2 animate-spin text-[var(--color-ink-muted)]`}
        />
      ) : null}
      {scan && !disabled ? (
        <span className="absolute end-1 top-1/2 -translate-y-1/2">
          <CameraScanButton
            onDetect={onScan}
            className="btn btn-ghost btn-sm h-8 px-2 text-[var(--color-ink-muted)]"
            title="สแกนบาร์โค้ดด้วยกล้อง"
          />
        </span>
      ) : null}
      {showList ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-1 w-full min-w-[16rem] max-h-80 overflow-y-auto rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] shadow-lg divide-y divide-[var(--color-line)]"
        >
          {list.map((item, i) => (
            <li key={item.id ?? i} role="option" aria-selected={i === cursor}>
              <button
                type="button"
                className={`w-full text-start px-3 py-2 text-sm hover:bg-[var(--color-surface-muted)] ${
                  i === cursor ? 'bg-[var(--color-surface-muted)]' : ''
                }`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setCursor(i)}
                onClick={() => pick(item)}
              >
                {renderItem ? renderItem(item) : item.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const money = (n) => Number(n).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

function InactiveBadge() {
  return <span className="badge badge-neutral text-[0.625rem] py-0 ms-1.5 align-middle">ไม่ใช้งาน</span>;
}

/** แถวสินค้า: รหัส · ชื่อ · คงเหลือ · ราคา */
export function ProductOption(item) {
  return (
    <span className="flex items-start justify-between gap-3">
      <span className={`min-w-0 ${item.isActive === false ? 'text-[var(--color-ink-muted)]' : ''}`}>
        <span className="tnum text-xs text-[var(--color-ink-muted)] me-1.5">{item.sku}</span>
        {item.name}
        {item.isActive === false ? <InactiveBadge /> : null}
      </span>
      <span className="shrink-0 text-xs text-end tnum text-[var(--color-ink-muted)]">
        {item.onHand != null ? (
          <span className={item.onHand <= 0 ? 'text-[var(--color-danger)]' : ''}>
            เหลือ {money(item.onHand)} {item.unit}
          </span>
        ) : null}
        {Number(item.salePrice) > 0 ? <span className="block">฿{money(item.salePrice)}</span> : null}
      </span>
    </span>
  );
}

/** แถวคู่ค้า: รหัส · ชื่อ · เบอร์/เลขภาษี */
export function PartnerOption(item) {
  return (
    <span className={`block ${item.isActive === false ? 'text-[var(--color-ink-muted)]' : ''}`}>
      <span className="tnum text-xs text-[var(--color-ink-muted)] me-1.5">{item.code}</span>
      {item.name}
      {item.isActive === false ? <InactiveBadge /> : null}
      {item.phone || item.taxId ? (
        <span className="block text-xs text-[var(--color-ink-muted)] tnum">
          {[item.phone, item.taxId ? `เลขภาษี ${item.taxId}` : null].filter(Boolean).join(' · ')}
        </span>
      ) : null}
    </span>
  );
}
