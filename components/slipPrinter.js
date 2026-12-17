'use client';

/**
 * พิมพ์สลิป 80 มม. — สองทาง เลือกได้ทีละเครื่อง (จำไว้ใน localStorage ของเครื่องนั้น)
 *
 *   browser — หน้าต่าง Print ของเบราว์เซอร์ (printFrame.js) ค่าเริ่มต้นของทุกเครื่อง
 *   direct  — ส่งตรงถึงเครื่องพิมพ์ผ่านโปรแกรม QZ Tray ที่ลงไว้ในเครื่องหน้าร้าน
 *
 * ทำไมต้องมีทาง direct: ไดรเวอร์เครื่องสลิปราคาถูกหลายรุ่น (เช่น "80mm Series Printer")
 * รับงานภาพจากเบราว์เซอร์ไม่ได้ — กระดาษเลื่อนออกมาเปล่า ๆ แล้วตัด ทั้งที่หน้าทดสอบของ
 * Windows พิมพ์ออก ทาง direct จึงวาดสลิปเป็นภาพขาวดำเอง แล้วส่งเป็นคำสั่ง ESC/POS แบบ RAW
 * ไม่ผ่านการวาดของไดรเวอร์เลย (ภาษาไทย/QR ออกเหมือนตัวอย่างทุกอย่าง ไม่ขึ้นกับฟอนต์ในเครื่องพิมพ์)
 *
 * ความปลอดภัยของ QZ Tray: ถ้าเซิร์ฟเวอร์ตั้ง QZ_CERT_B64 + QZ_KEY_B64 ไว้ ทุกคำสั่งจะเซ็นด้วยคีย์
 * ของเรา (/api/pos/qz) และเครื่องที่วาง override.crt ไว้จะไม่ถามอีก — ไม่ตั้งก็ใช้ได้ แต่ QZ Tray
 * จะถาม "Allow" ทุกครั้งที่เปิดหน้า
 */

import { printHtml } from './printFrame';

const KEY = 'sty.slipPrinter.v1';
/**
 * slipTypes — ชนิดบิลที่พิมพ์เป็นสลิป 80 มม. ที่เหลือพิมพ์เป็นเอกสาร A4 (หน้าต่าง Print ปกติ)
 * ค่าเริ่มต้น: ใบเสร็จเงินสดอย่างเดียว (ตามที่ร้านใช้ — เครื่องสลิปไว้ออกบิลเงินสด)
 */
export const SLIP_DOC_TYPES = {
  receipt: 'ใบเสร็จ (เงินสด)',
  receipt_tax_invoice: 'ใบกำกับภาษี (เงินสด)',
  invoice: 'ขายเชื่อ',
  tax_invoice: 'ขายเชื่อ + ใบกำกับภาษี',
  credit_note: 'ใบลดหนี้ (รับคืน)',
};
export const SLIP_DEFAULTS = { mode: 'browser', printer: '', cut: true, drawer: false, widthDots: 576, slipTypes: ['receipt'] };

/** บิลชนิดนี้พิมพ์เป็นสลิปไหม (ไม่ใช่ → A4) */
export function usesSlip(docType, settings = getSlipSettings()) {
  return (settings.slipTypes ?? SLIP_DEFAULTS.slipTypes).includes(docType);
}

export function getSlipSettings() {
  if (typeof window === 'undefined') return SLIP_DEFAULTS;
  try {
    return { ...SLIP_DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) || 'null') ?? {}) };
  } catch {
    return SLIP_DEFAULTS;
  }
}

export function saveSlipSettings(next) {
  localStorage.setItem(KEY, JSON.stringify({ ...getSlipSettings(), ...next }));
}

// ---------------------------------------------------------------------------
// QZ Tray

let qzPromise = null;
async function loadQz() {
  if (!qzPromise) {
    qzPromise = (async () => {
      const qz = (await import('qz-tray')).default;
      let cert = null;
      try {
        const res = await fetch('/api/pos/qz', { cache: 'no-store' });
        if (res.ok) cert = await res.text();
      } catch {
        /* ไม่มีใบรับรอง — ใช้แบบไม่เซ็น */
      }
      qz.security.setCertificatePromise((resolve) => resolve(cert || undefined));
      if (cert) {
        qz.security.setSignatureAlgorithm('SHA512');
        qz.security.setSignaturePromise((toSign) => (resolve, reject) => {
          fetch('/api/pos/qz', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request: toSign }) })
            .then((r) => (r.ok ? r.text() : Promise.reject(new Error('เซ็นคำสั่งพิมพ์ไม่สำเร็จ'))))
            .then(resolve, reject);
        });
      } else {
        qz.security.setSignaturePromise(() => (resolve) => resolve());
      }
      return qz;
    })();
  }
  const qz = await qzPromise;
  if (!qz.websocket.isActive()) {
    try {
      await qz.websocket.connect({ retries: 2, delay: 1 });
    } catch {
      throw new Error('ต่อโปรแกรม QZ Tray ไม่ได้ — เปิด QZ Tray ในเครื่องนี้ก่อน (ไอคอนมุมขวาล่าง) แล้วลองใหม่');
    }
  }
  return qz;
}

/** รายชื่อเครื่องพิมพ์ในเครื่องนี้ (ผ่าน QZ Tray) */
export async function listPrinters() {
  const qz = await loadQz();
  const list = await qz.printers.find();
  return Array.isArray(list) ? list : [list];
}

// ---------------------------------------------------------------------------
// วาดสลิปเป็นภาพ

/**
 * วาด HTML ของสลิปใน iframe ซ่อน (ใช้ CSS ชุดเดียวกับหน้าต่าง Print) แล้วถ่ายเป็น PNG
 * กว้างเท่าจำนวนจุดของหัวพิมพ์ (80 มม. = 576 จุด ที่ 203 dpi) — เครื่องพิมพ์ไม่ต้องย่อ/ขยาย
 */
async function renderSlipPng({ css, body, widthDots }) {
  const { toPng } = await import('html-to-image');
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '400px', height: '2000px', border: '0' });
  document.body.appendChild(frame);
  try {
    await new Promise((resolve) => {
      frame.onload = resolve;
      frame.srcdoc = `<!doctype html><html lang="th"><head><meta charset="utf-8">
<style>*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#000;font-family:"Sarabun","Noto Sans Thai","Leelawadee UI",Tahoma,sans-serif}${css}
body{color:#000!important}*{color:#000!important}</style></head><body>${body}</body></html>`;
    });
    const doc = frame.contentDocument;
    await (doc.fonts?.ready ?? Promise.resolve());
    await new Promise((r) => setTimeout(r, 100));
    const node = doc.body;
    const width = node.offsetWidth;
    const height = node.scrollHeight;
    const dataUrl = await toPng(node, {
      backgroundColor: '#ffffff',
      width,
      height,
      pixelRatio: widthDots / width,
      skipFonts: true,
      cacheBust: false,
    });
    return dataUrl.replace(/^data:image\/png;base64,/, '');
  } finally {
    frame.remove();
  }
}

// ---------------------------------------------------------------------------

const ESC = '\x1B';
const GS = '\x1D';

/** ส่งสลิปตรงถึงเครื่องพิมพ์: เริ่มเครื่อง → ภาพ (ESC/POS raster) → เลื่อนกระดาษ → ตัด → เปิดลิ้นชัก */
export async function printSlipDirect({ css, body }, settings = getSlipSettings()) {
  if (!settings.printer) throw new Error('ยังไม่ได้เลือกเครื่องพิมพ์สลิป — กดปุ่มตั้งค่าเครื่องพิมพ์ที่หน้าขายหน้าร้าน');
  const [qz, png] = await Promise.all([loadQz(), renderSlipPng({ css, body, widthDots: settings.widthDots || 576 })]);
  const config = qz.configs.create(settings.printer);
  const data = [
    `${ESC}@`,
    {
      type: 'raw',
      format: 'image',
      flavor: 'base64',
      data: png,
      options: { language: 'ESCPOS', dotDensity: 'double', imageEncoding: 'gs_v_0' },
    },
    `${ESC}d\x04`,
  ];
  if (settings.cut) data.push(`${GS}V\x00`);
  if (settings.drawer) data.push(`${ESC}p\x00\x19\xFA`);
  await qz.print(config, data);
}

/**
 * พิมพ์สลิปตามที่ตั้งไว้ในเครื่องนี้
 * direct พลาด → แจ้งสาเหตุผ่าน onError (ไม่ถอยไปหน้าต่าง Print เพราะเครื่องที่ตั้ง direct
 * คือเครื่องที่พิมพ์ผ่านเบราว์เซอร์ไม่ออกอยู่แล้ว — ได้กระดาษเปล่ามาเสียเปล่า)
 */
export async function printSlip({ title, css, body }, { onError } = {}) {
  const s = getSlipSettings();
  if (s.mode === 'direct') {
    try {
      await printSlipDirect({ css, body }, s);
      return;
    } catch (err) {
      onError?.(err);
      return;
    }
  }
  printHtml({ title, css, body });
}
