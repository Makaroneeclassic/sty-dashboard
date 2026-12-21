/**
 * แก้ไขเอกสารขาย + ประวัติการเปลี่ยนแปลง
 *
 * กติกาว่า "ใบไหนแก้ได้" อยู่ที่นี่ที่เดียว หน้าจอกับ API จึงตอบตรงกันเสมอ —
 * ปุ่มที่กดได้แต่เซิร์ฟเวอร์ปฏิเสธ (หรือกลับกัน) คือบั๊กที่ผู้ใช้เจอบ่อยที่สุด
 *
 * หลักคิดเรื่องการแก้:
 *   • แก้ได้เฉพาะ**ใบเสนอราคา** — ใบเสร็จ/ใบกำกับภาษีที่ออกเลขไปแล้วแก้ไม่ได้
 *     ตามประมวลรัษฎากร ต้องออกใบลดหนี้/ใบเพิ่มหนี้แทน
 *   • ใบที่ถูกแปลงเป็นใบเสร็จแล้ว หรือถูกยกเลิกแล้ว ล็อกทั้งใบ
 *   • ใบที่ลูกค้ายืนยันแล้ว/รับเงินแล้ว แก้ได้แต่ต้องมีสิทธิ์ออกเอกสารและต้องบอกเหตุผล
 *     เพราะมีงานที่เปิดจากใบนี้ไปแล้ว ตัวเลขที่เปลี่ยนกระทบของจริง
 *
 * ประวัติอ่านจาก audit_logs ไม่ได้เก็บตารางใหม่ — เอกสารหนึ่งใบมีร่องรอยที่เดียว
 */

import { formatBaht, formatDateTh } from './thai.js';
import { BUSINESS_LINES } from './business-line.js';
import { SALES_STATUS_LABEL } from './tax.js';

/** สถานะที่ถือว่า "ผูกพันแล้ว" — แก้ได้แต่ต้องมีสิทธิ์สูงขึ้นและต้องให้เหตุผล */
const COMMITTED_STATUSES = ['accepted', 'partial', 'paid', 'converted'];

/** ชนิดเอกสารที่แก้ไขหลังออกได้ */
const EDITABLE_TYPES = ['quotation', 'invoice'];

/**
 * ใบนี้แก้ได้ไหม
 *
 * @param {object} doc เอกสาร (ต้องมี docType, status, acceptedAt, convertedTo?)
 * @param {{edit: boolean, issue: boolean}} rights สิทธิ์ของผู้ใช้คนนี้
 * @returns {{ok: boolean, reason?: string, needsReason: boolean, committed: boolean}}
 */
export function editability(doc, rights = {}) {
  const committed = COMMITTED_STATUSES.includes(doc?.status) || Boolean(doc?.acceptedAt);
  const base = { needsReason: committed, committed };

  if (!doc) return { ok: false, reason: 'ไม่พบเอกสาร', ...base };
  /**
   * ใบเสนอราคากับใบแจ้งหนี้แก้ได้ · ใบเสร็จ/ใบกำกับภาษีแก้ไม่ได้
   *
   * ใบแจ้งหนี้ไม่ใช่เอกสารภาษี (เป็นแค่การเรียกเก็บเงิน) แก้รายการ/ราคาได้ถ้ายังเก็บเงินไม่ครบ
   * — เดิมล็อกไว้เหมือนใบเสร็จ คนจึงต้องยกเลิกแล้วออกใบใหม่ เลขที่ใบแจ้งหนี้เลยกระโดด
   * ใบเสร็จและใบกำกับภาษีเป็นหลักฐานทางภาษีที่ส่งให้ลูกค้าแล้ว ต้องออกใบลดหนี้เท่านั้น
   */
  if (!EDITABLE_TYPES.includes(doc.docType)) {
    return {
      ok: false,
      reason: 'ใบเสร็จและใบกำกับภาษีที่ออกแล้วแก้ไขไม่ได้ — ต้องออกใบลดหนี้แทน',
      ...base,
    };
  }
  /**
   * บิลจากหน้า POS ตัดสต็อกไปแล้ว — แก้รายการตรงนี้สต็อกจะไม่เปลี่ยนตาม (ยอดคลังกับบิลไม่ตรงกัน)
   * ต้องรับคืนด้วยใบลดหนี้ หรือยกเลิกบิล (คืนสต็อกให้) แล้วออกใหม่
   */
  if (doc.stockPosted) {
    return {
      ok: false,
      reason: 'บิลนี้ตัดสต็อกแล้ว แก้ไขไม่ได้ — รับคืนด้วยใบลดหนี้ หรือยกเลิกบิลแล้วออกใหม่ที่หน้าขายหน้าร้าน',
      ...base,
    };
  }
  if (doc.docType === 'invoice' && doc.status === 'paid') {
    return {
      ok: false,
      reason: 'ใบแจ้งหนี้ที่ชำระครบแล้วแก้ไม่ได้ — ถ้ายอดผิดให้ออกใบลดหนี้หรือใบแจ้งหนี้ใบใหม่',
      ...base,
    };
  }
  if (doc.status === 'cancelled') return { ok: false, reason: 'เอกสารนี้ถูกยกเลิกแล้ว', ...base };
  if (Array.isArray(doc.convertedTo) ? doc.convertedTo.length > 0 : doc.status === 'converted') {
    return { ok: false, reason: 'ใบนี้ถูกแปลงเป็นใบเสร็จแล้ว แก้ไขไม่ได้', ...base };
  }
  if (!rights.edit) return { ok: false, reason: 'ไม่มีสิทธิ์แก้เอกสารขาย', ...base };
  if (committed && !rights.issue) {
    return {
      ok: false,
      reason: 'ใบที่ลูกค้ายืนยันแล้ว แก้ได้เฉพาะผู้มีสิทธิ์ออกเอกสาร',
      ...base,
    };
  }
  return { ok: true, ...base };
}

// ---------- การเทียบก่อน/หลัง ------------------------------------------------

/** ชื่อไทยของช่องที่ติดตามการเปลี่ยนแปลง — ช่องที่ไม่อยู่ในนี้จะไม่ถูกบันทึกลงประวัติ */
export const FIELD_LABELS = {
  customerName: 'ชื่อลูกค้า',
  customerTaxId: 'เลขประจำตัวผู้เสียภาษี',
  customerBranch: 'สาขา',
  customerAddress: 'ที่อยู่ลูกค้า',
  customerPhone: 'โทรศัพท์',
  customerEmail: 'อีเมล',
  contactPerson: 'ผู้ติดต่อ',
  issueDate: 'วันที่ออก',
  hideIssueDate: 'ไม่ระบุวันที่บนเอกสาร',
  validUntil: 'ยืนราคาถึง',
  dueDate: 'ครบกำหนดชำระ',
  vatMode: 'รูปแบบ VAT',
  vatRate: 'อัตรา VAT',
  discountAmount: 'ส่วนลดท้ายบิล',
  withholdingRate: 'หัก ณ ที่จ่าย',
  depositPercent: 'มัดจำ',
  subtotal: 'รวมเป็นเงิน',
  vatAmount: 'ภาษีมูลค่าเพิ่ม',
  grandTotal: 'รวมทั้งสิ้น',
  netPayable: 'ยอดชำระสุทธิ',
  notes: 'หมายเหตุถึงลูกค้า',
  terms: 'เงื่อนไข',
  internalNotes: 'บันทึกภายใน',
  businessLine: 'สายธุรกิจ',
  status: 'สถานะ',
  itemCount: 'จำนวนรายการ',
  items: 'รายการในใบ',
};

const MONEY_FIELDS = ['discountAmount', 'subtotal', 'vatAmount', 'grandTotal', 'netPayable'];
const PERCENT_FIELDS = ['vatRate', 'withholdingRate', 'depositPercent'];
const DATE_FIELDS = ['issueDate', 'validUntil', 'dueDate'];

const VAT_MODE_LABEL = {
  none: 'ไม่มี VAT',
  exclusive: 'ราคายังไม่รวม VAT',
  inclusive: 'ราคารวม VAT แล้ว',
};

/**
 * ภาพนิ่งของเอกสารสำหรับเก็บลงประวัติ
 *
 * เก็บเฉพาะช่องที่คนอ่านประวัติสนใจ ไม่ใช่ทั้งแถว — ประวัติที่ยาวเกินไปคือประวัติ
 * ที่ไม่มีใครอ่าน และ audit_logs จะบวมโดยไม่ได้อะไรเพิ่ม
 */
export function snapshotDocument(doc, items = doc?.items ?? []) {
  const num = (v) => (v == null ? null : Number(v));
  const date = (v) => (v ? new Date(v).toISOString().slice(0, 10) : null);
  return {
    customerName: doc.customerName ?? null,
    customerTaxId: doc.customerTaxId ?? null,
    customerBranch: doc.customerBranch ?? null,
    customerAddress: doc.customerAddress ?? null,
    customerPhone: doc.customerPhone ?? null,
    customerEmail: doc.customerEmail ?? null,
    contactPerson: doc.contactPerson ?? null,
    issueDate: date(doc.issueDate),
    // null แทน false — ภาพนิ่งเก่าไม่มีช่องนี้ จะได้ไม่ขึ้นประวัติว่าเปลี่ยนทั้งที่ไม่ได้แตะ
    hideIssueDate: doc.hideIssueDate ? true : null,
    validUntil: date(doc.validUntil),
    dueDate: date(doc.dueDate),
    vatMode: doc.vatMode ?? 'none',
    vatRate: num(doc.vatRate),
    discountAmount: num(doc.discountAmount),
    withholdingRate: num(doc.withholdingRate),
    depositPercent: num(doc.depositPercent),
    subtotal: num(doc.subtotal),
    vatAmount: num(doc.vatAmount),
    grandTotal: num(doc.grandTotal),
    netPayable: num(doc.netPayable),
    notes: doc.notes ?? null,
    terms: doc.terms ?? null,
    internalNotes: doc.internalNotes ?? null,
    businessLine: doc.businessLine ?? null,
    status: doc.status ?? null,
    itemCount: items.length,
    items: items.map((i) => ({
      name: i.name,
      quantity: num(i.quantity),
      unitLabel: i.unitLabel ?? null,
      unitPrice: num(i.unitPrice),
      lineTotal: num(i.lineTotal),
    })),
  };
}

/** แปลงค่าดิบเป็นข้อความที่คนอ่านรู้เรื่อง */
export function formatFieldValue(field, value) {
  if (field === 'hideIssueDate') return value ? 'เว้นว่างไว้เขียนเอง' : 'พิมพ์วันที่';
  if (value == null || value === '') return '—';
  if (field === 'items') return `${Array.isArray(value) ? value.length : 0} รายการ`;
  if (MONEY_FIELDS.includes(field)) return formatBaht(value);
  if (PERCENT_FIELDS.includes(field)) return `${Number(value)}%`;
  if (DATE_FIELDS.includes(field)) return formatDateTh(value);
  if (field === 'vatMode') return VAT_MODE_LABEL[value] ?? value;
  if (field === 'status') return SALES_STATUS_LABEL[value] ?? value;
  if (field === 'businessLine') return BUSINESS_LINES[value]?.label ?? value;
  return String(value);
}

const sameValue = (a, b) => {
  if (a == null && b == null) return true;
  if (typeof a === 'number' || typeof b === 'number') return Number(a ?? 0) === Number(b ?? 0);
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
};

/**
 * ช่องที่เปลี่ยนไประหว่างสองภาพนิ่ง
 * @returns {Array<{field: string, label: string, from: any, to: any}>}
 */
export function diffSnapshots(before, after) {
  const out = [];
  for (const field of Object.keys(FIELD_LABELS)) {
    if (!(field in (after ?? {})) && !(field in (before ?? {}))) continue;
    const a = before?.[field];
    const b = after?.[field];
    if (sameValue(a, b)) continue;
    out.push({ field, label: FIELD_LABELS[field], from: a ?? null, to: b ?? null });
  }
  return out;
}

/**
 * สรุปการเปลี่ยนแปลงของรายการในใบเป็นบรรทัดที่อ่านรู้เรื่อง
 *
 * เทียบด้วยชื่อรายการ ไม่ใช่ตำแหน่ง — สลับลำดับบรรทัดไม่ควรนับว่าแก้ไข
 */
export function diffItems(before = [], after = []) {
  const key = (i) => (i?.name ?? '').trim();
  const beforeMap = new Map(before.map((i) => [key(i), i]));
  const afterMap = new Map(after.map((i) => [key(i), i]));
  const lines = [];

  for (const [name, item] of afterMap) {
    const old = beforeMap.get(name);
    if (!old) {
      lines.push({ kind: 'added', name, detail: `${item.quantity} × ${formatBaht(item.unitPrice)}` });
      continue;
    }
    const bits = [];
    if (!sameValue(old.quantity, item.quantity)) bits.push(`จำนวน ${old.quantity} → ${item.quantity}`);
    if (!sameValue(old.unitPrice, item.unitPrice)) {
      bits.push(`ราคา ${formatBaht(old.unitPrice)} → ${formatBaht(item.unitPrice)}`);
    }
    if (bits.length) lines.push({ kind: 'changed', name, detail: bits.join(' · ') });
  }

  for (const [name, item] of beforeMap) {
    if (!afterMap.has(name)) {
      lines.push({ kind: 'removed', name, detail: formatBaht(item.lineTotal) });
    }
  }
  return lines;
}

// ---------- ประวัติ -----------------------------------------------------------

/** ชื่อไทยของเหตุการณ์ในประวัติ (คีย์ = action ใน audit_logs) */
export const HISTORY_LABELS = {
  'sales.create': 'ออกเอกสาร',
  'sales.aiDraft': 'ให้ AI ร่างเอกสาร',
  'sales.update': 'แก้ไขเอกสาร',
  'sales.setBusinessLine': 'เปลี่ยนสายธุรกิจ',
  'sales.confirm': 'ยืนยันแทนลูกค้า',
  'sales.customer_accept': 'ลูกค้าเซ็นรับผ่านลิงก์',
  'sales.share': 'เปิดลิงก์ให้ลูกค้าเซ็น',
  'sales.email': 'ส่งอีเมลให้ลูกค้า',
  'sales.convert': 'แปลงเป็นใบเสร็จ',
  'sales.cancel': 'ยกเลิกเอกสาร',
  'sales.payment.record': 'บันทึกรับเงิน',
  'sales.payment.delete': 'ลบรายการรับเงิน',
  'sales.followUp': 'บันทึกการติดตามหนี้',
  'sales.etax.export': 'ส่งออกไฟล์ e-Tax',
};

export function historyLabel(action) {
  return HISTORY_LABELS[action] ?? action;
}

/**
 * แปลงแถว audit_logs เป็นรายการสำหรับหน้าประวัติ
 *
 * แถว sales.update จะมี before/after เป็นภาพนิ่งเต็ม จึงกางเป็น diff รายช่องได้
 * แถวอื่นแสดงเป็นเหตุการณ์เฉย ๆ พร้อมรายละเอียดสั้น ๆ ที่บันทึกไว้ตอนนั้น
 */
export function buildHistory(rows = []) {
  return rows.map((row) => {
    const isUpdate = row.action === 'sales.update';
    const changes = isUpdate ? diffSnapshots(row.before, row.after).filter((c) => c.field !== 'items') : [];
    const itemChanges = isUpdate ? diffItems(row.before?.items ?? [], row.after?.items ?? []) : [];
    return {
      id: row.id,
      at: row.createdAt,
      action: row.action,
      label: historyLabel(row.action),
      actor: row.user?.fullName ?? row.actorEmail ?? 'ระบบ',
      reason: row.after?.reason ?? null,
      changes,
      itemChanges,
      // เหตุการณ์ที่ไม่ใช่การแก้ไข เก็บรายละเอียดไว้ต่างกันไป — ปล่อยให้หน้าจอเลือกแสดง
      detail: isUpdate ? null : summariseEvent(row),
    };
  });
}

function summariseEvent(row) {
  const after = row.after ?? {};
  switch (row.action) {
    case 'sales.create':
      return after.total != null ? `ยอด ${formatBaht(after.total)}` : null;
    case 'sales.setBusinessLine':
      return `${formatFieldValue('businessLine', row.before?.businessLine)} → ${formatFieldValue(
        'businessLine',
        after.businessLine
      )}`;
    case 'sales.confirm':
      return after.channel ?? null;
    case 'sales.convert':
      return after.from && after.to ? `${after.from} → ${after.to}` : null;
    case 'sales.cancel':
      return after.reason ?? null;
    case 'sales.payment.record':
      return after.amount != null ? formatBaht(after.amount) : null;
    case 'sales.email':
      return after.to ?? null;
    default:
      return null;
  }
}
