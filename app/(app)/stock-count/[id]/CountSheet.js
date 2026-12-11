'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { ArrowLeft, CircleCheckBig, LoaderCircle, Minus, Plus, ScanBarcode, Search, Trash2, X } from 'lucide-react';
import useBarcodeScanner from '@/components/useBarcodeScanner';
import CameraScanButton from '@/components/CameraScanButton';
import { apiJson } from '@/components/ShopKit';
import { COUNT_STATUS } from '../StockCountList';

/**
 * แผ่นนับสต็อก — สองโหมด:
 *   • สแกนแล้วกรอกจำนวน — สแกนแล้วขึ้นสินค้า พิมพ์จำนวนแล้วกด เพิ่ม / ลด / ตั้งยอด
 *     (นับเป็นลัง · นับของกองใหญ่ · แก้ที่นับเกิน) กล้องปิดหลังสแกนแต่ละชิ้นให้กรอกได้
 *   • ยิงแล้วบวกทันที — ยิง 1 ครั้ง = +1 (หรือ +จำนวนต่อการยิงที่ตั้งไว้) กล้องสแกนต่อเนื่อง
 *
 * หลายเครื่องยิงรอบเดียวกันได้ หน้านี้ดึงยอดล่าสุดทุก 10 วินาทีเพื่อให้เห็นของคนอื่น
 * จำนวนแก้ทับได้ในตาราง (เช่น นับเป็นลังแล้วพิมพ์รวมเอง)
 */
const fmt = (n) => Number(n ?? 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });

export default function CountSheet({ initial, canManage }) {
  const router = useRouter();
  const [count, setCount] = useState(initial);
  const [step, setStep] = useState('');
  const [last, setLast] = useState(null);
  /** 'ask' = สแกนแล้วกรอกจำนวน · 'auto' = ยิงแล้วบวกทันที — จำไว้ในเครื่อง */
  const [mode, setMode] = useState('ask');
  const [picked, setPicked] = useState(null); // สินค้าที่เพิ่งสแกนในโหมด ask
  const [qty, setQtyInput] = useState('');
  const qtyRef = useRef(null);
  useEffect(() => {
    const saved = window.localStorage.getItem('stockCountMode');
    if (saved === 'auto' || saved === 'ask') setMode(saved);
  }, []);
  const chooseMode = (m) => {
    setMode(m);
    setPicked(null);
    window.localStorage.setItem('stockCountMode', m);
  };
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const scanRef = useRef(null);
  const open = count.status === 'open';

  const reload = useCallback(async () => {
    try {
      const d = await apiJson(await fetch(`/api/stock-counts/${count.id}`));
      setCount(d.count);
    } catch {
      /* เน็ตสะดุด — รอบถัดไปค่อยดึงใหม่ */
    }
  }, [count.id]);

  useEffect(() => {
    if (!open) return undefined;
    const t = setInterval(reload, 10_000);
    return () => clearInterval(t);
  }, [open, reload]);

  const upsertLine = (line) =>
    setCount((c) => ({ ...c, lines: [line, ...c.lines.filter((l) => l.itemId !== line.itemId)] }));

  async function scan(code) {
    const text = String(code ?? '').trim();
    if (!text || !open) return;
    if (mode === 'ask') return peek(text);
    try {
      const d = await apiJson(
        await fetch(`/api/stock-counts/${count.id}/lines`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: text, qty: step || undefined }),
        })
      );
      upsertLine(d.line);
      setLast({ ...d.line, added: d.added });
      if (scanRef.current) scanRef.current.value = '';
    } catch (err) {
      toast.error(err.message);
    }
  }
  useBarcodeScanner({ onScan: scan, inputRef: scanRef, enabled: open });

  /** โหมดกรอกจำนวน: หาสินค้าก่อน ยังไม่บวก */
  async function peek(text) {
    try {
      const d = await apiJson(
        await fetch(`/api/stock-counts/${count.id}/lines`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: text, peek: true }),
        })
      );
      setPicked({ ...d.item, countedQty: d.countedQty });
      setQtyInput('');
      if (scanRef.current) scanRef.current.value = '';
      setTimeout(() => qtyRef.current?.focus(), 50);
    } catch (err) {
      toast.error(err.message);
    }
  }

  /** เพิ่ม (+) / ลด (−) / ตั้งยอด (=) ให้สินค้าที่สแกนไว้ */
  async function apply(kind) {
    if (!picked) return;
    const n = Number(qty);
    if (!Number.isFinite(n) || n < 0 || (kind !== 'set' && n === 0) || String(qty).trim() === '') {
      toast.error(kind === 'set' ? 'กรอกจำนวนที่นับได้' : 'กรอกจำนวนที่จะเพิ่ม/ลด');
      qtyRef.current?.focus();
      return;
    }
    try {
      const body = kind === 'set' ? { itemId: picked.id, set: n } : { itemId: picked.id, add: kind === 'sub' ? -n : n };
      const d = await apiJson(
        await fetch(`/api/stock-counts/${count.id}/lines`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      );
      upsertLine(d.line);
      setPicked((p) => ({ ...p, countedQty: Number(d.line.countedQty) }));
      setLast({ ...d.line, added: kind === 'set' ? null : kind === 'sub' ? -n : n });
      setQtyInput('');
      toast.success(`${picked.name}: นับได้ ${fmt(d.line.countedQty)} ${picked.unit ?? ''}`);
      scanRef.current?.focus();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function setQty(line, value) {
    const v = Number(value);
    if (!Number.isFinite(v) || v < 0 || v === Number(line.countedQty)) return;
    try {
      const d = await apiJson(
        await fetch(`/api/stock-counts/${count.id}/lines`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ itemId: line.itemId, set: v }),
        })
      );
      upsertLine(d.line);
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function remove(line) {
    try {
      await apiJson(await fetch(`/api/stock-counts/${count.id}/lines?itemId=${line.itemId}`, { method: 'DELETE' }));
      setCount((c) => ({ ...c, lines: c.lines.filter((l) => l.itemId !== line.itemId) }));
    } catch (err) {
      toast.error(err.message);
    }
  }

  const lines = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? count.lines.filter((l) => `${l.item.sku} ${l.item.name}`.toLowerCase().includes(q)) : count.lines;
  }, [count.lines, filter]);

  const totals = useMemo(() => {
    let units = 0;
    let diffItems = 0;
    for (const l of count.lines) {
      units += Number(l.countedQty);
      const base = open ? Number(l.item.quantity) : Number(l.systemQty ?? 0);
      if (Number(l.countedQty) !== base) diffItems += 1;
    }
    return { units, diffItems };
  }, [count.lines, open]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Link href="/stock-count" className="btn btn-ghost btn-sm px-2" aria-label="กลับ">
            <ArrowLeft size={16} />
          </Link>
          <h1 className="text-xl font-semibold truncate">{count.name}</h1>
          <span className={`badge ${COUNT_STATUS[count.status]?.tone}`}>{COUNT_STATUS[count.status]?.label}</span>
        </div>
        <div className="text-sm text-[var(--color-ink-muted)] tnum">
          {count.lines.length.toLocaleString('th-TH')} รายการ · รวม {fmt(totals.units)} หน่วย · ต่างจากระบบ {totals.diffItems} รายการ
        </div>
      </div>

      {open ? (
        <div className="card">
          <div className="card-body space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <ScanBarcode size={20} className="text-[var(--color-brand)] shrink-0" />
              <input
                ref={scanRef}
                autoFocus
                className="input h-11 flex-1 min-w-[12rem] text-lg tnum"
                placeholder="ยิงบาร์โค้ดสินค้าที่นับ"
                autoComplete="off"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                    e.preventDefault();
                    scan(e.currentTarget.value);
                  }
                }}
              />
              <CameraScanButton onDetect={scan} continuous={mode === 'auto'} className="btn btn-secondary h-11 px-3" title="สแกนด้วยกล้อง" />
              {mode === 'auto' ? (
              <label className="flex items-center gap-1.5 text-sm">
                ยิงครั้งละ
                <input
                  type="number"
                  min="0"
                  step="any"
                  className="input h-10 w-20 text-center tnum"
                  placeholder="1"
                  value={step}
                  onChange={(e) => setStep(e.target.value)}
                />
              </label>
              ) : null}
            </div>

            <div className="inline-flex rounded-lg border border-[var(--color-line)] p-0.5 text-sm">
              {[
                ['ask', 'สแกนแล้วกรอกจำนวน'],
                ['auto', 'ยิงแล้วบวกทันที'],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`px-3 py-1.5 rounded-md ${mode === key ? 'bg-[var(--color-brand)] text-white' : 'text-[var(--color-ink-soft)]'}`}
                  onClick={() => chooseMode(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            {mode === 'ask' && picked ? (
              <div className="rounded-xl border-2 border-[var(--color-brand)]/40 p-3 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold">{picked.name}</div>
                    <div className="text-xs tnum text-[var(--color-ink-muted)]">
                      {picked.sku} · ในระบบ {fmt(picked.quantity)} {picked.unit}
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="text-xs text-[var(--color-ink-muted)]">นับแล้ว</div>
                    <div className="text-2xl font-bold tnum">
                      {picked.countedQty == null ? '—' : fmt(picked.countedQty)} <span className="text-sm font-normal">{picked.unit}</span>
                    </div>
                  </div>
                  <button type="button" className="btn btn-ghost btn-sm px-1.5" onClick={() => setPicked(null)} aria-label="ปิด">
                    <X size={16} />
                  </button>
                </div>
                <input
                  ref={qtyRef}
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  className="input h-12 w-full text-center text-2xl tnum"
                  placeholder="จำนวน"
                  value={qty}
                  onChange={(e) => setQtyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      apply('add');
                    }
                  }}
                />
                <div className="grid grid-cols-3 gap-2">
                  <button type="button" className="btn btn-primary h-11" onClick={() => apply('add')}>
                    <Plus size={16} /> เพิ่ม
                  </button>
                  <button type="button" className="btn btn-secondary h-11 text-[var(--color-danger)]" onClick={() => apply('sub')}>
                    <Minus size={16} /> ลด
                  </button>
                  <button type="button" className="btn btn-secondary h-11" onClick={() => apply('set')}>
                    = ตั้งยอด
                  </button>
                </div>
                <p className="text-xs text-[var(--color-ink-muted)]">
                  เพิ่ม/ลด = บวกหรือหักจากที่นับไว้ · ตั้งยอด = ใช้ตัวเลขนี้เป็นยอดที่นับได้ทั้งหมด · Enter = เพิ่ม
                </p>
              </div>
            ) : null}
            {last ? (
              <div className="rounded-lg bg-[var(--color-ok-soft)] px-3 py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium truncate">{last.item.name}</div>
                  <div className="text-xs tnum text-[var(--color-ink-muted)]">
                    {last.item.sku} · {last.added == null ? 'ตั้งยอด' : `${last.added > 0 ? '+' : ''}${fmt(last.added)}`}
                  </div>
                </div>
                <div className="text-2xl font-bold tnum whitespace-nowrap">
                  {fmt(last.countedQty)} <span className="text-sm font-normal">{last.item.unit}</span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="card">
        <div className="card-header flex flex-wrap items-center justify-between gap-2">
          <h3 className="card-title">รายการที่นับ</h3>
          <div className="relative w-56">
            <Search size={14} className="absolute start-2.5 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
            <input className="input h-9 ps-8 w-full" placeholder="ค้นในรอบนับ" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>สินค้า</th>
                <th className="text-end w-32">นับได้</th>
                <th className="text-end hidden sm:table-cell">{open ? 'ยอดในระบบ' : 'ยอดก่อนบันทึก'}</th>
                <th className="text-end hidden sm:table-cell">ส่วนต่าง</th>
                {open ? <th className="w-10" /> : null}
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center text-[var(--color-ink-muted)] py-8">
                    {open ? 'ยิงบาร์โค้ดสินค้าเพื่อเริ่มนับ' : 'ไม่มีรายการ'}
                  </td>
                </tr>
              ) : (
                lines.map((l) => {
                  const base = open ? Number(l.item.quantity) : Number(l.systemQty ?? 0);
                  const diff = Number(l.countedQty) - base;
                  return (
                    <tr key={l.itemId}>
                      <td>
                        <div className="font-medium">{l.item.name}</div>
                        <div className="text-xs tnum text-[var(--color-ink-muted)]">{l.item.sku}</div>
                      </td>
                      <td className="text-end">
                        {open ? (
                          <input
                            key={`${l.itemId}-${l.countedQty}`}
                            type="number"
                            min="0"
                            step="any"
                            className="input h-8 w-24 ms-auto text-end tnum"
                            defaultValue={Number(l.countedQty)}
                            onBlur={(e) => setQty(l, e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                          />
                        ) : (
                          <span className="tnum">{fmt(l.countedQty)}</span>
                        )}
                        <div className="text-[10px] text-[var(--color-ink-muted)]">{l.item.unit}</div>
                      </td>
                      <td className="text-end tnum hidden sm:table-cell text-[var(--color-ink-muted)]">{fmt(base)}</td>
                      <td className={`text-end tnum hidden sm:table-cell ${diff === 0 ? 'text-[var(--color-ink-muted)]' : diff > 0 ? 'text-[var(--color-ok)]' : 'text-[var(--color-danger)]'}`}>
                        {diff > 0 ? '+' : ''}
                        {fmt(diff)}
                      </td>
                      {open ? (
                        <td>
                          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => remove(l)} aria-label="เอาออก">
                            <Trash2 size={14} />
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {open && canManage ? (
        <PostPanel
          countId={count.id}
          lineCount={count.lines.length}
          busy={busy}
          setBusy={setBusy}
          onDone={() => {
            router.refresh();
            reload();
          }}
        />
      ) : null}
      {count.status === 'posted' ? (
        <p className="text-sm text-[var(--color-ink-muted)] flex items-center gap-1.5">
          <CircleCheckBig size={14} className="text-[var(--color-ok)]" />
          บันทึกยอดเข้าคลังแล้ว {count.postedAt ? new Date(count.postedAt).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }) : ''}
          {count.zeroUncounted ? ' · สินค้าที่ไม่ได้นับถูกปรับเป็น 0' : ''}
        </p>
      ) : null}
    </div>
  );
}

function PostPanel({ countId, lineCount, busy, setBusy, onDone }) {
  const [zero, setZero] = useState(false);
  const [armed, setArmed] = useState(null); // 'post' | 'cancel'

  async function act(kind) {
    if (armed !== kind) {
      setArmed(kind);
      return;
    }
    setBusy(true);
    try {
      if (kind === 'post') {
        const r = await apiJson(
          await fetch(`/api/stock-counts/${countId}/post`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ zeroUncounted: zero }) })
        );
        toast.success(`บันทึกแล้ว: ปรับยอด ${r.adjusted} รายการ${r.zeroed ? ` · ตั้งเป็น 0 อีก ${r.zeroed} รายการ` : ''}`);
      } else {
        await apiJson(await fetch(`/api/stock-counts/${countId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'cancelled' }) }));
        toast.success('ยกเลิกรอบนับแล้ว');
      }
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
      setArmed(null);
    }
  }

  return (
    <div className="card">
      <div className="card-body space-y-3">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={zero} onChange={(e) => setZero(e.target.checked)} />
          <span>
            <b>นับทั้งร้าน</b> — สินค้าที่ไม่ได้ยิงในรอบนี้ให้ถือว่าไม่มีของ (ปรับเป็น 0)
            <br />
            <span className="text-xs text-[var(--color-ink-muted)]">ติ๊กตอนนับยอดยกมาครั้งแรก · ไม่ติ๊กถ้านับแค่บางชั้น/บางกลุ่ม</span>
          </span>
        </label>
        <div className="flex flex-wrap justify-between gap-2">
          <button type="button" className={`btn btn-sm ${armed === 'cancel' ? 'btn-danger' : 'btn-ghost'}`} onClick={() => act('cancel')} disabled={busy}>
            {armed === 'cancel' ? 'กดอีกครั้งเพื่อยกเลิกรอบนับ' : 'ยกเลิกรอบนับ'}
          </button>
          <button type="button" className={`btn ${armed === 'post' ? 'btn-danger' : 'btn-primary'}`} onClick={() => act('post')} disabled={busy || (!lineCount && !zero)}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <CircleCheckBig size={16} />}
            {armed === 'post' ? 'ยืนยัน: ปรับยอดคลังตามที่นับ' : 'บันทึกยอดเข้าคลัง'}
          </button>
        </div>
        <p className="text-xs text-[var(--color-ink-muted)]">
          ระบบอ่านยอดในคลังตอนกดบันทึก — ถ้ามีการขายระหว่างนับ ให้นับช่วงร้านปิด หรือกดบันทึกทันทีที่นับเสร็จ บันทึกแล้วแก้ไม่ได้ (ปรับใหม่ด้วยรอบนับถัดไป)
        </p>
      </div>
    </div>
  );
}
