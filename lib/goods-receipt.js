/**
 * ใบรับสินค้าจากผู้จำหน่าย (GR) — การคำนวณยอด ต้นทุนเข้าคลัง และเลขเอกสาร
 * (คนละเรื่องกับใบขอซื้อภายใน PR ที่ lib/purchase.js)
 *
 * ต้นทุนต่อหน่วยที่เข้าคลัง = ยอดบรรทัดหลังส่วนลดบรรทัด − ส่วนแบ่งส่วนลดท้ายบิล ÷ จำนวน
 * แล้วถอด VAT ออกเมื่อ VAT ซื้อขอคืนได้ (บริษัทจด VAT และบิลมี VAT) — ไม่งั้นต้นทุนจะสูงเกินจริง 7%
 * และกำไรต่อบิลในหน้า POS จะต่ำกว่าความจริง
 */

import { summariseDocument, round2 } from './tax.js';
import { ceToBe } from './thai.js';

export const PURCHASE_STATUS = {
  received: { label: 'ค้างจ่าย', tone: 'badge-warn' },
  partial: { label: 'จ่ายบางส่วน', tone: 'badge-info' },
  paid: { label: 'จ่ายครบแล้ว', tone: 'badge-ok' },
  cancelled: { label: 'ยกเลิก', tone: 'badge-neutral' },
};

export const PURCHASE_PAY_METHODS = { transfer: 'โอนเงิน', cash: 'เงินสด', cheque: 'เช็ค' };
/** ป้ายแสดงผล — รวมวิธีที่ระบบสร้างเองตอนย้ายประวัติ (ไม่ใช่ตัวเลือกในฟอร์ม) */
export const PURCHASE_PAY_LABELS = { ...PURCHASE_PAY_METHODS, history: 'ยกมาจาก ProMaxx (ไม่มีรายละเอียดการจ่าย)' };

export const PURCHASE_PREFIX = 'GR';

/**
 * @param {{ items: {quantity, unitPrice, discountAmount?}[], discountAmount?, vatMode, vatRate }} input
 * @param {{ vatRecoverable: boolean }} opts บริษัทจด VAT หรือไม่
 */
export function summarisePurchase({ items, discountAmount = 0, vatMode = 'none', vatRate = 0 }, { vatRecoverable = true } = {}) {
  const sum = summariseDocument({ items, discountAmount, vatMode, vatRate });
  const subtotal = sum.subtotal || 0;
  const discountRatio = subtotal > 0 ? sum.discountAmount / subtotal : 0;
  const rate = Number(vatRate) || 0;
  const lines = sum.lines.map((l) => {
    const afterBillDiscount = l.lineTotal * (1 - discountRatio);
    let net = afterBillDiscount;
    if (vatRecoverable && vatMode === 'inclusive' && rate > 0) net = afterBillDiscount / (1 + rate / 100);
    // exclusive: ราคาบรรทัดยังไม่รวม VAT อยู่แล้ว · ไม่ได้จด VAT: VAT ที่จ่ายเป็นต้นทุน
    if (!vatRecoverable && vatMode === 'exclusive' && rate > 0) net = afterBillDiscount * (1 + rate / 100);
    const qty = Number(l.quantity) || 0;
    return { ...l, unitCost: qty > 0 ? Math.round((net / qty) * 10000) / 10000 : 0 };
  });
  return { ...sum, lines };
}

/** เลขเอกสารรับสินค้าถัดไป GR-2569-0001 — อ่านเลขสูงสุดที่มีจริงในทรานแซกชัน */
export async function nextPurchaseNumber(tx, companyId, date = new Date()) {
  const year = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Bangkok', year: 'numeric' }).format(date));
  const prefix = `${PURCHASE_PREFIX}-${ceToBe(year)}-`;
  const last = await tx.purchaseDocument.findFirst({
    where: { companyId, docNumber: { startsWith: prefix } },
    orderBy: { docNumber: 'desc' },
    select: { docNumber: true },
  });
  const seq = last ? Number(last.docNumber.slice(prefix.length)) || 0 : 0;
  return `${prefix}${String(seq + 1).padStart(4, '0')}`;
}

export function purchaseStatusOf(grandTotal, paidAmount) {
  const paid = round2(paidAmount);
  if (paid <= 0) return 'received';
  return paid >= round2(grandTotal) ? 'paid' : 'partial';
}
