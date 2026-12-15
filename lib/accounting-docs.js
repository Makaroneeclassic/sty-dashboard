/**
 * ตัวเอกสาร (PDF) ของแต่ละรายการในชุด ZIP ของผู้ตรวจบัญชี
 *
 * เดิม ZIP มีแค่ไฟล์แนบ (ใบเสร็จ สลิปโอน) กับทะเบียน CSV — ผู้ตรวจได้ใบเสร็จมากองหนึ่ง
 * แต่ไม่มีตัวใบเบิก ใบขอซื้อ หรือใบกำกับภาษีที่บริษัทออกเอง ต้องกลับมาเปิดในระบบ
 * ทีละใบเพื่อดูว่าใครเบิก ใครอนุมัติ จ่ายเมื่อไร — ไฟล์ที่นี่คือใบนั้นในรูปกระดาษ
 * วางอยู่ในโฟลเดอร์เดียวกับไฟล์แนบของมัน (ชื่อขึ้นต้นด้วยเลขที่เดียวกัน เรียงติดกัน)
 *
 * เรนเดอร์ทีละใบตอนสตรีม ZIP (ไม่สร้างล่วงหน้าทั้งชุด) — โหลดข้อมูลเต็มของใบนั้น
 * ด้วย id ที่ loadAccounting คัดตามสิทธิ์มาแล้ว จึงไม่มีทางได้ใบที่หน้าจอไม่ให้เห็น
 */

import { prisma } from './db.js';
import { ThaiPdf, COLOR } from './pdf-thai.js';
import { formatBaht, formatDateTh, formatDateTimeTh } from './thai.js';
import { SALES_DOC_TYPES, SALES_STATUS_LABEL, bahtText, buildIssuerSnapshot, composeAddress } from './tax.js';
import { EXPENSE_CATEGORY, EXPENSE_STATUS_LABEL, EVIDENCE_TYPES, PAY_METHOD_LABEL, splitWithholding } from './expense.js';
import { ADVANCE_STATUS, REVIEW_STATUS } from './advance.js';
import { PURCHASE_STATUS_LABEL, PRIORITY_LABEL } from './purchase.js';
import { PAYROLL_STATUS_LABEL, formatPeriodTh } from './payroll.js';
import { PAYMENT_METHOD_LABELS } from './sales-timeline.js';
import { jobDatesOf, jobServiceDateOf } from './revenue.js';
import { renderWhtCertificatePdf } from './wht-certificate-pdf.js';
import { whtAssets } from './wht.js';

const money = (v) => formatBaht(v ?? 0, { symbol: false });
const num = (v) => Number(v ?? 0);
const date = (v) => (v ? formatDateTh(v) : null);
const dateTime = (v) => (v ? formatDateTimeTh(v) : null);
/** คำนำหน้าบางแถวถูกบันทึกเป็นข้อความ "null" จากฟอร์มรุ่นเก่า — ไม่ให้ขึ้นบนเอกสาร */
const clean = (v) => (v && v !== 'null' && v !== 'undefined' ? v : '');
const personName = (p) =>
  p
    ? [`${clean(p.titleTh)}${clean(p.firstName)} ${clean(p.lastName)}`.trim(), clean(p.nickname) ? `(${p.nickname})` : null]
        .filter(Boolean)
        .join(' ')
    : null;
const personLine = (p) => (p ? [personName(p), p.employeeCode ? `รหัส ${p.employeeCode}` : null].filter(Boolean).join(' · ') : null);

/** เลขบัตรประชาชนเปิดเต็มเฉพาะเมื่อผู้ตรวจขอหมวดสำเนาบัตร (ข้อมูลส่วนบุคคล) */
const citizen = (id, showPersonal) =>
  !id ? null : showPersonal ? id.replace(/^(\d)(\d{4})(\d{5})(\d{2})(\d)$/, '$1-$2-$3-$4-$5') : `x-xxxx-xxxxx-${id.slice(-3, -1)}-${id.slice(-1)}`;

const person = { select: { titleTh: true, firstName: true, lastName: true, nickname: true, employeeCode: true, position: true } };
const user = { select: { fullName: true, email: true } };
const companyFields = {
  select: {
    code: true,
    name: true,
    legalName: true,
    taxId: true,
    branchName: true,
    address: true,
    addressLine: true,
    subDistrict: true,
    district: true,
    province: true,
    postalCode: true,
    phone: true,
  },
};

/**
 * PDF ของเอกสารหนึ่งใบ
 * @param {{kind: string, id: string}} doc
 * @param {{fetchFile?: (key: string) => Promise<Buffer|null>, showPersonal?: boolean}} opts
 * @returns {Promise<Uint8Array|null>} null เมื่อไม่พบใบนั้นแล้ว (ถูกลบระหว่างดาวน์โหลด)
 */
export async function renderAccountingDocument(doc, opts = {}) {
  const render = RENDERERS[doc.kind];
  if (!render) return null;
  return render(doc.id, opts);
}

const RENDERERS = {
  sales: renderSales,
  expense: renderExpense,
  advance: renderAdvance,
  purchase: renderPurchase,
  payroll: renderPayroll,
  wht: renderWht,
};

/** 50 ทวิ — ฟอร์มทางการตัวเดียวกับปุ่ม PDF ในระบบ (ใบ issued ประทับลายเซ็น/ตราบริษัท) */
async function renderWht(id) {
  const cert = await prisma.whtCertificate.findUnique({ where: { id } });
  if (!cert) return null;
  return renderWhtCertificatePdf(cert, await whtAssets(cert));
}

const generatedNote = () => `เอกสารจากระบบ rustybkk.com · พิมพ์เมื่อ ${formatDateTimeTh(new Date())}`;

// -----------------------------------------------------------------------------
// ส่วนประกอบร่วม
// -----------------------------------------------------------------------------

/** หัวกระดาษ: บริษัทซ้าย · ชื่อเอกสาร เลขที่ วันที่ ขวา */
async function letterhead(pdf, issuer, { title, titleEn, meta = [], stamp }) {
  await pdf.addPage();
  const top = pdf.y;
  const leftW = pdf.contentWidth * 0.58;
  const rightX = pdf.left + pdf.contentWidth * 0.6;
  const rightW = pdf.contentWidth * 0.4;

  await pdf.paragraph(issuer.name ?? '-', { width: leftW, size: 13, bold: true });
  if (issuer.nameEn) await pdf.paragraph(issuer.nameEn, { width: leftW, size: 8.5, color: COLOR.soft });
  if (issuer.address) await pdf.paragraph(issuer.address, { width: leftW, size: 8.5, color: COLOR.soft });
  const contact = [issuer.phone ? `โทร. ${issuer.phone}` : null, issuer.email].filter(Boolean).join(' · ');
  if (contact) await pdf.paragraph(contact, { width: leftW, size: 8.5, color: COLOR.soft });
  if (issuer.taxId) {
    await pdf.paragraph(`เลขประจำตัวผู้เสียภาษี ${issuer.taxId}${issuer.branchName ? ` (${issuer.branchName})` : ''}`, {
      width: leftW,
      size: 8.5,
      color: COLOR.soft,
    });
  }
  const leftBottom = pdf.y;

  pdf.y = top;
  await pdf.paragraph(title, { x: rightX, width: rightW, size: 15, bold: true, align: 'right' });
  if (titleEn) await pdf.paragraph(titleEn, { x: rightX, width: rightW, size: 8.5, color: COLOR.muted, align: 'right' });
  pdf.y += 4;
  for (const [label, value] of meta.filter(([, v]) => v)) {
    await pdf.text(label, rightX, pdf.y, { size: 9, color: COLOR.muted });
    await pdf.text(value, rightX, pdf.y, { size: 9, bold: true, align: 'right', width: rightW });
    pdf.y += pdf.lineHeight(9);
  }
  if (stamp) {
    pdf.y += 2;
    await pdf.text(stamp.label, rightX, pdf.y, { size: 10, bold: true, color: stamp.color ?? COLOR.soft, align: 'right', width: rightW });
    pdf.y += pdf.lineHeight(10);
  }

  pdf.y = Math.max(leftBottom, pdf.y) + 6;
  pdf.hline(pdf.y, { color: COLOR.ink, thickness: 1 });
  pdf.y += 10;
}

async function heading(pdf, label) {
  await pdf.ensure(40);
  pdf.y += 6;
  await pdf.text(label, pdf.left, pdf.y, { size: 10.5, bold: true });
  pdf.y += pdf.lineHeight(10.5) + 2;
}

/** ยอดชิดขวา: [[label, value, {bold}]] */
async function totals(pdf, rows, { width = 230 } = {}) {
  const x = pdf.right - width;
  for (const [label, value, o = {}] of rows) {
    const size = o.bold ? 10.5 : 9.5;
    await pdf.ensure(pdf.lineHeight(size) + 2);
    if (o.bold) pdf.hline(pdf.y, { x1: x, x2: pdf.right });
    await pdf.text(label, x, pdf.y + 1, { size, bold: o.bold, color: o.bold ? COLOR.ink : COLOR.soft });
    await pdf.text(value, x, pdf.y + 1, { size, bold: o.bold, align: 'right', width });
    pdf.y += pdf.lineHeight(size) + 2;
  }
}

/** ช่องเซ็นชื่อ เรียงแนวนอน — ชื่อและวันที่จากระบบใต้เส้น (ถ้ามี) */
async function signatures(pdf, boxes) {
  const h = 92;
  await pdf.ensure(h + 10);
  pdf.y += 14;
  const gap = 18;
  const w = (pdf.contentWidth - gap * (boxes.length - 1)) / boxes.length;
  for (let i = 0; i < boxes.length; i += 1) {
    const b = boxes[i];
    const x = pdf.left + i * (w + gap);
    if (b.image) await pdf.image(b.image, x + 10, pdf.y, w - 20, 40);
    const lineY = pdf.y + 44;
    pdf.hline(lineY, { x1: x + 8, x2: x + w - 8, color: COLOR.soft });
    await pdf.text(b.label, x, lineY + 3, { size: 9, align: 'center', width: w });
    let y = lineY + 3 + pdf.lineHeight(9);
    for (const line of [b.name, b.date ? `วันที่ ${b.date}` : null].filter(Boolean)) {
      await pdf.text(line, x, y, { size: 8.5, color: COLOR.soft, align: 'center', width: w });
      y += pdf.lineHeight(8.5);
    }
  }
  pdf.y += h;
}

function internalIssuer(company) {
  return {
    name: company?.legalName || company?.name,
    address: composeAddress(company),
    phone: company?.phone,
    taxId: company?.taxId,
    branchName: company?.branchName,
  };
}

async function finish(pdf) {
  await pdf.footer(generatedNote());
  return pdf.save();
}

const reviewLabel = (s) => REVIEW_STATUS[s]?.short ?? s ?? '';

// -----------------------------------------------------------------------------
// เอกสารขาย
// -----------------------------------------------------------------------------

async function renderSales(id, { fetchFile }) {
  const doc = await prisma.salesDocument.findUnique({
    where: { id },
    include: {
      items: { orderBy: { sortOrder: 'asc' } },
      payments: { orderBy: { paidAt: 'asc' } },
      company: true,
    },
  });
  if (!doc) return null;

  const meta = SALES_DOC_TYPES[doc.docType] ?? { labelTh: 'เอกสาร', labelEn: 'Document' };
  const issuer = doc.issuerSnapshot ?? buildIssuerSnapshot(doc.company) ?? {};
  const pdf = await ThaiPdf.create({ title: `${meta.labelTh} ${doc.docNumber}` });

  await letterhead(pdf, issuer, {
    title: meta.labelTh,
    titleEn: meta.labelEn,
    meta: [
      ['เลขที่', doc.docNumber],
      ['วันที่', date(doc.issueDate)],
      ['ครบกำหนด', date(doc.dueDate)],
      // ไม่ได้กรอกเอง = วันของทริป/งานที่เปิดจากใบนี้ (กติกาเดียวกับหน้าเอกสาร)
      ['วันที่ให้บริการ', date(doc.serviceDate ?? jobServiceDateOf(doc, await jobDatesOf([doc.id, doc.convertedFromId])))],
    ],
    stamp:
      doc.status === 'cancelled'
        ? { label: 'ยกเลิก', color: COLOR.danger }
        : { label: `สถานะ: ${SALES_STATUS_LABEL[doc.status] ?? doc.status}` },
  });

  // ลูกค้า
  await pdf.text('ลูกค้า', pdf.left, pdf.y, { size: 8.5, color: COLOR.muted });
  pdf.y += pdf.lineHeight(8.5);
  await pdf.paragraph(doc.customerName, { size: 10.5, bold: true });
  if (doc.customerAddress) await pdf.paragraph(doc.customerAddress, { size: 9, color: COLOR.soft });
  if (doc.customerTaxId) {
    await pdf.paragraph(
      `เลขประจำตัวผู้เสียภาษี ${doc.customerTaxId}${doc.customerBranch ? ` (${doc.customerBranch})` : ''}`,
      { size: 9, color: COLOR.soft }
    );
  }
  const contact = [doc.contactPerson ? `ผู้ติดต่อ: ${doc.contactPerson}` : null, doc.customerPhone].filter(Boolean).join(' · ');
  if (contact) await pdf.paragraph(contact, { size: 9, color: COLOR.soft });
  pdf.y += 8;

  // รายการ — ราคาเต็มในบรรทัด ส่วนลดแสดงแยก (ตรงกับ DocumentView)
  const grossOf = (i) => Math.round(num(i.quantity) * num(i.unitPrice) * 100) / 100;
  await pdf.table(
    [
      { label: '#', width: 0.35 },
      { label: 'รายการ', width: 4 },
      { label: 'จำนวน', width: 0.8, align: 'right' },
      { label: 'หน่วย', width: 0.8 },
      { label: 'ราคา/หน่วย', width: 1.2, align: 'right' },
      { label: 'จำนวนเงิน', width: 1.3, align: 'right' },
    ],
    doc.items.map((item, i) => [
      String(i + 1),
      [
        item.name,
        item.description,
        num(item.discountAmount) > 0 ? `ส่วนลด ${money(item.discountAmount)} บาท` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      num(item.quantity).toLocaleString('th-TH'),
      item.unitLabel,
      money(item.unitPrice),
      money(grossOf(item)),
    ])
  );

  const lineDiscount = Math.round(doc.items.reduce((s, i) => s + num(i.discountAmount), 0) * 100) / 100;
  const billDiscount = num(doc.discountAmount);
  const grossSubtotal = Math.round((num(doc.subtotal) + lineDiscount) * 100) / 100;
  const rows = [['รวมเป็นเงิน', money(grossSubtotal)]];
  if (lineDiscount > 0) rows.push([`ส่วนลด${billDiscount > 0 ? 'รายการ' : ''}`, `-${money(lineDiscount)}`]);
  if (billDiscount > 0) rows.push([`ส่วนลด${lineDiscount > 0 ? 'ท้ายบิล' : ''}`, `-${money(billDiscount)}`]);
  if (lineDiscount + billDiscount > 0) rows.push(['ยอดหลังหักส่วนลด', money(grossSubtotal - lineDiscount - billDiscount)]);
  if (doc.vatMode !== 'none') {
    rows.push(['ราคาก่อนภาษี', money(doc.vatBase)]);
    rows.push([`ภาษีมูลค่าเพิ่ม ${num(doc.vatRate)}%${doc.vatMode === 'inclusive' ? ' (รวมในราคา)' : ''}`, money(doc.vatAmount)]);
  }
  rows.push(['จำนวนเงินรวมทั้งสิ้น', money(doc.grandTotal), { bold: true }]);
  if (num(doc.withholdingAmount) > 0) {
    rows.push([`หัก ณ ที่จ่าย${doc.withholdingRate ? ` ${num(doc.withholdingRate)}%` : ''}`, `-${money(doc.withholdingAmount)}`]);
    rows.push(['ยอดชำระสุทธิ', money(doc.netPayable), { bold: true }]);
  }

  pdf.y += 8;
  await pdf.ensure(rows.length * 18 + 20);
  const top = pdf.y;
  await totals(pdf, rows);
  const totalsBottom = pdf.y;

  // ซ้าย: จำนวนเงินตัวอักษร หมายเหตุ บัญชีรับโอน
  pdf.y = top;
  const leftW = pdf.contentWidth - 250;
  await pdf.text('จำนวนเงินเป็นตัวอักษร', pdf.left, pdf.y, { size: 8.5, color: COLOR.muted });
  pdf.y += pdf.lineHeight(8.5);
  await pdf.paragraph(`(${bahtText(num(doc.netPayable) || num(doc.grandTotal))})`, { width: leftW, size: 9.5, bold: true, after: 4 });
  if (doc.notes) {
    await pdf.text('หมายเหตุ', pdf.left, pdf.y, { size: 8.5, color: COLOR.muted });
    pdf.y += pdf.lineHeight(8.5);
    await pdf.paragraph(doc.notes, { width: leftW, size: 9, after: 4 });
  }
  if (issuer.bankAccountNo) {
    await pdf.text('ชำระเงินโดยโอนเข้าบัญชี', pdf.left, pdf.y, { size: 8.5, color: COLOR.muted });
    pdf.y += pdf.lineHeight(8.5);
    await pdf.paragraph(`${issuer.bankName ?? ''} · ${issuer.bankAccountName ?? ''}\nเลขที่บัญชี ${issuer.bankAccountNo}`, {
      width: leftW,
      size: 9,
    });
  }
  pdf.y = Math.max(pdf.y, totalsBottom);

  if (doc.terms) {
    await heading(pdf, 'เงื่อนไข');
    await pdf.paragraph(doc.terms, { size: 8.5, color: COLOR.soft });
  }

  // ลายเซ็น — ลายเซ็นจริงของผู้บริหารชนะลายเซ็นดิจิทัลของบริษัท (ลำดับเดียวกับ DocumentView)
  let companySign = null;
  if (doc.internalSignature?.startsWith('data:image/')) {
    companySign = Buffer.from(doc.internalSignature.split(',')[1] ?? '', 'base64');
  } else if (doc.useDigitalSignature && issuer.signatureKey && fetchFile) {
    companySign = await fetchFile(issuer.signatureKey);
  }
  const customerSign = doc.acceptedSignature?.startsWith('data:image/')
    ? Buffer.from(doc.acceptedSignature.split(',')[1] ?? '', 'base64')
    : null;
  await signatures(pdf, [
    { label: 'ผู้สั่งซื้อ / ผู้อนุมัติ', image: customerSign, name: doc.acceptedByName, date: date(doc.acceptedAt) },
    {
      label: 'ผู้มีอำนาจลงนาม',
      image: companySign,
      name: [doc.internalSignerName || issuer.authorizedSigner, doc.internalSignerPosition || issuer.signerPosition]
        .filter(Boolean)
        .join(' · '),
      date: date(doc.internalSignedAt),
    },
  ]);

  // การรับชำระในระบบ — ผู้ตรวจต้องจับคู่กับสลิปในโฟลเดอร์เดียวกันได้
  if (doc.payments.length) {
    await heading(pdf, 'การรับชำระ (บันทึกในระบบ)');
    await pdf.table(
      [
        { label: 'วันที่รับ', width: 1.2 },
        { label: 'ประเภท', width: 1 },
        { label: 'ช่องทาง / อ้างอิง', width: 2.4 },
        { label: 'หมายเหตุ', width: 2 },
        { label: 'จำนวนเงิน', width: 1.2, align: 'right' },
      ],
      [
        ...doc.payments.map((p) => [
          date(p.paidAt),
          p.kind === 'deposit' ? 'มัดจำ' : p.kind === 'balance' ? 'ส่วนที่เหลือ' : p.kind === 'full' ? 'ชำระยอดเต็ม' : p.kind,
          [PAYMENT_METHOD_LABELS[p.method] ?? p.method, p.reference].filter(Boolean).join(' · '),
          [p.note, p.slipKey ? 'มีสลิปแนบ' : null].filter(Boolean).join(' · '),
          money(p.amount),
        ]),
        { cells: ['', '', '', 'รวมรับชำระ', money(doc.paidAmount)], bold: true, fill: true },
      ]
    );
  }

  return finish(pdf);
}

// -----------------------------------------------------------------------------
// ใบเบิกค่าใช้จ่าย
// -----------------------------------------------------------------------------

async function renderExpense(id, { showPersonal }) {
  const e = await prisma.expenseClaim.findUnique({
    where: { id },
    include: {
      company: companyFields,
      employee: person,
      approvedBy: user,
      receipts: { select: { fileName: true }, orderBy: { sortOrder: 'asc' } },
      sourceAdvance: { select: { requestNo: true } },
    },
  });
  if (!e) return null;

  const pdf = await ThaiPdf.create({ title: `ใบเบิกค่าใช้จ่าย ${e.claimNo}` });
  await letterhead(pdf, internalIssuer(e.company), {
    title: e.sourceAdvanceId ? 'ใบเบิกชดเชยเงินทดรอง' : 'ใบเบิกค่าใช้จ่าย',
    titleEn: 'Expense Claim',
    meta: [
      ['เลขที่', e.claimNo],
      ['วันที่เบิก', date(e.claimDate)],
      ['วันที่จ่าย', date(e.paidAt)],
    ],
    stamp: { label: `สถานะ: ${EXPENSE_STATUS_LABEL[e.status] ?? e.status}` },
  });

  const evidence = EVIDENCE_TYPES[e.evidenceType ?? 'cash_receipt'];
  await pdf.fields([
    ['ผู้เบิก', personLine(e.employee)],
    ['ตำแหน่ง', e.employee?.position],
    ['หมวด', EXPENSE_CATEGORY[e.category]?.label ?? e.category],
    ['หลักฐาน', evidence?.label ?? e.evidenceType],
    ['อ้างอิงเงินทดรอง', e.sourceAdvance?.requestNo],
    ['ผู้รับเงิน', e.payeeIsIndividual ? 'บุคคลธรรมดา' : null],
    ['เลขบัตรผู้รับเงิน', citizen(e.payeeCitizenId, showPersonal)],
  ]);
  pdf.y += 4;
  await pdf.fields([['รายการ', e.title], ['รายละเอียด', e.description]], { columns: 1 });

  const cashItems = Array.isArray(e.cashItems) ? e.cashItems : [];
  if (cashItems.length) {
    await heading(pdf, 'รายการที่จ่าย');
    await pdf.table(
      [
        { label: '#', width: 0.4 },
        { label: 'รายการ', width: 5 },
        { label: 'จำนวนเงิน', width: 1.4, align: 'right' },
      ],
      [
        ...cashItems.map((r, i) => [String(i + 1), r.name ?? '', money(r.amount)]),
        { cells: ['', 'รวม', money(cashItems.reduce((s, r) => s + num(r.amount), 0))], bold: true, fill: true },
      ]
    );
  }

  const wht = splitWithholding({
    amount: e.amount,
    whtRate: e.whtRate,
    whtAmount: e.whtAmount,
    whtBorneByCompany: e.whtBorneByCompany,
  });
  pdf.y += 8;
  const rows = [['จำนวนเงินที่เบิก', money(e.amount)]];
  if (wht.wht > 0) {
    if (wht.borneByCompany) {
      rows.push(['ยอดก่อนหักภาษี (บริษัทออกภาษีให้)', money(wht.gross)]);
      rows.push([`ภาษีหัก ณ ที่จ่าย${e.whtRate ? ` ${num(e.whtRate)}%` : ''}`, money(wht.wht)]);
    } else {
      rows.push([`หัก ณ ที่จ่าย${e.whtRate ? ` ${num(e.whtRate)}%` : ''}`, `-${money(wht.wht)}`]);
    }
  }
  rows.push(['จ่ายสุทธิ', money(wht.netPaid), { bold: true }]);
  await totals(pdf, rows);
  await pdf.paragraph(`(${bahtText(wht.netPaid)})`, { size: 9, color: COLOR.soft, align: 'right' });

  await heading(pdf, 'การอนุมัติและการจ่ายเงิน');
  await pdf.fields([
    ['ผู้อนุมัติ', e.approvedBy?.fullName ?? e.approvedBy?.email],
    ['อนุมัติเมื่อ', dateTime(e.approvedAt)],
    ['จ่ายโดย', PAY_METHOD_LABEL[e.paidMethod] ?? e.paidMethod],
    ['จ่ายเมื่อ', dateTime(e.paidAt)],
    ['อ้างอิงการจ่าย', e.paidRef],
    ['ไฟล์แนบ', e.receipts.length || e.receiptKey ? `${e.receipts.length || 1} ไฟล์ (อยู่ในโฟลเดอร์เดียวกัน)` : 'ไม่มี'],
  ]);

  await signatures(pdf, [
    { label: 'ผู้เบิก', name: personName(e.employee), date: date(e.claimDate) },
    { label: 'ผู้อนุมัติ', name: e.approvedBy?.fullName, date: date(e.approvedAt) },
    { label: 'ผู้จ่ายเงิน', date: date(e.paidAt) },
  ]);
  return finish(pdf);
}

// -----------------------------------------------------------------------------
// เงินทดรองจ่าย
// -----------------------------------------------------------------------------

async function renderAdvance(id, { showPersonal }) {
  const a = await prisma.cashAdvance.findUnique({
    where: { id },
    include: {
      company: companyFields,
      requester: person,
      approvedBy: user,
      paidBy: user,
      clearingApprovedBy: user,
      reimbursementClaim: { select: { claimNo: true, status: true } },
      items: {
        orderBy: { spentDate: 'asc' },
        include: { receipts: { select: { id: true } } },
      },
    },
  });
  if (!a) return null;

  const pdf = await ThaiPdf.create({ title: `เงินทดรองจ่าย ${a.requestNo}` });
  await letterhead(pdf, internalIssuer(a.company), {
    title: 'ใบเบิกเงินทดรองจ่าย',
    titleEn: 'Cash Advance & Clearing',
    meta: [
      ['เลขที่', a.requestNo],
      ['วันที่ขอ', date(a.submittedAt ?? a.createdAt)],
      ['วันที่ใช้เงิน', date(a.expectedUseDate)],
    ],
    stamp: { label: `สถานะ: ${ADVANCE_STATUS[a.status]?.label ?? a.status}` },
  });

  await pdf.fields([
    ['ผู้เบิก', personLine(a.requester)],
    ['ตำแหน่ง', a.requester?.position],
  ]);
  await pdf.fields([['วัตถุประสงค์', a.purpose]], { columns: 1 });

  await heading(pdf, 'การอนุมัติและการโอนเงินทดรอง');
  await pdf.fields([
    ['ยอดที่ขอเบิก', `${money(a.requestedAmount)} บาท`],
    ['ผู้อนุมัติ', a.approvedBy?.fullName ?? a.approvedBy?.email],
    ['อนุมัติเมื่อ', dateTime(a.approvedAt)],
    ['ผู้โอนเงิน', a.paidBy?.fullName ?? a.paidBy?.email],
    ['โอนเมื่อ', dateTime(a.paidAt)],
    ['ช่องทาง', PAY_METHOD_LABEL[a.paidMethod] ?? a.paidMethod],
    ['อ้างอิงการโอน', a.paidRef],
    ['กำหนดเคลียร์', date(a.clearingDueAt)],
  ]);

  await heading(pdf, 'รายการใช้จ่าย (เคลียร์บิล)');
  if (a.items.length) {
    await pdf.table(
      [
        { label: '#', width: 0.35 },
        { label: 'วันที่', width: 1 },
        { label: 'รายการ', width: 2.6 },
        { label: 'ผู้ขาย / เลขที่ใบกำกับ', width: 1.8 },
        { label: 'หลักฐาน', width: 1.4 },
        { label: 'ผลตรวจ', width: 1 },
        { label: 'หัก ณ ที่จ่าย', width: 1, align: 'right' },
        { label: 'จำนวนเงิน', width: 1.2, align: 'right' },
      ],
      [
        ...a.items.map((it, i) => {
          const cash = Array.isArray(it.cashItems) ? it.cashItems : [];
          return [
            String(i + 1),
            date(it.spentDate),
            [
              it.title,
              EXPENSE_CATEGORY[it.category]?.label,
              ...cash.map((r) => `· ${r.name ?? ''} ${money(r.amount)}`),
              it.payeeIsIndividual ? `ผู้รับเงินบุคคลธรรมดา ${citizen(it.payeeCitizenId, showPersonal) ?? ''}`.trim() : null,
              it.note,
            ]
              .filter(Boolean)
              .join('\n'),
            [it.vendorName, it.taxInvoiceNo].filter(Boolean).join('\n'),
            [
              EVIDENCE_TYPES[it.evidenceType ?? 'cash_receipt']?.label ?? it.evidenceType,
              it.receipts.length || it.receiptKey ? `แนบ ${it.receipts.length || 1} ไฟล์` : null,
            ]
              .filter(Boolean)
              .join('\n'),
            [reviewLabel(it.reviewStatus), it.reviewNote].filter(Boolean).join('\n'),
            num(it.whtAmount) > 0 ? money(it.whtAmount) : '',
            money(it.amount),
          ];
        }),
        {
          cells: ['', '', 'รวมใช้จริง', '', '', '', '', money(a.spentAmount)],
          bold: true,
          fill: true,
        },
      ]
    );
  } else {
    await pdf.paragraph('ยังไม่มีรายการใช้จ่าย', { size: 9, color: COLOR.muted });
  }

  pdf.y += 8;
  const diff = num(a.differenceAmount);
  await totals(pdf, [
    ['เงินทดรองที่รับ', money(a.requestedAmount)],
    ['ใช้จริง', money(a.spentAmount)],
    [
      diff > 0 ? 'คืนบริษัท' : diff < 0 ? 'บริษัทจ่ายเพิ่มให้พนักงาน' : 'ส่วนต่าง',
      money(Math.abs(diff)),
      { bold: true },
    ],
  ]);

  await heading(pdf, 'การเคลียร์และปิดรายการ');
  await pdf.fields([
    ['ส่งเคลียร์เมื่อ', dateTime(a.clearingSubmittedAt)],
    ['ผู้ตรวจอนุมัติบิล', a.clearingApprovedBy?.fullName ?? a.clearingApprovedBy?.email],
    ['อนุมัติบิลเมื่อ', dateTime(a.clearingApprovedAt)],
    ['คืนเงิน/จ่ายส่วนต่าง', dateTime(a.settledAt)],
    ['อ้างอิงส่วนต่าง', a.settlementRef],
    ['ใบเบิกชดเชยส่วนเกิน', a.reimbursementClaim?.claimNo],
    ['ปิดรายการเมื่อ', dateTime(a.completedAt)],
  ]);
  if (a.overspendReason) await pdf.fields([['เหตุผลที่ใช้เกิน', a.overspendReason]], { columns: 1 });

  await signatures(pdf, [
    { label: 'ผู้เบิก', name: personName(a.requester), date: date(a.submittedAt) },
    { label: 'ผู้อนุมัติ', name: a.approvedBy?.fullName, date: date(a.approvedAt) },
    { label: 'ผู้ตรวจบิล', name: a.clearingApprovedBy?.fullName, date: date(a.clearingApprovedAt) },
  ]);
  return finish(pdf);
}

// -----------------------------------------------------------------------------
// ใบขอซื้อ
// -----------------------------------------------------------------------------

async function renderPurchase(id) {
  const p = await prisma.purchaseRequest.findUnique({
    where: { id },
    include: {
      company: companyFields,
      requester: person,
      department: { select: { name: true } },
      approvedBy: user,
      items: { orderBy: { sortOrder: 'asc' } },
    },
  });
  if (!p) return null;

  const pdf = await ThaiPdf.create({ title: `ใบขอซื้อ ${p.prNumber}` });
  await letterhead(pdf, internalIssuer(p.company), {
    title: 'ใบขอซื้อ',
    titleEn: 'Purchase Request',
    meta: [
      ['เลขที่', p.prNumber],
      ['วันที่ขอ', date(p.submittedAt ?? p.createdAt)],
      ['ต้องการภายใน', date(p.neededBy)],
    ],
    stamp: { label: `สถานะ: ${PURCHASE_STATUS_LABEL[p.status] ?? p.status}` },
  });

  await pdf.fields([
    ['ผู้ขอซื้อ', personLine(p.requester)],
    ['แผนก', p.department?.name],
    ['ความเร่งด่วน', PRIORITY_LABEL[p.priority] ?? p.priority],
    ['ผู้ขายที่เสนอ', p.suggestedSupplier],
  ]);
  await pdf.fields(
    [
      ['เรื่อง', p.title],
      ['เหตุผลที่ขอซื้อ', p.justification],
    ],
    { columns: 1 }
  );
  pdf.y += 4;

  await pdf.table(
    [
      { label: '#', width: 0.35 },
      { label: 'รายการ', width: 4 },
      { label: 'จำนวน', width: 0.8, align: 'right' },
      { label: 'หน่วย', width: 0.8 },
      { label: 'ราคา/หน่วย', width: 1.2, align: 'right' },
      { label: 'จำนวนเงิน', width: 1.3, align: 'right' },
    ],
    p.items.map((it, i) => [
      String(i + 1),
      [it.name, it.spec, it.note].filter(Boolean).join('\n'),
      num(it.quantity).toLocaleString('th-TH'),
      it.unitLabel,
      money(it.unitPrice),
      money(it.lineTotal),
    ])
  );

  pdf.y += 8;
  const rows = [['รวมเป็นเงิน', money(p.subtotal)]];
  if (num(p.vatAmount) > 0) rows.push(['ภาษีมูลค่าเพิ่ม', money(p.vatAmount)]);
  rows.push(['รวมทั้งสิ้น', money(p.totalAmount), { bold: true }]);
  await totals(pdf, rows);
  await pdf.paragraph(`(${bahtText(p.totalAmount)})`, { size: 9, color: COLOR.soft, align: 'right' });

  await heading(pdf, 'การอนุมัติและการสั่งซื้อ');
  await pdf.fields([
    ['ผู้อนุมัติ', p.approvedBy?.fullName ?? p.approvedBy?.email],
    ['อนุมัติเมื่อ', dateTime(p.approvedAt)],
    ['สั่งซื้อ/โอนเงินเมื่อ', dateTime(p.orderedAt)],
    ['อ้างอิงการโอน', p.paymentRef],
    ['รับของเมื่อ', dateTime(p.receivedAt)],
    [
      'ไฟล์แนบ',
      [p.attachmentKey ? 'ใบเสนอราคา' : null, p.paymentSlipKey ? 'สลิปโอนเงิน' : null, p.receiptKey ? 'ใบเสร็จ' : null]
        .filter(Boolean)
        .join(' · ') || 'ไม่มี',
    ],
  ]);
  const notes = [
    ['เหตุผลการพิจารณา', p.decisionReason],
    ['หมายเหตุ', p.note],
  ];
  await pdf.fields(notes, { columns: 1 });

  await signatures(pdf, [
    { label: 'ผู้ขอซื้อ', name: personName(p.requester), date: date(p.submittedAt ?? p.createdAt) },
    { label: 'ผู้อนุมัติ', name: p.approvedBy?.fullName, date: date(p.approvedAt) },
    { label: 'ผู้สั่งซื้อ / จ่ายเงิน', date: date(p.orderedAt) },
  ]);
  return finish(pdf);
}

// -----------------------------------------------------------------------------
// เงินเดือน — สรุปทั้งรอบ ตามด้วยสลิปรายคน (หน้าละคน)
// -----------------------------------------------------------------------------

async function renderPayroll(id) {
  const p = await prisma.payrollPeriod.findUnique({
    where: { id },
    include: {
      company: companyFields,
      paidBy: user,
      payslips: {
        include: { employee: person, lines: { orderBy: { sortOrder: 'asc' } } },
      },
    },
  });
  if (!p) return null;
  const slips = p.payslips.slice().sort((x, y) => (x.employee?.employeeCode ?? '').localeCompare(y.employee?.employeeCode ?? ''));
  const issuer = internalIssuer(p.company);
  const periodLabel = formatPeriodTh(p.period);

  const pdf = await ThaiPdf.create({ title: `สรุปเงินเดือน ${p.period}` });
  await letterhead(pdf, issuer, {
    title: 'สรุปการจ่ายเงินเดือน',
    titleEn: 'Payroll Summary',
    meta: [
      ['รอบ', periodLabel],
      ['ช่วงคิดเงิน', `${date(p.periodStart)} – ${date(p.periodEnd)}`],
      ['วันจ่าย', date(p.payDate)],
    ],
    stamp: { label: `สถานะ: ${PAYROLL_STATUS_LABEL[p.status] ?? p.status}` },
  });

  const sumOf = (k) => slips.reduce((s, x) => s + num(x[k]), 0);
  await pdf.table(
    [
      { label: 'รหัส', width: 1.05 },
      { label: 'ชื่อ', width: 2.1 },
      { label: 'เงินเดือน', width: 1.05, align: 'right' },
      { label: 'ค่าล่วงเวลา', width: 1, align: 'right' },
      { label: 'เงินเพิ่ม', width: 0.95, align: 'right' },
      { label: 'รวมเงินได้', width: 1.05, align: 'right' },
      { label: 'ประกัน สังคม', width: 0.9, align: 'right' },
      { label: 'ภาษี', width: 0.9, align: 'right' },
      { label: 'หักอื่น', width: 0.9, align: 'right' },
      { label: 'สุทธิ', width: 1.05, align: 'right' },
    ],
    [
      ...slips.map((s) => [
        s.employee?.employeeCode ?? '',
        personName(s.employee) ?? '',
        money(s.baseSalary),
        money(s.overtimeAmount),
        money(s.allowanceTotal),
        money(s.grossPay),
        money(s.socialSecurity),
        money(s.withholdingTax),
        money(s.otherDeduction),
        money(s.netPay),
      ]),
      {
        cells: [
          '',
          `รวม ${slips.length} คน`,
          money(sumOf('baseSalary')),
          money(sumOf('overtimeAmount')),
          money(sumOf('allowanceTotal')),
          money(sumOf('grossPay')),
          money(sumOf('socialSecurity')),
          money(sumOf('withholdingTax')),
          money(sumOf('otherDeduction')),
          money(sumOf('netPay')),
        ],
        bold: true,
        fill: true,
      },
    ],
    { size: 7.5, padX: 3 }
  );

  pdf.y += 8;
  await totals(pdf, [
    ['เงินได้รวม', money(sumOf('grossPay'))],
    ['ประกันสังคมลูกจ้าง', money(sumOf('socialSecurity'))],
    ['ประกันสังคมนายจ้าง (สมทบเท่ากัน)', money(sumOf('socialSecurity'))],
    ['ภาษีหัก ณ ที่จ่าย (ภ.ง.ด.1)', money(sumOf('withholdingTax'))],
    ['จ่ายสุทธิ', money(sumOf('netPay')), { bold: true }],
  ]);

  await heading(pdf, 'การจ่ายเงิน');
  await pdf.fields([
    ['บันทึกจ่ายโดย', p.paidBy?.fullName ?? p.paidBy?.email],
    ['จ่ายเมื่อ', dateTime(p.paidAt)],
    ['ช่องทาง', PAY_METHOD_LABEL[p.payMethod] ?? p.payMethod],
    ['อ้างอิง', p.payRef],
  ]);
  if (p.paidNote || p.note) await pdf.fields([['หมายเหตุ', [p.paidNote, p.note].filter(Boolean).join('\n')]], { columns: 1 });

  // สลิปรายคน
  for (const s of slips) {
    await letterhead(pdf, issuer, {
      title: 'สลิปเงินเดือน',
      titleEn: 'Payslip',
      meta: [
        ['รอบ', periodLabel],
        ['วันจ่าย', date(p.payDate)],
      ],
    });
    await pdf.fields([
      ['พนักงาน', personName(s.employee)],
      ['รหัส', s.employee?.employeeCode],
      ['ตำแหน่ง', s.employee?.position],
      ['วันทำงาน', s.attendanceDays ? `${s.attendanceDays} วัน` : null],
    ]);
    pdf.y += 4;

    const earnings = [
      ['เงินเดือน', s.baseSalary],
      [`ค่าล่วงเวลา${num(s.overtimeHours) > 0 ? ` (${num(s.overtimeHours)} ชม.)` : ''}`, s.overtimeAmount],
      ...s.lines.filter((l) => l.kind === 'earning').map((l) => [l.label, l.amount]),
    ].filter(([, v]) => num(v) !== 0);
    const deductions = [
      ['ประกันสังคม', s.socialSecurity],
      ['ภาษีหัก ณ ที่จ่าย', s.withholdingTax],
      ...s.lines.filter((l) => l.kind === 'deduction').map((l) => [l.label, l.amount]),
    ].filter(([, v]) => num(v) !== 0);
    const n = Math.max(earnings.length, deductions.length, 1);
    await pdf.table(
      [
        { label: 'รายได้', width: 2.4 },
        { label: 'จำนวนเงิน', width: 1.2, align: 'right' },
        { label: 'รายการหัก', width: 2.4 },
        { label: 'จำนวนเงิน', width: 1.2, align: 'right' },
      ],
      [
        ...Array.from({ length: n }, (_, i) => [
          earnings[i]?.[0] ?? '',
          earnings[i] ? money(earnings[i][1]) : '',
          deductions[i]?.[0] ?? '',
          deductions[i] ? money(deductions[i][1]) : '',
        ]),
        { cells: ['รวมรายได้', money(s.grossPay), 'รวมรายการหัก', money(s.deductionTotal)], bold: true, fill: true },
      ]
    );
    pdf.y += 8;
    await totals(pdf, [['รับสุทธิ', money(s.netPay), { bold: true }]]);
    await pdf.paragraph(`(${bahtText(s.netPay)})`, { size: 9, color: COLOR.soft, align: 'right' });
    if (s.note) await pdf.fields([['หมายเหตุ', s.note]], { columns: 1 });
  }

  return finish(pdf);
}
