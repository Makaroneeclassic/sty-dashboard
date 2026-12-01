/**
 * ขายหน้าร้าน (POS) ร้าน STY — ชนิดบิลและสลิป 80 มม.
 *
 * ชนิดบิลตรงกับ ProMaxx เพื่อให้เลขใบต่อกันได้ตอนตัดระบบ และพนักงานเห็นคำเดิมที่คุ้นเคย:
 *   ORNM ใบส่งสินค้า/ใบเสร็จ (เงินสด)                 → SalesDocType receipt
 *   ORVM ใบส่งสินค้า/ใบเสร็จ/ใบกำกับภาษี (เงินสด)       → receipt_tax_invoice
 *   ORNC ใบส่งสินค้า/ใบแจ้งหนี้ (เงินเชื่อ)              → invoice      (ลูกหนี้)
 *   ORVC ใบส่งสินค้า/ใบกำกับภาษี (เงินเชื่อ)            → tax_invoice  (ลูกหนี้)
 *
 * ราคาขายของร้านรวม VAT แล้ว (vatMode inclusive) ทุกชนิดบิล — บริษัทจด VAT
 * ภาษีขายจึงเกิดทุกบิล ต่างกันแค่ว่าออกใบกำกับภาษีให้ลูกค้าหรือไม่
 *
 * ไฟล์นี้ไม่แตะฐานข้อมูล ใช้ได้ทั้งฝั่งเซิร์ฟเวอร์และหน้าเว็บ
 */

export const POS_BILL_TYPES = {
  ORNM: { prefix: 'ORNM', docType: 'receipt', credit: false, tax: false, label: 'ใบเสร็จ (เงินสด)', title: 'ใบส่งสินค้า/ใบเสร็จรับเงิน' },
  ORVM: { prefix: 'ORVM', docType: 'receipt_tax_invoice', credit: false, tax: true, label: 'ใบกำกับภาษี (เงินสด)', title: 'ใบเสร็จรับเงิน/ใบกำกับภาษี' },
  ORNC: { prefix: 'ORNC', docType: 'invoice', credit: true, tax: false, label: 'ขายเชื่อ', title: 'ใบส่งสินค้า/ใบแจ้งหนี้' },
  ORVC: { prefix: 'ORVC', docType: 'tax_invoice', credit: true, tax: true, label: 'ขายเชื่อ + ใบกำกับภาษี', title: 'ใบส่งสินค้า/ใบกำกับภาษี' },
};

export const PAYMENT_METHODS = {
  cash: 'เงินสด',
  transfer: 'โอนเงิน',
  promptpay: 'พร้อมเพย์',
  card: 'บัตร',
};

/** ชื่อบนบิลเมื่อไม่ได้เลือกลูกค้า — ใช้คำเดียวกับ ProMaxx */
export const WALK_IN_NAME = 'เงินสด';

/** สร้างตัวกรอกข้อมูลลูกค้าที่ใบกำกับภาษีเต็มรูปต้องมี (ประมวลรัษฎากร ม.86/4) */
export function taxInvoiceMissing({ customerName, customerTaxId, customerAddress }) {
  const missing = [];
  if (!customerName || customerName === WALK_IN_NAME) missing.push('ชื่อลูกค้า');
  if (!/^\d{13}$/.test(String(customerTaxId ?? ''))) missing.push('เลขผู้เสียภาษี 13 หลัก');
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
.h1{font-size:14px;font-weight:700}.title{font-size:13px;font-weight:700;margin:4px 0 2px}
hr{border:0;border-top:1px dashed #000;margin:4px 0}
table{width:100%;border-collapse:collapse}td{vertical-align:top;padding:1px 0}
.item td{padding-top:3px}.sub{color:#000;font-size:10.5px}
.tot td{padding:1px 0}.grand td{font-size:14px;font-weight:700;padding-top:3px}
.small{font-size:10px}`;

/**
 * HTML ของสลิป 80 มม. จากเอกสารที่บันทึกแล้ว (ใช้ snapshot บนเอกสาร ไม่อ่านค่าบริษัทปัจจุบัน)
 * @param {object} doc SalesDocument + items (+ payments)
 */
export function receiptHtml(doc, { cashierName, received, change, reprint = false } = {}) {
  const issuer = doc.issuerSnapshot ?? {};
  const bill = POS_BILL_TYPES[doc.docPrefix] ?? null;
  const title = bill?.title ?? doc.docType;
  const at = new Date(doc.paidAt ?? doc.createdAt ?? Date.now());
  const when = at.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short' });
  const showCustomer = doc.customerName && doc.customerName !== WALK_IN_NAME;

  const lines = (doc.items ?? [])
    .map(
      (it) => `<tr class="item"><td colspan="2">${esc(it.name)}</td></tr>
<tr><td class="sub">&nbsp;&nbsp;${qtyText(it.quantity)} ${esc(it.unitLabel)} × ${money(it.unitPrice)}${
        Number(it.discountAmount) > 0 ? ` ลด ${money(it.discountAmount)}` : ''
      }</td><td class="r">${money(it.lineTotal)}</td></tr>`
    )
    .join('');

  return `<div class="c">
  <div class="h1">${esc(issuer.name)}</div>
  ${issuer.address ? `<div class="small">${esc(issuer.address)}</div>` : ''}
  ${issuer.taxId ? `<div class="small">เลขผู้เสียภาษี ${esc(issuer.taxId)}${issuer.branchName ? ` (${esc(issuer.branchName)})` : ''}</div>` : ''}
  ${issuer.phone ? `<div class="small">โทร ${esc(issuer.phone)}</div>` : ''}
  <div class="title">${esc(title)}${reprint ? ' (สำเนา)' : ''}</div>
</div>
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
  <tr class="grand"><td>ยอดสุทธิ</td><td class="r">${money(doc.grandTotal)}</td></tr>
  ${Number(doc.vatAmount) > 0 ? `<tr class="small"><td>มูลค่าสินค้า / VAT ${Number(doc.vatRate)}%</td><td class="r">${money(doc.vatBase)} / ${money(doc.vatAmount)}</td></tr>` : ''}
  ${
    bill?.credit
      ? `<tr><td>ครบกำหนดชำระ</td><td class="r">${doc.dueDate ? new Date(doc.dueDate).toLocaleDateString('th-TH', { timeZone: 'UTC' }) : '-'}</td></tr>`
      : `<tr><td>ชำระ${esc(PAYMENT_METHODS[doc.paymentMethod] ?? '')}</td><td class="r">${money(received ?? doc.paidAmount)}</td></tr>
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
<div class="c small" style="margin-top:4px">ขอบคุณที่ใช้บริการ</div>`;
}
