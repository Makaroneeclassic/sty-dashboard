'use client';

/**
 * ตั้งค่าเครื่องพิมพ์สลิปของ "เครื่องนี้" — ผ่านหน้าต่าง Print (ค่าเริ่มต้น) หรือส่งตรงผ่าน QZ Tray
 * ค่าจำไว้ในเบราว์เซอร์ของเครื่องนั้นเครื่องเดียว (components/slipPrinter.js)
 */

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { LoaderCircle, Printer, RefreshCw, Settings2, X } from 'lucide-react';
import { RECEIPT_CSS } from '@/lib/pos';
import { SLIP_DOC_TYPES, getSlipSettings, listPrinters, printSlipDirect, saveSlipSettings } from './slipPrinter';

const testBody = () => `<div style="text-align:center"><div style="font-size:20px;font-weight:700">ทดสอบพิมพ์สลิป</div>
<div>พิมพ์ตรงผ่าน QZ Tray</div><div>ภาษาไทย ก ข ค ง ๑๒๓ — ABC 123</div>
<div style="margin-top:6px">${new Date().toLocaleString('th-TH')}</div></div>`;

export default function SlipPrinterSettings({ className = 'btn btn-secondary h-11 px-3' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} title="ตั้งค่าเครื่องพิมพ์สลิป (เครื่องนี้)" onClick={() => setOpen(true)}>
        <Settings2 size={18} />
      </button>
      {open ? <Dialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function Dialog({ onClose }) {
  const [s, setS] = useState(getSlipSettings);
  const [printers, setPrinters] = useState(null);
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);

  async function loadPrinters() {
    setLoading(true);
    try {
      setPrinters(await listPrinters());
    } catch (err) {
      setPrinters(null);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (s.mode === 'direct') loadPrinters();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.mode]);

  const set = (patch) => setS((x) => ({ ...x, ...patch }));

  async function test() {
    setTesting(true);
    try {
      await printSlipDirect({ css: RECEIPT_CSS, body: testBody() }, s);
      toast.success('ส่งงานทดสอบแล้ว');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setTesting(false);
    }
  }

  function save() {
    if (s.mode === 'direct' && !s.printer) return toast.error('เลือกเครื่องพิมพ์ก่อน');
    saveSlipSettings(s);
    toast.success('บันทึกแล้ว — ใช้กับเครื่องนี้เครื่องเดียว');
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl text-start">
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)]">
          <h3 className="font-semibold flex items-center gap-2">
            <Printer size={16} /> เครื่องพิมพ์สลิป (เฉพาะเครื่องนี้)
          </h3>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>
        <div className="p-5 space-y-4 text-sm">
          <div className="space-y-1.5">
            <span className="label">พิมพ์เป็นสลิป 80 มม. เฉพาะบิลชนิด</span>
            {Object.entries(SLIP_DOC_TYPES).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={s.slipTypes.includes(key)}
                  onChange={(e) =>
                    set({ slipTypes: e.target.checked ? [...s.slipTypes, key] : s.slipTypes.filter((t) => t !== key) })
                  }
                />
                {label}
              </label>
            ))}
            <p className="text-xs text-[var(--color-ink-muted)]">ชนิดที่ไม่ได้ติ๊ก พิมพ์เป็นเอกสาร A4 ผ่านหน้าต่าง Print (เลือกเครื่อง A4)</p>
          </div>

          <span className="label block pt-1">วิธีส่งสลิปไปเครื่องพิมพ์</span>
          <label className="flex items-start gap-2">
            <input type="radio" className="mt-1" checked={s.mode === 'browser'} onChange={() => set({ mode: 'browser' })} />
            <span>
              <b>หน้าต่าง Print ของเบราว์เซอร์</b> (ค่าเริ่มต้น)
              <span className="block text-xs text-[var(--color-ink-muted)]">เลือกเครื่องพิมพ์เองทุกครั้งในหน้าต่าง Print</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" className="mt-1" checked={s.mode === 'direct'} onChange={() => set({ mode: 'direct' })} />
            <span>
              <b>ส่งตรงถึงเครื่องพิมพ์ (QZ Tray)</b>
              <span className="block text-xs text-[var(--color-ink-muted)]">
                สำหรับเครื่องที่พิมพ์ผ่านเบราว์เซอร์แล้วได้กระดาษเปล่า — ต้องลงโปรแกรม QZ Tray ในเครื่องนี้และเปิดทิ้งไว้ · กดพิมพ์แล้วออกทันที ไม่มีหน้าต่าง Print
              </span>
            </span>
          </label>

          {s.mode === 'direct' ? (
            <div className="space-y-3 rounded-xl border border-[var(--color-line)] p-3">
              <div>
                <span className="label">เครื่องพิมพ์</span>
                <div className="flex gap-2">
                  <select className="input flex-1" value={s.printer} onChange={(e) => set({ printer: e.target.value })}>
                    <option value="">— เลือก —</option>
                    {s.printer && !(printers ?? []).includes(s.printer) ? <option value={s.printer}>{s.printer}</option> : null}
                    {(printers ?? []).map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="btn btn-secondary px-3" onClick={loadPrinters} disabled={loading} title="โหลดรายชื่อใหม่">
                    {loading ? <LoaderCircle size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                  </button>
                </div>
              </div>
              <label className="block">
                <span className="label">ความกว้างหัวพิมพ์ (จุด)</span>
                <select className="input" value={s.widthDots} onChange={(e) => set({ widthDots: Number(e.target.value) })}>
                  <option value={576}>576 — กระดาษ 80 มม. (ปกติ)</option>
                  <option value={512}>512 — 80 มม. รุ่นพิมพ์แคบ (ถ้าขอบขวาขาด)</option>
                  <option value={384}>384 — กระดาษ 58 มม.</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={s.cut} onChange={(e) => set({ cut: e.target.checked })} /> ตัดกระดาษอัตโนมัติ
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={s.drawer} onChange={(e) => set({ drawer: e.target.checked })} /> เปิดลิ้นชักเงินทุกครั้งที่พิมพ์
              </label>
              <button type="button" className="btn btn-secondary btn-sm" onClick={test} disabled={testing || !s.printer}>
                {testing ? <LoaderCircle size={14} className="animate-spin" /> : <Printer size={14} />} ทดสอบพิมพ์
              </button>
            </div>
          ) : null}
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)]">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            บันทึก
          </button>
        </div>
      </div>
    </div>
  );
}
