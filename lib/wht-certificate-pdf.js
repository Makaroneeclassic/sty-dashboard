/**
 * พิมพ์ 50 ทวิ ลงฟอร์มทางการของกรมสรรพากร (lib/forms/wht-50tawi.pdf — ไฟล์ที่มีช่องกรอกในตัว)
 *
 * ไม่ใช้ช่องกรอกของฟอร์มเติมข้อความเอง เพราะ pdf-lib วาดภาษาไทยในช่องกรอกโดยไม่จัดรูป
 * อักษร (สระ/วรรณยุกต์ซ้อน) — อ่านพิกัดของแต่ละช่อง ลบช่องทิ้ง แล้ววาดข้อความที่จัดรูปแล้ว
 * ด้วย ThaiPdf (lib/pdf-thai.js) ลงตำแหน่งเดิม ผลจึงตรงแบบฟอร์มทุกช่อง
 *
 * ใบที่บริษัทเป็นผู้หัก (issued) ประทับลายเซ็นผู้มีอำนาจ + ตราบริษัทจากข้อมูลบริษัทให้
 * ส่วนร่างให้ลูกค้า (customer_draft) เว้นช่องลงชื่อ/ตราไว้ให้ลูกค้าลงเอง
 */

import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { ThaiPdf } from './pdf-thai.js';
import { bahtText } from './tax.js';
import { WHT_CATEGORIES, WHT_CONDITIONS, WHT_FORMS, formatTaxId13 } from './wht-certificate.js';

const TEMPLATE = path.join(process.cwd(), 'lib', 'forms', 'wht-50tawi.pdf');
const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

const money = (n) => Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function embedImage(doc, dataUrl) {
  if (!dataUrl) return null;
  const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(dataUrl);
  if (!m) return null;
  const bytes = Buffer.from(m[2], 'base64');
  return m[1].toLowerCase() === 'png' ? doc.embedPng(bytes) : doc.embedJpg(bytes);
}

/**
 * @param {object} cert แถว WhtCertificate
 * @param {{ signature?: string, stamp?: string, signerName?: string }} [assets] data URL ลายเซ็น/ตรา (เฉพาะใบ issued)
 * @returns {Promise<Uint8Array>}
 */
export async function renderWhtCertificatePdf(cert, assets = {}) {
  const doc = await PDFDocument.load(fs.readFileSync(TEMPLATE));
  doc.registerFontkit(fontkit);
  doc.setTitle(`หนังสือรับรองการหักภาษี ณ ที่จ่าย ${cert.bookNo ? `เล่ม ${cert.bookNo} เลขที่ ${cert.runNo}` : ''}`.trim());
  const page = doc.getPage(0);
  const { width: W, height: H } = page.getSize();

  // ---- อ่านพิกัดทุกช่องแล้วลบช่องกรอกทิ้ง (รวมปุ่ม Clear Data) ----
  const form = doc.getForm();
  const rects = {};
  const meta = {};
  for (const f of form.getFields()) {
    const r = f.acroField.getWidgets()[0]?.getRectangle();
    if (r) rects[f.getName()] = r;
    if (typeof f.getMaxLength === 'function') meta[f.getName()] = { max: f.getMaxLength(), comb: f.isCombed?.() };
  }
  // ทิ้งช่องกรอกทั้งชุด (widget annotation + AcroForm) — removeField ของ pdf-lib ล้มกับ
  // ช่องที่ไม่มี appearance ในไฟล์นี้ และฟอร์มทางการไม่มี annotation อื่นบนหน้าให้ต้องเก็บ
  page.node.delete(PDFName.of('Annots'));
  doc.catalog.delete(PDFName.of('AcroForm'));

  const tp = new ThaiPdf(doc);
  tp.page = page;
  tp.width = W;
  tp.height = H;

  /** ข้อความในช่อง — จัดกึ่งกลางแนวตั้ง · ย่อขนาดเมื่อยาวเกินช่อง */
  async function put(name, value, { align = 'left', size = 10, pad = 2 } = {}) {
    const r = rects[name];
    const s = String(value ?? '').trim();
    if (!r || !s) return;
    let sz = size;
    const room = r.width - pad * 2;
    while (sz > 6 && tp.textWidth(s, sz) > room) sz -= 0.5;
    const yTop = H - (r.y + r.height) + (r.height - sz * 1.35) / 2;
    await tp.text(s, r.x + pad, yTop, { size: sz, align, width: room });
  }

  /** ช่องตาราง (comb) — หนึ่งอักษรต่อช่อง */
  async function comb(name, value, size = 10) {
    const r = rects[name];
    const s = String(value ?? '');
    if (!r || !s) return;
    const cells = meta[name]?.max || s.length;
    const cw = r.width / cells;
    const yTop = H - (r.y + r.height) + (r.height - size * 1.35) / 2;
    for (let i = 0; i < Math.min(cells, s.length); i += 1) {
      if (s[i] === '-' || s[i] === ' ') continue; // ขีดพิมพ์อยู่บนฟอร์มแล้ว
      await tp.text(s[i], r.x + i * cw, yTop, { size, align: 'center', width: cw });
    }
  }

  /** ติ๊กช่อง — วาดเครื่องหมายถูก */
  function check(name) {
    const r = rects[name];
    if (!r) return;
    const t = 1.3;
    const c = rgb(0.05, 0.05, 0.05);
    page.drawLine({ start: { x: r.x + 2.5, y: r.y + r.height * 0.5 }, end: { x: r.x + r.width * 0.42, y: r.y + 2.5 }, thickness: t, color: c });
    page.drawLine({ start: { x: r.x + r.width * 0.42, y: r.y + 2.5 }, end: { x: r.x + r.width - 2, y: r.y + r.height - 2 }, thickness: t, color: c });
  }

  // ---- หัวฟอร์ม ----
  if (cert.bookNo) await put('book_no', cert.bookNo, { align: 'center' });
  if (cert.runNo != null) await put('run_no', String(cert.runNo), { align: 'center' });

  await comb('id1', formatTaxId13(cert.payerTaxId));
  await put('name1', cert.payerName);
  await put('add1', cert.payerAddress, { size: 9 });

  await comb('id1_2', formatTaxId13(cert.payeeTaxId));
  await put('name2', cert.payeeName);
  await put('add2', cert.payeeAddress, { size: 9 });

  if (cert.formSeq != null) await put('item', String(cert.formSeq), { align: 'center' });
  if (WHT_FORMS[cert.formType]) check(WHT_FORMS[cert.formType].field);

  // ---- รายการเงินได้ ----
  for (const line of cert.lines ?? []) {
    const row = WHT_CATEGORIES[line.category];
    if (!row) continue;
    await put(row.date, line.payDate, { align: 'center', size: 9 });
    await put(row.pay, money(line.amount), { align: 'right' });
    await put(row.tax, money(line.tax), { align: 'right' });
    if (row.spec && line.note) await put(row.spec, line.note, { size: 9 });
  }
  await put('pay1.14', money(cert.totalAmount), { align: 'right' });
  await put('tax1.14', money(cert.totalTax), { align: 'right' });
  await put('total', bahtText(cert.totalTax), { align: 'center' });

  // ---- ผู้จ่ายเงิน ----
  if (WHT_CONDITIONS[cert.payCondition]) check(WHT_CONDITIONS[cert.payCondition].field);
  if (cert.payCondition === 'other' && cert.payConditionNote) await put('spec4', cert.payConditionNote, { size: 9 });

  // ---- วันที่ออก + ลายเซ็น/ตรา ----
  const issue = new Date(`${String(cert.issueDate).slice(0, 10)}T00:00:00Z`);
  await put('date_pay', String(issue.getUTCDate()), { align: 'center' });
  await put('month_pay', MONTHS[issue.getUTCMonth()], { align: 'center', size: 9 });
  await put('year_pay', String(issue.getUTCFullYear() + 543), { align: 'center' });

  if (cert.direction === 'issued') {
    // ช่อง "ลงชื่อ ......... ผู้จ่ายเงิน" อยู่เหนือแถววันที่ ระหว่างคำว่าลงชื่อกับผู้จ่ายเงิน
    const sig = await embedImage(doc, assets.signature);
    const dateRow = rects.date_pay;
    if (sig && dateRow) {
      // เส้นประของช่องลงชื่ออยู่ราว x 320–411 pt (ระหว่างคำว่า "ลงชื่อ" กับ "ผู้จ่ายเงิน")
      // ไม่ให้สูงเกินบรรทัด "ขอรับรองว่า..." ด้านบน — ฐานลายเซ็นทับเส้นประเล็กน้อยเหมือนเซ็นจริง
      const h = 22;
      const w = Math.min(90, (sig.width / sig.height) * h);
      const hh = Math.min(h, (sig.height / sig.width) * w);
      page.drawImage(sig, { x: 368 - w / 2, y: dateRow.y + dateRow.height - 3, width: w, height: hh });
    }
    const stamp = await embedImage(doc, assets.stamp);
    if (stamp && dateRow) {
      const s = 44;
      page.drawImage(stamp, { x: 474, y: dateRow.y - 6, width: s, height: (stamp.height / stamp.width) * s, opacity: 0.9 });
    }
  }

  if (cert.status === 'void') {
    await tp.text('ยกเลิก', W / 2 - 120, H / 2 - 60, { size: 72, bold: true, color: rgb(0.85, 0.15, 0.15), align: 'center', width: 240 });
  }

  return doc.save();
}
