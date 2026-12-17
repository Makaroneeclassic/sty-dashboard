'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import JsBarcode from 'jsbarcode';
import { LoaderCircle, Minus, Plus, Printer, ScanBarcode, Search, Trash2 } from 'lucide-react';
import useBarcodeScanner from '@/components/useBarcodeScanner';
import CameraScanButton from '@/components/CameraScanButton';
import { printHtml, escapeHtml } from '@/components/printFrame';
import { Field, apiJson } from '@/components/ShopKit';

/**
 * พิมพ์ฉลากบาร์โค้ด (Code 128) สำหรับเครื่อง TSC TTP-244 Pro
 *
 * ขนาดสติ๊กเกอร์ตั้งได้และจำไว้ในเบราว์เซอร์ของเครื่องนั้น (localStorage) — ขนาดผูกกับม้วนที่ใส่
 * ในเครื่องพิมพ์ตัวนั้น ไม่ใช่ค่าของทั้งบริษัท
 *
 * หนึ่ง "หน้า" ตอนพิมพ์ = หนึ่งแถวของม้วน (1–4 ดวงเรียงกัน) ในไดรเวอร์ TSC ให้ตั้งขนาดกระดาษ
 * ตรงกับค่าที่หน้านี้บอก แล้วตั้งระยะขอบเป็น 0
 */

const STORAGE_KEY = 'sty.labelSettings.v1';
const DEFAULTS = {
  widthMm: 40,
  heightMm: 30,
  columns: 1,
  gapMm: 2,
  barHeightMm: 10,
  showName: true,
  showPrice: true,
  showCode: true,
  fontPt: 8,
};
const PRESETS = [
  // ม้วนของร้าน: กระดาษกว้าง 10 ซม. สูง 5 ซม. แบ่งซ้าย-ขวาเป็น 2 ดวง (ดวงละ ~49 มม. ร่องกลาง ~2 มม.)
  { label: '100×50 มม. แบ่ง 2 ดวง ซ้าย-ขวา', widthMm: 49, heightMm: 50, columns: 2, gapMm: 2, barHeightMm: 14, fontPt: 9 },
  { label: '40×30 มม.', widthMm: 40, heightMm: 30, columns: 1 },
  { label: '50×30 มม.', widthMm: 50, heightMm: 30, columns: 1 },
  { label: '32×25 มม. × 3 ดวง', widthMm: 32, heightMm: 25, columns: 3 },
  { label: '100×50 มม. ดวงเดียว', widthMm: 100, heightMm: 50, columns: 1, gapMm: 0 },
];

const price = (n) => (Number(n) > 0 ? `฿${Number(n).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}` : '');

/** SVG ของบาร์โค้ด — สร้างใน DOM ชั่วคราวแล้วเอา markup ออกมา */
function barcodeSvg(value, { heightMm }) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  try {
    JsBarcode(svg, value, { format: 'CODE128', displayValue: false, margin: 0, width: 2, height: 100 });
  } catch {
    return '';
  }
  const w = svg.getAttribute('width');
  const h = svg.getAttribute('height');
  svg.setAttribute('viewBox', `0 0 ${parseFloat(w)} ${parseFloat(h)}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.removeAttribute('width');
  svg.removeAttribute('height');
  svg.setAttribute('style', `width:100%;height:${heightMm}mm;display:block`);
  return svg.outerHTML;
}

function labelHtml(item, s) {
  const code = item.barcode || item.sku;
  return `<div class="label">
    ${s.showName ? `<div class="name">${escapeHtml(item.name)}</div>` : ''}
    <div class="bars">${barcodeSvg(code, { heightMm: s.barHeightMm })}</div>
    <div class="foot">${s.showCode ? `<span class="code">${escapeHtml(code)}</span>` : '<span></span>'}${
      s.showPrice ? `<span class="price">${escapeHtml(price(item.salePrice))}</span>` : ''
    }</div>
  </div>`;
}

function labelCss(s) {
  const pageW = s.columns * s.widthMm + (s.columns - 1) * s.gapMm;
  return `@page{size:${pageW}mm ${s.heightMm}mm;margin:0}
.row{display:flex;gap:${s.gapMm}mm;width:${pageW}mm;height:${s.heightMm}mm;page-break-after:always;break-after:page;overflow:hidden}
.row:last-child{page-break-after:auto;break-after:auto}
.label{width:${s.widthMm}mm;height:${s.heightMm}mm;padding:1.2mm 1.5mm;display:flex;flex-direction:column;justify-content:space-between;overflow:hidden}
.name{font-size:${s.fontPt}pt;line-height:1.15;max-height:2.3em;overflow:hidden;font-weight:600}
.bars{flex:none}
.foot{display:flex;justify-content:space-between;align-items:baseline;font-size:${s.fontPt}pt;line-height:1}
.code{font-family:ui-monospace,Consolas,monospace;letter-spacing:.02em}
.price{font-weight:700;font-size:${s.fontPt + 3}pt}`;
}

export default function LabelStudio({ initialAddId }) {
  const [settings, setSettings] = useState(DEFAULTS);
  const [queue, setQueue] = useState([]); // { id, sku, name, salePrice, barcode, qty }
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState(false);
  const scanRef = useRef(null);
  // ตัวอย่างสร้างด้วย DOM (JsBarcode) — ทำหลัง mount เท่านั้น ไม่งั้น HTML ฝั่งเซิร์ฟเวอร์กับเบราว์เซอร์ไม่ตรงกัน
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // ค่าที่จำไว้ของเครื่องนี้
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (saved) setSettings({ ...DEFAULTS, ...saved });
    } catch {
      /* ค่าที่เก็บไว้เสีย — ใช้ค่าเริ่มต้น */
    }
  }, []);
  const update = (patch) =>
    setSettings((s) => {
      const next = { ...s, ...patch };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });

  const addItem = (item, qty = 1) => {
    const barcode = item.barcodes?.find((b) => b.barcode)?.barcode ?? item.sku;
    setQueue((q) => {
      const found = q.find((x) => x.id === item.id);
      if (found) return q.map((x) => (x.id === item.id ? { ...x, qty: x.qty + qty } : x));
      return [...q, { id: item.id, sku: item.sku, name: item.name, salePrice: item.salePrice, barcode, qty }];
    });
  };

  // เปิดมาจากปุ่ม "พิมพ์ฉลาก" ในหน้าสินค้า
  useEffect(() => {
    if (!initialAddId) return;
    fetch(`/api/products/${initialAddId}`)
      .then(apiJson)
      .then((d) => addItem(d.item))
      .catch((err) => toast.error(err.message));
  }, [initialAddId]);

  async function lookup(code) {
    setBusy(true);
    try {
      const res = await fetch(`/api/products/lookup?code=${encodeURIComponent(code)}`);
      if (res.status === 404) {
        toast.error(`ไม่พบสินค้ารหัส ${code}`);
        return;
      }
      const d = await apiJson(res);
      addItem(d.item);
      if (scanRef.current) scanRef.current.value = '';
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }
  useBarcodeScanner({ onScan: lookup, inputRef: scanRef });

  // ค้นด้วยชื่อ
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return undefined;
    }
    const t = setTimeout(() => {
      fetch(`/api/products?q=${encodeURIComponent(q)}`)
        .then(apiJson)
        .then((d) => setResults(d.items.slice(0, 8)))
        .catch(() => setResults([]));
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const total = queue.reduce((n, x) => n + x.qty, 0);
  const pageW = settings.columns * settings.widthMm + (settings.columns - 1) * settings.gapMm;

  function print() {
    const labels = queue.flatMap((x) => Array.from({ length: x.qty }, () => x));
    if (!labels.length) return;
    const rows = [];
    for (let i = 0; i < labels.length; i += settings.columns) rows.push(labels.slice(i, i + settings.columns));
    printHtml({
      title: 'ฉลากบาร์โค้ด',
      css: labelCss(settings),
      body: rows.map((r) => `<div class="row">${r.map((it) => labelHtml(it, settings)).join('')}</div>`).join(''),
    });
  }

  // ตัวอย่างบนจอใช้ HTML ชุดเดียวกับที่พิมพ์จริง
  const preview = useMemo(() => {
    if (!mounted) return '';
    const sample = queue[0] ?? { sku: 'PRTSP69273', name: 'ตัวอย่างชื่อสินค้า ข้องอเกลียวใน PPR 20X1/2"', salePrice: 35 };
    return `<style>${labelCss(settings).replace(/@page[^}]*}/, '')}</style><div class="row" style="outline:1px dashed #999">${Array.from(
      { length: settings.columns },
      () => labelHtml(sample, settings)
    ).join('')}</div>`;
  }, [settings, queue, mounted]);

  const num = (k, min, max) => (e) => {
    const v = Number(e.target.value);
    if (Number.isFinite(v)) update({ [k]: Math.min(max, Math.max(min, v)) });
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <div className="space-y-4">
        <div className="card">
          <div className="card-body space-y-3">
            <div className="flex items-center gap-2">
              <ScanBarcode size={18} className="text-[var(--color-brand)]" />
              <input
                ref={scanRef}
                className="input h-10 flex-1 tnum"
                placeholder="ยิงบาร์โค้ดสินค้าเพื่อเพิ่มเข้าคิว (ยิงซ้ำ = เพิ่มจำนวน)"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                    e.preventDefault();
                    lookup(e.currentTarget.value.trim());
                  }
                }}
              />
              <CameraScanButton onDetect={lookup} continuous className="btn btn-secondary h-10 px-3" title="สแกนด้วยกล้อง" />
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
            </div>
            <div className="relative">
              <Search size={14} className="absolute start-2.5 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
              <input className="input h-9 ps-8 w-full" placeholder="หรือค้นด้วยชื่อสินค้า" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            {results.length ? (
              <ul className="divide-y divide-[var(--color-line)] rounded-lg border border-[var(--color-line)]">
                {results.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      className="w-full text-start px-3 py-2 hover:bg-[var(--color-surface-muted)] text-sm"
                      onClick={() => {
                        addItem(r);
                        setQuery('');
                      }}
                    >
                      <span className="tnum text-xs text-[var(--color-ink-muted)] me-2">{r.sku}</span>
                      {r.name}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>

        <div className="card">
          <div className="card-header flex items-center justify-between gap-2">
            <h3 className="card-title">คิวพิมพ์ ({total.toLocaleString('th-TH')} ดวง)</h3>
            <div className="flex gap-2">
              {queue.length ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setQueue([])}>
                  ล้างคิว
                </button>
              ) : null}
              <button type="button" className="btn btn-primary btn-sm" onClick={print} disabled={!total}>
                <Printer size={14} /> พิมพ์ฉลาก
              </button>
            </div>
          </div>
          {queue.length === 0 ? (
            <div className="card-body text-sm text-[var(--color-ink-muted)]">ยังไม่มีสินค้าในคิว — ยิงบาร์โค้ดหรือค้นชื่อด้านบน</div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>สินค้า</th>
                    <th>บาร์โค้ด</th>
                    <th className="text-end">ราคา</th>
                    <th className="text-center">จำนวนดวง</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {queue.map((x) => (
                    <tr key={x.id}>
                      <td>{x.name}</td>
                      <td className="tnum text-xs">{x.barcode}</td>
                      <td className="text-end tnum">{price(x.salePrice) || '—'}</td>
                      <td>
                        <div className="flex items-center justify-center gap-1">
                          <button type="button" className="btn btn-ghost btn-sm px-1.5" onClick={() => setQueue((q) => q.map((y) => (y.id === x.id ? { ...y, qty: Math.max(1, y.qty - 1) } : y)))} aria-label="ลด">
                            <Minus size={12} />
                          </button>
                          <input
                            type="number"
                            min="1"
                            max="999"
                            className="input h-8 w-16 text-center tnum"
                            value={x.qty}
                            onChange={(e) => {
                              const v = Math.min(999, Math.max(1, Number(e.target.value) || 1));
                              setQueue((q) => q.map((y) => (y.id === x.id ? { ...y, qty: v } : y)));
                            }}
                          />
                          <button type="button" className="btn btn-ghost btn-sm px-1.5" onClick={() => setQueue((q) => q.map((y) => (y.id === x.id ? { ...y, qty: y.qty + 1 } : y)))} aria-label="เพิ่ม">
                            <Plus size={12} />
                          </button>
                        </div>
                      </td>
                      <td className="text-end">
                        <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setQueue((q) => q.filter((y) => y.id !== x.id))} aria-label="เอาออก">
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-4">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">ขนาดสติ๊กเกอร์</h3>
          </div>
          <div className="card-body space-y-3">
            <div className="flex flex-wrap gap-1">
              {PRESETS.map((p) => (
                <button key={p.label} type="button" className="btn btn-ghost btn-sm border border-[var(--color-line)]" onClick={() => update(p)}>
                  {p.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="กว้าง (มม.)">
                <input type="number" min="15" max="104" className="input tnum" value={settings.widthMm} onChange={num('widthMm', 15, 104)} />
              </Field>
              <Field label="สูง (มม.)">
                <input type="number" min="10" max="150" className="input tnum" value={settings.heightMm} onChange={num('heightMm', 10, 150)} />
              </Field>
              <Field label="ดวงต่อแถว">
                <input type="number" min="1" max="4" className="input tnum" value={settings.columns} onChange={num('columns', 1, 4)} />
              </Field>
              <Field label="ระยะห่างระหว่างดวง (มม.)">
                <input type="number" min="0" max="10" step="0.5" className="input tnum" value={settings.gapMm} onChange={num('gapMm', 0, 10)} />
              </Field>
              <Field label="ความสูงแท่งบาร์โค้ด (มม.)">
                <input type="number" min="4" max="60" className="input tnum" value={settings.barHeightMm} onChange={num('barHeightMm', 4, 60)} />
              </Field>
              <Field label="ขนาดตัวอักษร (pt)">
                <input type="number" min="5" max="16" className="input tnum" value={settings.fontPt} onChange={num('fontPt', 5, 16)} />
              </Field>
            </div>
            <div className="flex flex-wrap gap-4 text-sm">
              {[['showName', 'ชื่อสินค้า'], ['showCode', 'ตัวเลขรหัส'], ['showPrice', 'ราคา']].map(([k, label]) => (
                <label key={k} className="flex items-center gap-1.5">
                  <input type="checkbox" checked={settings[k]} onChange={(e) => update({ [k]: e.target.checked })} /> {label}
                </label>
              ))}
            </div>
            <p className="text-xs text-[var(--color-ink-muted)]">
              ในไดรเวอร์ TSC ตั้งขนาดกระดาษเป็น <b className="tnum">{pageW} × {settings.heightMm} มม.</b> ระยะขอบ 0 และตอนสั่งพิมพ์เลือกสเกล 100%
              ค่านี้จำไว้ในเครื่องนี้
            </p>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">ตัวอย่าง</h3>
          </div>
          <div className="card-body overflow-x-auto bg-white">
            {/* เนื้อหาสร้างจากข้อมูลสินค้าที่ผ่าน escapeHtml แล้ว */}
            <div className="text-black" style={{ fontFamily: 'Sarabun, "Noto Sans Thai", Tahoma, sans-serif' }} dangerouslySetInnerHTML={{ __html: preview }} />
          </div>
        </div>
      </div>
    </div>
  );
}
