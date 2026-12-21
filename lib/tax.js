/**
 * ภาษีและเอกสารขาย — คณิตศาสตร์ทั้งหมดของใบเสนอราคา / ใบกำกับภาษี
 *
 * บริษัทที่ **ไม่ได้จดทะเบียน VAT** จะออกได้แค่ "ใบเสร็จรับเงิน" ธรรมดา
 * บริษัทที่จดแล้วจะออก "ใบกำกับภาษี" ได้ และเลือกได้ว่าราคาที่กรอก
 * รวม VAT แล้วหรือยัง (inclusive / exclusive) — ค่าตั้งต้นมาจากหน้าตั้งค่าบริษัท
 *
 * ฟังก์ชันชุดนี้ถูกเรียกทั้งจากฟอร์มในเบราว์เซอร์และจาก route handler
 * ยอดที่ผู้ใช้เห็นตอนกรอกจึงตรงกับยอดที่บันทึกลงฐานข้อมูลเสมอ
 */

import { ceToBe } from './thai.js';

/**
 * เงื่อนไขตั้งต้นของใบเสนอราคา
 *
 * ใช้เมื่อบริษัทยังไม่ได้ตั้งเงื่อนไขของตัวเอง — บริษัทที่เพิ่งเปิดจะได้ข้อความที่
 * ใช้ได้จริงทันที ไม่ใช่ช่องว่างที่ต้องมานั่งคิดเองว่าควรเขียนอะไร
 *
 * แก้รายบริษัทได้ที่ ตั้งค่า → ข้อมูลบริษัท → หัวเอกสาร
 */
export const DEFAULT_QUOTATION_TERMS = [
  '1. ราคานี้ยืนราคา 7 วัน นับจากวันที่ออกเอกสาร',
  '2. ชำระมัดจำ 50% ก่อนเริ่มงาน ส่วนที่เหลือชำระเมื่อส่งมอบงาน',
].join('\n');

/**
 * เอกสารที่ส่งลิงก์ให้ลูกค้าเซ็นได้ และคำที่ลูกค้าเห็น
 *
 * เซ็นใบเสนอราคา = ตกลงสั่งซื้อ · ใบแจ้งหนี้ = รับวางบิล · ใบเสร็จ/ใบกำกับภาษี = รับเอกสาร
 * คนละความหมายทางธุรกิจ ใช้คำเดียวกันแล้วลูกค้าเข้าใจผิดว่ากำลังตกลงอะไรอยู่
 * (ใบลดหนี้ไม่อยู่ในชุดนี้ — ส่งเป็นไฟล์ตามปกติ)
 */
export const CUSTOMER_SIGN = {
  quotation: { action: 'ยืนยันใบเสนอราคา', role: 'ผู้สั่งซื้อ / ผู้อนุมัติ', canReject: true },
  invoice: { action: 'เซ็นรับใบแจ้งหนี้', role: 'ผู้รับวางบิล', canReject: true },
  receipt: { action: 'เซ็นรับใบเสร็จรับเงิน', role: 'ผู้รับเอกสาร', canReject: false },
  tax_invoice: { action: 'เซ็นรับใบกำกับภาษี', role: 'ผู้รับเอกสาร', canReject: false },
  receipt_tax_invoice: { action: 'เซ็นรับใบเสร็จรับเงิน/ใบกำกับภาษี', role: 'ผู้รับเอกสาร', canReject: false },
};
export const CUSTOMER_SIGN_TYPES = Object.keys(CUSTOMER_SIGN);

export const SALES_DOC_TYPES = {
  quotation: {
    key: 'quotation',
    labelTh: 'ใบเสนอราคา',
    labelEn: 'Quotation',
    prefixField: 'quotationPrefix',
    needsVatRegistration: false,
  },
  invoice: {
    key: 'invoice',
    labelTh: 'ใบแจ้งหนี้',
    labelEn: 'Invoice',
    prefixField: 'invoicePrefix',
    needsVatRegistration: false,
  },
  receipt: {
    key: 'receipt',
    labelTh: 'ใบเสร็จรับเงิน',
    labelEn: 'Receipt',
    prefixField: 'receiptPrefix',
    needsVatRegistration: false,
  },
  tax_invoice: {
    key: 'tax_invoice',
    labelTh: 'ใบกำกับภาษี',
    labelEn: 'Tax Invoice',
    prefixField: 'taxInvoicePrefix',
    needsVatRegistration: true,
  },
  receipt_tax_invoice: {
    key: 'receipt_tax_invoice',
    labelTh: 'ใบเสร็จรับเงิน/ใบกำกับภาษี',
    labelEn: 'Receipt / Tax Invoice',
    prefixField: 'taxInvoicePrefix',
    needsVatRegistration: true,
  },
  credit_note: {
    key: 'credit_note',
    labelTh: 'ใบลดหนี้',
    labelEn: 'Credit Note',
    // ลำดับเลขแยกจากใบกำกับภาษี — ใบลดหนี้ปนอยู่ในเลข TIV ทำให้ตรวจเลขใบกำกับต่อเนื่องไม่ได้
    prefixField: 'creditNotePrefix',
    needsVatRegistration: true,
  },
};

/**
 * ชนิดเอกสารที่พิมพ์ช่องวันที่ว่างไว้เขียนเองได้ (hideIssueDate)
 *
 * ใบเสร็จ ใบกำกับภาษี และใบลดหนี้ไม่อยู่ในชุดนี้ — กฎหมายบังคับให้ระบุวันที่
 * (ป.รัษฎากร ม.86/4, 105) เว้นว่างแล้วใช้เป็นหลักฐานไม่ได้
 */
export const BLANK_DATE_DOC_TYPES = ['quotation', 'invoice'];

/** เอกสารใบนี้ต้องพิมพ์ช่องวันที่ว่างหรือไม่ */
export function blankIssueDate(doc) {
  return Boolean(doc?.hideIssueDate) && BLANK_DATE_DOC_TYPES.includes(doc?.docType);
}

/** ช่องวันที่ว่างบนเอกสาร ไว้เขียนด้วยมือ */
export const BLANK_DATE_TEXT = '……/……/……';

export const SALES_STATUS_LABEL = {
  draft: 'ร่าง',
  sent: 'ส่งให้ลูกค้าแล้ว',
  accepted: 'ลูกค้ายืนยันแล้ว',
  rejected: 'ลูกค้าปฏิเสธ',
  expired: 'เลยวันยืนราคา',
  converted: 'แปลงเป็นใบเสร็จแล้ว',
  paid: 'ชำระครบแล้ว',
  partial: 'ชำระบางส่วน',
  cancelled: 'ยกเลิก',
};

/** ชนิดเอกสารที่บริษัทนี้ออกได้ ขึ้นกับว่าจดทะเบียน VAT หรือยัง */
export function availableDocTypes(company) {
  return Object.values(SALES_DOC_TYPES).filter(
    (t) => !t.needsVatRegistration || company?.vatRegistered
  );
}

// -----------------------------------------------------------------------------
// การคำนวณยอดเงิน
// -----------------------------------------------------------------------------

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/** ยอดต่อบรรทัด = (จำนวน × ราคาต่อหน่วย) − ส่วนลดของบรรทัดนั้น */
export function lineTotalOf(item) {
  const qty = Number(item?.quantity ?? 0);
  const price = Number(item?.unitPrice ?? 0);
  const discount = Number(item?.discountAmount ?? 0);
  return round2(qty * price - discount);
}

/**
 * รวมยอดทั้งใบ
 *
 * vatMode:
 *   none      — ไม่คิด VAT เลย (บริษัทไม่ได้จดทะเบียน)
 *   exclusive — ราคายังไม่รวม VAT, VAT = ฐาน × อัตรา แล้วบวกเพิ่ม
 *   inclusive — ราคารวม VAT แล้ว, ถอด VAT = ยอด × อัตรา ÷ (100 + อัตรา)
 *
 * @param {{items: Array, discountAmount?: number, vatMode?: string, vatRate?: number,
 *          withholdingRate?: number, depositPercent?: number, depositAmount?: number, paidAmount?: number}} input
 *
 * มัดจำกรอกได้สองแบบ: เป็น % (depositPercent) หรือเป็นจำนวนเงินตายตัว (depositAmount, ใช้เมื่อไม่มี %)
 * — % ตามยอดเมื่อแก้รายการ · จำนวนเงินคงที่ (ไม่เกินยอดรวม)
 */
export function summariseDocument({
  items = [],
  discountAmount = 0,
  vatMode = 'none',
  vatRate = 0,
  withholdingRate = null,
  depositPercent = null,
  depositAmount: fixedDeposit = null,
  paidAmount = 0,
}) {
  const lines = items.map((i) => ({ ...i, lineTotal: lineTotalOf(i) }));
  const subtotal = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
  const discount = round2(Math.min(Number(discountAmount ?? 0), subtotal));
  const afterDiscount = round2(subtotal - discount);

  // รายการที่ยกเว้น VAT ไม่ถูกนำมาคิดฐานภาษี
  const exemptTotal = round2(lines.filter((l) => l.isVatExempt).reduce((s, l) => s + l.lineTotal, 0));
  const taxableGross = round2(Math.max(0, afterDiscount - exemptTotal));

  const rate = Number(vatRate ?? 0);
  let vatBase = 0;
  let vatAmount = 0;
  let grandTotal = afterDiscount;

  if (vatMode === 'exclusive' && rate > 0) {
    vatBase = taxableGross;
    vatAmount = round2(vatBase * (rate / 100));
    grandTotal = round2(afterDiscount + vatAmount);
  } else if (vatMode === 'inclusive' && rate > 0) {
    // ราคารวม VAT แล้ว — ถอดออกมาแสดง ยอดสุทธิไม่เปลี่ยน
    vatAmount = round2(taxableGross * (rate / (100 + rate)));
    vatBase = round2(taxableGross - vatAmount);
    grandTotal = afterDiscount;
  }

  // หัก ณ ที่จ่ายคิดจากฐานก่อน VAT เสมอ (ตามหลักปฏิบัติกรมสรรพากร)
  const whRate = withholdingRate == null ? null : Number(withholdingRate);
  const whBase = vatMode === 'none' ? afterDiscount : vatBase + exemptTotal;
  const withholdingAmount = whRate ? round2(whBase * (whRate / 100)) : 0;

  const netPayable = round2(grandTotal - withholdingAmount);
  const depositAmount = depositPercent
    ? round2(grandTotal * (Number(depositPercent) / 100))
    : Number(fixedDeposit) > 0
      ? round2(Math.min(Number(fixedDeposit), grandTotal))
      : 0;
  const paid = round2(Number(paidAmount ?? 0));

  return {
    lines,
    subtotal,
    discountAmount: discount,
    exemptTotal,
    vatMode,
    vatRate: rate,
    vatBase,
    vatAmount,
    grandTotal,
    withholdingRate: whRate,
    withholdingAmount,
    netPayable,
    depositAmount,
    paidAmount: paid,
    outstanding: round2(netPayable - paid),
  };
}

/** ค่าตั้งต้น VAT ของบริษัท ใช้ตอนเปิดฟอร์มเอกสารใหม่ */
export function defaultVatFor(company) {
  if (!company?.vatRegistered) return { vatMode: 'none', vatRate: 0 };
  return {
    vatMode: company.priceIncludesVat ? 'inclusive' : 'exclusive',
    vatRate: Number(company.vatRate ?? 7),
  };
}

// -----------------------------------------------------------------------------
// เลขที่เอกสาร
// -----------------------------------------------------------------------------

/**
 * ออกเลขที่เอกสารถัดไปภายในทรานแซกชันเดียวกับที่สร้างเอกสาร
 * รูปแบบ: <PREFIX>-<ปี>-<ลำดับ 4 หลัก> เช่น QT-2569-0001
 *
 * ตัวนับอยู่ในตาราง document_counters แยกตาม (บริษัท, ชนิด, ปี)
 * การอ่าน–บวก–เขียนอยู่ในทรานแซกชันเดียว เลขจึงไม่ซ้ำแม้มีคนกดพร้อมกัน
 *
 * กรณีที่ตัวนับกับเอกสารจริงไม่ตรงกัน — เช่น ข้อมูลถูก seed หรือย้ายเข้ามาจาก
 * ระบบอื่นโดยไม่ผ่านตัวนับ — การสร้างตัวนับครั้งแรกจะไล่ดูเลขสูงสุดที่มีอยู่จริง
 * ก่อนเสมอ ไม่งั้นใบแรกที่ออกจะไปชนเลขเดิมทันที
 *
 * @param {import('@prisma/client').Prisma.TransactionClient} tx
 */
export async function nextDocNumber(tx, { company, docType, issueDate = new Date() }) {
  const meta = SALES_DOC_TYPES[docType];
  if (!meta) throw new Error(`ไม่รู้จักชนิดเอกสาร: ${docType}`);

  const calendarYear = new Date(issueDate).getFullYear();
  const displayYear = company.numberUsesBuddhistYear ? ceToBe(calendarYear) : calendarYear;
  const prefix = company[meta.prefixField] || meta.key.slice(0, 3).toUpperCase();
  const numberPrefix = `${prefix}-${displayYear}-`;

  // เอกสารหลายชนิดใช้คำนำหน้าเดียวกัน (ใบกำกับภาษี / ใบเสร็จ+ใบกำกับภาษี / ใบลดหนี้)
  // จึงต้องใช้ตัวนับตัวเดียวกัน ไม่งั้นสองชนิดจะออกเลขชนกันเอง
  const counterType = COUNTER_TYPE_BY_PREFIX_FIELD[meta.prefixField] ?? docType;

  const existing = await tx.documentCounter.findUnique({
    where: { companyId_docType_year: { companyId: company.id, docType: counterType, year: calendarYear } },
  });

  let nextNumber;
  if (existing) {
    const updated = await tx.documentCounter.update({
      where: { id: existing.id },
      data: { lastNumber: { increment: 1 } },
    });
    nextNumber = updated.lastNumber;
  } else {
    // ตัวนับยังไม่มี — เริ่มจากเลขสูงสุดที่มีอยู่จริงในตารางเอกสาร
    const highest = await tx.salesDocument.findFirst({
      where: { companyId: company.id, docNumber: { startsWith: numberPrefix } },
      orderBy: { docNumber: 'desc' },
      select: { docNumber: true },
    });
    const highestSeq = highest ? Number(highest.docNumber.slice(numberPrefix.length)) || 0 : 0;

    nextNumber = highestSeq + 1;
    await tx.documentCounter.create({
      data: { companyId: company.id, docType: counterType, year: calendarYear, lastNumber: nextNumber },
    });
  }

  return `${numberPrefix}${String(nextNumber).padStart(4, '0')}`;
}

/** คำนำหน้าเดียวกัน = ตัวนับเดียวกัน */
const COUNTER_TYPE_BY_PREFIX_FIELD = {
  quotationPrefix: 'quotation',
  invoicePrefix: 'invoice',
  receiptPrefix: 'receipt',
  taxInvoicePrefix: 'tax_invoice',
  creditNotePrefix: 'credit_note',
};

/** เลขที่ตัวอย่างสำหรับแสดงในหน้าตั้งค่า (ไม่กินเลขจริง) */
export function previewDocNumber(company, docType) {
  const meta = SALES_DOC_TYPES[docType];
  if (!meta || !company) return '-';
  const year = new Date().getFullYear();
  const displayYear = company.numberUsesBuddhistYear ? ceToBe(year) : year;
  const prefix = company[meta.prefixField] || 'DOC';
  return `${prefix}-${displayYear}-0001`;
}

// -----------------------------------------------------------------------------
// หัวเอกสาร
// -----------------------------------------------------------------------------

/**
 * Snapshot ข้อมูลบริษัทลงบนเอกสาร ณ วันที่ออก
 * เอกสารทางบัญชีที่ออกไปแล้วต้องไม่เปลี่ยนตามข้อมูลบริษัทที่แก้ทีหลัง
 */
export function buildIssuerSnapshot(company) {
  if (!company) return null;
  return {
    name: company.legalName || company.name,
    nameEn: company.nameEn ?? null,
    taxId: company.taxId ?? null,
    branchName: company.branchName ?? null,
    branchCode: company.branchCode ?? null,
    address: composeAddress(company),
    phone: company.phone ?? null,
    email: company.email ?? null,
    website: company.website ?? null,
    logoKey: company.logoKey ?? null,
    signatureKey: company.signatureKey ?? null,
    stampKey: company.stampKey ?? null,
    authorizedSigner: company.authorizedSigner ?? null,
    signerPosition: company.signerPosition ?? null,
    bankName: company.bankName ?? null,
    bankAccountName: company.bankAccountName ?? null,
    bankAccountNo: company.bankAccountNo ?? null,
    vatRegistered: Boolean(company.vatRegistered),
  };
}

/** ที่อยู่บรรทัดเดียวจากฟิลด์แยก — ใช้ทั้งบนหัวเอกสารและในหน้าตั้งค่า */
export function composeAddress(company) {
  if (!company) return null;
  const parts = [
    company.addressLine,
    company.subDistrict ? `แขวง/ตำบล${company.subDistrict}` : null,
    company.district ? `เขต/อำเภอ${company.district}` : null,
    company.province ?? null,
    company.postalCode ?? null,
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : (company.address ?? null);
}

// -----------------------------------------------------------------------------
// จำนวนเงินเป็นตัวอักษร (บังคับบนใบกำกับภาษี)
// -----------------------------------------------------------------------------

const THAI_DIGITS = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const THAI_PLACES = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน', 'ล้าน'];

/** อ่านจำนวนเต็มเป็นภาษาไทย รองรับหลักล้านซ้อน */
function readInteger(value) {
  const n = Math.floor(Math.abs(Number(value)));
  if (n === 0) return 'ศูนย์';

  const chunks = [];
  let rest = n;
  while (rest > 0) {
    chunks.push(rest % 1_000_000);
    rest = Math.floor(rest / 1_000_000);
  }

  return chunks
    .map((chunk, index) => (chunk === 0 ? '' : readChunk(chunk) + (index > 0 ? 'ล้าน' : '')))
    .reverse()
    .join('');
}

/** อ่านตัวเลขไม่เกิน 6 หลัก ตามกฎ "เอ็ด" และ "ยี่สิบ" */
function readChunk(chunk) {
  const digits = String(chunk).split('').map(Number);
  const length = digits.length;
  let out = '';

  digits.forEach((digit, i) => {
    const place = length - i - 1;
    if (digit === 0) return;

    if (place === 1) {
      // หลักสิบ: 1 -> "สิบ", 2 -> "ยี่สิบ"
      out += digit === 1 ? 'สิบ' : `${THAI_DIGITS[digit]}สิบ`;
    } else if (place === 0 && digit === 1 && length > 1) {
      out += 'เอ็ด';
    } else {
      out += `${THAI_DIGITS[digit]}${THAI_PLACES[place]}`;
    }
  });

  return out;
}

/**
 * "หนึ่งหมื่นสองพันห้าร้อยบาทถ้วน" / "…บาทห้าสิบสตางค์"
 * ใบกำกับภาษีตามประมวลรัษฎากรต้องแสดงจำนวนเงินเป็นตัวอักษร
 */
export function bahtText(amount) {
  const value = round2(Math.abs(Number(amount ?? 0)));
  const baht = Math.floor(value);
  const satang = Math.round((value - baht) * 100);

  const sign = Number(amount) < 0 ? 'ลบ' : '';
  const bahtWords = `${readInteger(baht)}บาท`;
  const satangWords = satang === 0 ? 'ถ้วน' : `${readInteger(satang)}สตางค์`;

  return `${sign}${bahtWords}${satangWords}`;
}
