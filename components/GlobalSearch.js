'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LoaderCircle, Search, X } from 'lucide-react';

/**
 * ค้นหารวมทั้งระบบ — เอกสาร ลูกค้า พนักงาน ของในคลัง งานรถตู้ ออเดอร์ โครงการ
 *
 * เปิดด้วย Ctrl/⌘+K หรือกดที่ช่องค้นหา · ปิดด้วย Esc
 * ผลลัพธ์เรียงเป็นกลุ่มตามโมดูล เพราะคนค้นหามักรู้อยู่แล้วว่ากำลังหาของประเภทไหน
 * การเรียงรวมกันตามคะแนนความเกี่ยวข้องจะทำให้ต้องอ่านทุกบรรทัดก่อนเจอ
 *
 * หน่วงคำค้น 250 มิลลิวินาที — พิมพ์เร็ว ๆ ไม่ควรยิงคำขอทุกตัวอักษร
 */
export default function GlobalSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [groups, setGroups] = useState([]);
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef(null);

  const flat = groups.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })));

  // เปิด/ปิดด้วยคีย์ลัด
  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 30);
    else {
      setQuery('');
      setGroups([]);
      setCursor(0);
    }
  }, [open]);

  useEffect(() => {
    if (query.trim().length < 2) {
      setGroups([]);
      return undefined;
    }
    let cancelled = false;
    setBusy(true);
    const timer = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(query.trim())}`)
        .then((r) => r.json())
        .then((d) => {
          if (cancelled) return;
          setGroups(d.groups ?? []);
          setCursor(0);
        })
        .catch(() => {})
        .finally(() => !cancelled && setBusy(false));
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      setBusy(false);
    };
  }, [query]);

  const go = useCallback(
    (href) => {
      setOpen(false);
      router.push(href);
    },
    [router]
  );

  function onKeyDown(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, flat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(0, c - 1));
    } else if (e.key === 'Enter' && flat[cursor]) {
      e.preventDefault();
      go(flat[cursor].href);
    }
  }

  let index = -1;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="hidden sm:flex items-center gap-2 h-9 px-3 rounded-lg border border-[var(--color-line)]
                   text-sm text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-muted)] w-56"
      >
        <Search size={15} />
        <span className="flex-1 text-start">ค้นหาทั้งระบบ</span>
        <kbd className="text-[0.625rem] px-1 py-0.5 rounded border border-[var(--color-line)]">Ctrl K</kbd>
      </button>

      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn btn-ghost btn-sm px-2 sm:hidden"
        aria-label="ค้นหา"
      >
        <Search size={17} />
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-start justify-center p-4 pt-[10vh]"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-[var(--color-surface)] shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-4 border-b border-[var(--color-line)]">
              <Search size={17} className="text-[var(--color-ink-muted)] shrink-0" />
              <input
                ref={inputRef}
                className="flex-1 h-12 bg-transparent outline-none text-sm"
                placeholder="เลขที่เอกสาร · ชื่อลูกค้า · เบอร์โทร · ชื่อพนักงาน · SKU"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKeyDown}
              />
              {busy ? <LoaderCircle size={15} className="animate-spin text-[var(--color-ink-muted)]" /> : null}
              <button
                type="button"
                className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                onClick={() => setOpen(false)}
                aria-label="ปิด"
              >
                <X size={16} />
              </button>
            </div>

            <div className="max-h-[60dvh] overflow-y-auto">
              {query.trim().length < 2 ? (
                <p className="p-6 text-center text-sm text-[var(--color-ink-muted)]">
                  พิมพ์อย่างน้อย 2 ตัวอักษร — ค้นได้ทั้งเลขที่เอกสาร ชื่อลูกค้า เบอร์โทร
                  ชื่อพนักงาน รหัสสินค้า และชื่อโครงการ
                </p>
              ) : groups.length === 0 ? (
                <p className="p-6 text-center text-sm text-[var(--color-ink-muted)]">
                  {busy ? 'กำลังค้นหา…' : `ไม่พบ "${query}" ในข้อมูลที่คุณมีสิทธิ์ดู`}
                </p>
              ) : (
                groups.map((group) => (
                  <div key={group.key} className="py-1">
                    <p className="px-4 py-1.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--color-ink-muted)]">
                      {group.label}
                    </p>
                    {group.items.map((item) => {
                      index += 1;
                      const active = index === cursor;
                      return (
                        <button
                          key={`${group.key}-${item.href}-${item.label}`}
                          type="button"
                          onClick={() => go(item.href)}
                          className={`w-full text-start px-4 py-2 flex items-baseline gap-3 ${
                            active ? 'bg-[var(--color-surface-muted)]' : 'hover:bg-[var(--color-surface-muted)]'
                          }`}
                        >
                          <span className="flex-1 min-w-0 truncate text-sm">{item.label}</span>
                          <span className="shrink-0 text-xs text-[var(--color-ink-muted)] tnum">{item.sub}</span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>

            <div className="px-4 py-2 border-t border-[var(--color-line)] text-[0.6875rem] text-[var(--color-ink-muted)] flex gap-4">
              <span>↑↓ เลื่อน</span>
              <span>Enter เปิด</span>
              <span>Esc ปิด</span>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
