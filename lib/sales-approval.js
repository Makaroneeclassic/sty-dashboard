/**
 * กติกา "ใบเสนอราคา / ใบแจ้งหนี้ ต้องผ่านการอนุมัติก่อนถึงมือลูกค้า"
 *
 * ยอดไม่เกิน AUTO_APPROVE_LIMIT (100,000) ระบบอนุมัติและประทับลายเซ็นให้เอง (lib/sales-auto-approve.js)
 * ยอดเกินนั้น เจ้าของหรือผู้บริหาร (สิทธิ์ sales.approve) กด "อนุมัติ" แล้ว
 * ระบบประทับลายเซ็นผู้มีอำนาจของบริษัทที่อัปโหลดไว้ลงช่อง "ผู้มีอำนาจลงนาม" และบันทึก
 * ว่าใครอนุมัติ เมื่อไร (internalSignedAt · internalSignerNote · audit log)
 *
 * ก่อนอนุมัติ: พิมพ์ / บันทึก JPG / ส่งอีเมล / แชร์ลิงก์ / ทำเครื่องหมายส่งแล้ว /
 * ยืนยันแทนลูกค้า ทำไม่ได้ทั้งหมด — ทุกทางที่ใบจะออกไปถึงลูกค้าถูกปิด
 *
 * ทั้งฝั่งหน้าจอและฝั่ง API อ่านกติกาจากไฟล์นี้ไฟล์เดียว — ถ้าแยกกันเขียน หน้าจอ
 * จะโชว์ปุ่มที่กดแล้วโดนปฏิเสธ หรือแย่กว่านั้นคือปล่อยให้ทำสิ่งที่ไม่ควรทำได้
 *
 * (ชื่อฟังก์ชัน *ExecutiveSignature* คงไว้ตามของเดิม — สมัยที่กติกานี้ใช้เฉพาะใบที่เกิน
 * 10,000 บาทและต้องเซ็นผ่านลิงก์ ตอนนี้ "เซ็นแล้ว" กับ "อนุมัติแล้ว" คือสิ่งเดียวกัน)
 */

/**
 * ชนิดเอกสารที่ต้องอนุมัติ
 *
 * ใบเสนอราคาคือราคาที่เสนอ ใบแจ้งหนี้คือการเรียกเก็บจริง — ทั้งสองอย่างผูกพัน
 * บริษัทกับลูกค้า ส่วนใบเสร็จ ใบกำกับภาษี และใบลดหนี้ออกตามสิ่งที่เกิดขึ้นแล้ว
 * (รับเงินแล้ว · ลดหนี้ตามที่ตกลงแล้ว) การบล็อกจะทำให้ออกหลักฐานการรับเงินไม่ได้
 */
export const EXEC_SIGNATURE_DOC_TYPES = ['quotation', 'invoice'];

/** สถานะที่ใบยังไม่ได้ไปถึงลูกค้าจริง — หลังจากนี้ (ลูกค้ายืนยัน · รับเงิน · แปลงแล้ว) ไม่ต้องขออนุมัติย้อน */
const APPROVAL_STATUSES = ['draft', 'sent'];

/**
 * วงเงินอนุมัติอัตโนมัติ — ใบเสนอราคา/ใบแจ้งหนี้ที่ยอดรวม (grandTotal รวม VAT) ไม่เกินนี้
 * ระบบประทับลายเซ็นผู้มีอำนาจให้เองทันที ไม่ต้องรอเจ้าของ/ผู้บริหารกด (lib/sales-auto-approve.js)
 * เกินนี้ยังต้องกด "อนุมัติ" ตามเดิม
 */
export const AUTO_APPROVE_LIMIT = 100_000;

/** ยอดนี้ระบบอนุมัติเองได้ไหม */
export function autoApprovable(doc) {
  return documentAmount(doc) <= AUTO_APPROVE_LIMIT;
}

export function documentAmount(doc) {
  return Number(doc?.grandTotal ?? 0);
}

/**
 * ใบนี้อยู่ใต้กติกาอนุมัติไหม
 *
 * ยกเว้น:
 *   • บิลขายเชื่อจาก POS (stockPosted) — แคชเชียร์ออกตอนส่งของแล้ว ไม่ใช่ข้อเสนอที่รออนุมัติ
 *     ถ้าบล็อก ร้านจะพิมพ์ใบส่งของให้ลูกค้าที่หน้าเคาน์เตอร์ไม่ได้
 *   • ใบที่ลูกค้ายืนยัน / รับเงิน / แปลงไปแล้ว — เลยขั้นที่ต้องอนุมัติมาแล้ว (รวมใบเก่าก่อนมีกติกานี้)
 */
export function requiresExecutiveSignature(doc) {
  if (!EXEC_SIGNATURE_DOC_TYPES.includes(doc?.docType)) return false;
  if (doc?.stockPosted) return false;
  if (doc?.acceptedAt) return false;
  return APPROVAL_STATUSES.includes(doc?.status ?? 'draft');
}

/** อนุมัติแล้วหรือยัง */
export function hasExecutiveSignature(doc) {
  return Boolean(doc?.internalSignedAt);
}

/** ใบนี้รออนุมัติอยู่ไหม — ใช้กับป้าย/แท็บ "รออนุมัติ" */
export function awaitingApproval(doc) {
  return requiresExecutiveSignature(doc) && !hasExecutiveSignature(doc);
}

/** เงื่อนไข Prisma ของใบที่รออนุมัติ — ตรงกับ awaitingApproval() */
export const AWAITING_APPROVAL_WHERE = {
  docType: { in: EXEC_SIGNATURE_DOC_TYPES },
  stockPosted: false,
  acceptedAt: null,
  internalSignedAt: null,
  status: { in: APPROVAL_STATUSES },
};

/**
 * ทำสิ่งที่ต้องผ่านการอนุมัติได้หรือยัง — พิมพ์ · ส่งลูกค้า · ยืนยันใบ
 *
 * @returns {{ok: true} | {ok: false, reason: string}}
 */
export function executiveSignatureGate(doc, what = 'ดำเนินการต่อ') {
  if (!requiresExecutiveSignature(doc)) return { ok: true };
  if (hasExecutiveSignature(doc)) return { ok: true };
  return {
    ok: false,
    reason: `ใบนี้ยังไม่ได้รับการอนุมัติ — ให้เจ้าของหรือผู้บริหารกด "อนุมัติ" ก่อน ถึงจะ${what}ได้`,
  };
}
