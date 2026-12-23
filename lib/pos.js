/**
 * ขายหน้าร้าน (POS) ร้าน STY — ชนิดบิลและสลิป 80 มม.
 *
 * ชนิดบิลคือชนิดเอกสารขายของระบบนี้ (SalesDocType) เลขที่เอกสารใช้คำนำหน้าที่ตั้งไว้
 * ในหน้า "ข้อมูลบริษัท + VAT" เหมือนเอกสารขายอื่น ๆ ในระบบ:
 *   receipt              ใบเสร็จรับเงิน (เงินสด)
 *   receipt_tax_invoice  ใบเสร็จรับเงิน/ใบกำกับภาษี (เงินสด)
 *   invoice              ใบส่งสินค้า/ใบแจ้งหนี้ (ขายเชื่อ → ลูกหนี้)
 *   tax_invoice          ใบส่งสินค้า/ใบกำกับภาษี (ขายเชื่อ → ลูกหนี้)
 *
 * ราคาขายของร้านรวม VAT แล้ว (vatMode inclusive) ทุกชนิดบิล — บริษัทจด VAT
 * ภาษีขายจึงเกิดทุกบิล ต่างกันแค่ว่าออกใบกำกับภาษีให้ลูกค้าหรือไม่
 *
 * ไฟล์นี้ไม่แตะฐานข้อมูล ใช้ได้ทั้งฝั่งเซิร์ฟเวอร์และหน้าเว็บ
 */

import { blankIssueDate, BLANK_DATE_TEXT } from './tax.js';

export const POS_BILL_TYPES = {
  receipt: { docType: 'receipt', credit: false, tax: false, label: 'ใบเสร็จ', hint: 'เงินสด', title: 'ใบเสร็จรับเงิน' },
  receipt_tax_invoice: { docType: 'receipt_tax_invoice', credit: false, tax: true, label: 'ใบกำกับภาษี', hint: 'เงินสด', title: 'ใบเสร็จรับเงิน/ใบกำกับภาษี' },
  invoice: { docType: 'invoice', credit: true, tax: false, label: 'ขายเชื่อ', hint: 'ลูกหนี้', title: 'ใบส่งสินค้า/ใบแจ้งหนี้' },
  tax_invoice: { docType: 'tax_invoice', credit: true, tax: true, label: 'ขายเชื่อ + ใบกำกับภาษี', hint: 'ลูกหนี้', title: 'ใบส่งสินค้า/ใบกำกับภาษี' },
};

/** บิลจากหน้า POS ติดสายธุรกิจนี้ — ใช้แยกจากเอกสารขายที่ออกจากหน้าใบเสนอราคา/ใบแจ้งหนี้ */
export const POS_BUSINESS_LINE = 'shop';

export const PAYMENT_METHODS = {
  cash: 'เงินสด',
  transfer: 'โอนเงิน',
  promptpay: 'พร้อมเพย์',
  card: 'บัตร',
};

/** ชื่อบนบิลเมื่อไม่ได้เลือกลูกค้า */
export const WALK_IN_NAME = 'เงินสด';

/**
 * ข้อมูลบริษัทที่ตัวพิมพ์ต้องรู้ (ไม่ลับ) — API แนบมากับบิลเป็น doc.printCompany
 * @param {{cashReceiptPlain?: boolean, lineOfficialId?: string|null}} company
 */
export const printCompanyOf = (company) => ({
  cashReceiptPlain: Boolean(company?.cashReceiptPlain),
  lineOfficialId: company?.lineOfficialId?.trim() || null,
});

/**
 * ใบเสร็จเงินสดแบบไม่มีหัวบริษัท (ตั้งที่หน้าข้อมูลบริษัท) — เฉพาะชนิด "ใบเสร็จ"
 * ใบกำกับภาษีต้องมีชื่อ/ที่อยู่/เลขภาษีผู้ขายตามกฎหมาย และบิลขายเชื่อต้องบอกว่าจ่ายใคร จึงไม่เกี่ยว
 */
export function isPlainCashReceipt(doc, company) {
  return doc?.docType === 'receipt' && Boolean(company?.cashReceiptPlain);
}

/**
 * เอกสารในรูปที่จะพิมพ์ให้ลูกค้า — ใช้ร่วมกันทั้งสลิป ใบ A4 และไฟล์ JPG
 *
 * ทำตอนพิมพ์ ไม่แก้ข้อมูลในบิล: ในระบบบิลยังผูกกับบริษัท รายงาน/ภาษีนับเหมือนเดิม
 * และพิมพ์ซ้ำบิลเก่าได้หน้าตาตามการตั้งค่าปัจจุบัน
 *
 * แบบไม่มีหัวบริษัท: เหลือแค่เบอร์โทร + LINE · ไม่พิมพ์ VAT (ในระบบยังคิดตามเดิม) ·
 * ไม่พิมพ์หมายเหตุท้ายบิล (มักมีชื่อบริษัท/เลขบัญชี) · ไม่มีลายเซ็นบริษัท
 */
export function presentForPrint(doc, company) {
  if (!doc) return doc;
  const src = doc.issuer ?? doc.issuerSnapshot ?? {};
  const lineOa = company?.lineOfficialId?.trim() || null;
  if (!isPlainCashReceipt(doc, company)) return { ...doc, issuer: { ...src, lineOa } };
  const issuer = { plain: true, phone: src.phone ?? null, lineOa };
  return { ...doc, issuer, issuerSnapshot: issuer, notes: null, vatMode: 'none', vatAmount: 0, useDigitalSignature: false, internalSignature: null };
}

/**
 * ข้อมูลลูกค้าที่ใบกำกับภาษีต้องมี — ชื่อ + ที่อยู่
 *
 * เลขผู้เสียภาษีไม่บังคับ: ลูกค้าบุคคลธรรมดาหลายคนขอใบกำกับภาษีแต่ไม่มี/ไม่ให้เลข
 * (เลขผู้ซื้อจำเป็นเฉพาะผู้ซื้อที่จด VAT) · ถ้ากรอกมาต้องครบ 13 หลัก กันพิมพ์ตกหล่น
 */
export function taxInvoiceMissing({ customerName, customerTaxId, customerAddress }) {
  const missing = [];
  if (!customerName || customerName === WALK_IN_NAME) missing.push('ชื่อลูกค้า');
  const taxId = String(customerTaxId ?? '').replace(/\D/g, '');
  if (taxId && taxId.length !== 13) missing.push('เลขผู้เสียภาษีให้ครบ 13 หลัก (หรือเว้นว่าง)');
  if (!String(customerAddress ?? '').trim()) missing.push('ที่อยู่');
  return missing;
}

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => Number(n ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (n) => Number(n ?? 0).toLocaleString('th-TH', { maximumFractionDigits: 3 });

/** CSS ของสลิป — กระดาษ 80 มม. พื้นที่พิมพ์จริงประมาณ 72 มม. ความยาวตามเนื้อหา */
export const RECEIPT_CSS = `@page{margin:0}
body{width:72mm;padding:2mm 1mm 6mm;font-size:11.5px;line-height:1.35}
.c{text-align:center}.r{text-align:right}.b{font-weight:700}
.h1{font-size:14px;font-weight:700}.big{font-size:22px;font-weight:700;margin:2px 0 4px}.title{font-size:13px;font-weight:700;margin:4px 0 2px}
hr{border:0;border-top:1px dashed #000;margin:4px 0}
table{width:100%;border-collapse:collapse}td{vertical-align:top;padding:1px 0}
.item td{padding-top:3px}.sub{color:#000;font-size:10.5px}
.tot td{padding:1px 0}.grand td{font-size:14px;font-weight:700;padding-top:3px}
.small{font-size:10px}
.qr{width:28mm;height:28mm;margin:4px auto 0}.qr svg{width:100%;height:100%}`;

/**
 * HTML ของสลิป 80 มม. จากเอกสารที่บันทึกแล้ว (ใช้ snapshot บนเอกสาร ไม่อ่านค่าบริษัทปัจจุบัน)
 * @param {object} doc SalesDocument + items (+ payments)
 */
export function receiptHtml(rawDoc, { cashierName, received, change, reprint = false, deposit = 0, depositLabel = 'หักมัดจำที่รับไว้' } = {}) {
  // doc.printCompany แนบมาจาก API (printCompanyOf) — ไม่มี = หัวบริษัทเต็มแบบเดิม
  const doc = presentForPrint(rawDoc, rawDoc.printCompany);
  const issuer = doc.issuer ?? {};
  const bill = POS_BILL_TYPES[doc.docType] ?? null;
  const isCredit = doc.docType === 'credit_note';
  const title = isCredit ? 'ใบลดหนี้ (รับคืนสินค้า)' : bill?.title ?? doc.docType;
  const at = new Date(doc.paidAt ?? doc.createdAt ?? Date.now());
  // บิลขายเชื่อที่เลือก "ไม่ระบุวันที่" — เว้นช่องไว้เขียนเอง (ครบกำหนดก็ว่างด้วย)
  const blank = blankIssueDate(doc);
  const when = blank
    ? `วันที่ ${BLANK_DATE_TEXT}`
    : at.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short' });
  const showCustomer = doc.customerName && doc.customerName !== WALK_IN_NAME;

  const lines = (doc.items ?? [])
    .map(
      (it) => `<tr class="item"><td colspan="2">${esc(it.name)}</td></tr>${
        // รายละเอียดที่พิมพ์เพิ่มตอนขาย — บิลที่ไม่ได้พิมพ์ช่องนี้เก็บรหัสสินค้าไว้ ไม่ต้องพิมพ์ซ้ำบนสลิป
        it.description && it.item?.sku && it.description !== it.item.sku
          ? `<tr><td colspan="2" class="sub" style="white-space:pre-line">&nbsp;&nbsp;${esc(it.description)}</td></tr>`
          : ''
      }
<tr><td class="sub">&nbsp;&nbsp;${qtyText(it.quantity)} ${esc(it.unitLabel)} × ${money(it.unitPrice)}${
        Number(it.discountAmount) > 0 ? ` ลด ${money(it.discountAmount)}` : ''
      }</td><td class="r">${money(it.lineTotal)}</td></tr>`
    )
    .join('');

  const contact = [issuer.phone ? `โทร ${esc(issuer.phone)}` : null, issuer.lineOa ? `LINE ${esc(issuer.lineOa)}` : null].filter(Boolean).join(' · ');
  const head = issuer.plain
    ? `<div class="c">
  <div class="big">ใบเสร็จรับเงิน${reprint ? ' (สำเนา)' : ''}</div>
  ${contact ? `<div class="small">${contact}</div>` : ''}
</div>`
    : `<div class="c">
  <div class="h1">${esc(issuer.name)}</div>
  ${issuer.address ? `<div class="small">${esc(issuer.address)}</div>` : ''}
  ${issuer.taxId ? `<div class="small">เลขผู้เสียภาษี ${esc(issuer.taxId)}${issuer.branchName ? ` (${esc(issuer.branchName)})` : ''}</div>` : ''}
  ${contact ? `<div class="small">${contact}</div>` : ''}
  <div class="title">${esc(title)}${reprint ? ' (สำเนา)' : ''}</div>
</div>`;

  return `${head}
<table><tr><td>เลขที่ ${esc(doc.docNumber)}</td><td class="r">${esc(when)}</td></tr></table>
${cashierName ? `<div class="small">พนักงาน ${esc(cashierName)}</div>` : ''}
${
  showCustomer
    ? `<div class="small">ลูกค้า ${esc(doc.customerName)}${doc.customerTaxId ? `<br>เลขผู้เสียภาษี ${esc(doc.customerTaxId)}${doc.customerBranch ? ` สาขา ${esc(doc.customerBranch)}` : ''}` : ''}${doc.customerAddress ? `<br>${esc(doc.customerAddress)}` : ''}</div>`
    : ''
}
<hr><table>${lines}</table><hr>
<table class="tot">
  <tr><td>รวม ${(doc.items ?? []).length} รายการ</td><td class="r">${money(doc.subtotal)}</td></tr>
  ${Number(doc.discountAmount) > 0 ? `<tr><td>ส่วนลด</td><td class="r">-${money(doc.discountAmount)}</td></tr>` : ''}
  <tr class="grand"><td>${isCredit ? 'มูลค่าที่ลดหนี้' : 'ยอดสุทธิ'}</td><td class="r">${money(doc.grandTotal)}</td></tr>
  ${Number(doc.vatAmount) > 0 ? `<tr class="small"><td>มูลค่าสินค้า / VAT ${Number(doc.vatRate)}%</td><td class="r">${money(doc.vatBase)} / ${money(doc.vatAmount)}</td></tr>` : ''}
  ${
    isCredit
      ? `<tr><td>${doc.paymentMethod === 'credit' ? 'หักยอดค้างชำระของบิลเดิม' : `คืนเงิน${esc(PAYMENT_METHODS[doc.paymentMethod] ?? '')}`}</td><td class="r">${money(doc.grandTotal)}</td></tr>`
      : bill?.credit
      ? `<tr><td>ครบกำหนดชำระ</td><td class="r">${blank ? BLANK_DATE_TEXT : doc.dueDate ? new Date(doc.dueDate).toLocaleDateString('th-TH', { timeZone: 'UTC' }) : '-'}</td></tr>`
      : `${Number(deposit) > 0 ? `<tr><td>${esc(depositLabel)}</td><td class="r">-${money(deposit)}</td></tr>` : ''}<tr><td>ชำระ${esc(PAYMENT_METHODS[doc.paymentMethod] ?? '')}</td><td class="r">${money(received ?? doc.paidAmount)}</td></tr>
  ${Number(change) > 0 ? `<tr class="b"><td>เงินทอน</td><td class="r">${money(change)}</td></tr>` : ''}`
  }
</table>
<hr>
${doc.notes ? `<div class="small c">${esc(doc.notes).replace(/\n/g, '<br>')}</div>` : ''}
${
  bill?.credit
    ? '<br><table class="small"><tr><td class="c">.................................<br>ผู้รับสินค้า</td><td class="c">.................................<br>ผู้ส่งสินค้า</td></tr></table>'
    : ''
}
${
  doc.warrantyQrSvg
    ? `<div class="qr">${doc.warrantyQrSvg}</div><div class="c small">สแกนดูใบรับประกัน / แจ้งเคลมสินค้า</div>`
    : ''
}
<div class="c small" style="margin-top:4px">ขอบคุณที่ใช้บริการ</div>`;
}

/**
 * ร้าน STY ออกบิลขายทุกชนิด (ใบเสร็จ · ใบกำกับภาษี · ขายเชื่อ) ที่หน้า POS เท่านั้น
 *
 * หน้า "สร้างเอกสารขาย" เดิมพิมพ์รายการเป็นข้อความอิสระ ไม่ผูกกับสินค้าและไม่ตัดสต็อก
 * ถ้าปล่อยให้ออกบิลจากตรงนั้นได้ สต็อกจะเพี้ยนเงียบ ๆ — จึงเหลือไว้ออกได้แค่ใบเสนอราคา
 * แล้วเปิดบิลต่อใน POS (/pos?quotation=<id>) ซึ่งตัดสต็อกตามปกติ
 *
 * ทุกทางที่เคยออกบิลได้ (ฟอร์ม · ปุ่มแปลงใบเสนอราคา · ออกใบเสร็จอัตโนมัติตอนรับเงินครบ ·
 * API) อ่านค่าจากตรงนี้ และพาผู้ใช้ไป POS พร้อมบอกเหตุผล
 */
export const SALES_ISSUE_VIA_POS = true;

/**
 * ชนิดเอกสารที่หน้า "สร้างเอกสารขาย" ยังออกได้
 *
 * ใบแจ้งหนี้ออกที่นี่ได้ เพราะแค่เรียกเก็บเงิน ไม่ตัดสต็อก — ใบเสนอราคา → ใบแจ้งหนี้ →
 * ใบเสร็จ (เปิดบิลที่ POS ตัดสต็อกตอนนั้น)
 */
export const SALES_FORM_DOC_TYPES = SALES_ISSUE_VIA_POS ? ['quotation', 'invoice'] : null;

export const POS_ONLY_MESSAGE = 'ใบเสร็จ / ใบกำกับภาษี / ขายเชื่อ ออกที่หน้าขายหน้าร้าน (POS) เพื่อให้ตัดสต็อกถูกต้อง';

/**
 * เอกสารที่ต้องไปเปิดบิลใบเสร็จต่อที่ POS — ใบเสนอราคา และใบแจ้งหนี้ที่ยังไม่ตัดสต็อก
 * (บิลขายเชื่อจาก POS ตัดสต็อกไปแล้ว ออกใบเสร็จตรงจากใบได้เลย ไม่ต้องผ่าน POS ซ้ำ)
 */
export function posBillable(doc) {
  if (!SALES_ISSUE_VIA_POS || !doc) return false;
  return doc.docType === 'quotation' || (doc.docType === 'invoice' && !doc.stockPosted);
}

/** ลิงก์เปิดบิลใน POS จากใบเสนอราคา / ใบแจ้งหนี้ (พารามิเตอร์ชื่อเดิม รับได้ทั้งสองชนิด) */
export const posFromQuotation = (id) => `/pos?quotation=${id}`;
