/**
 * เงินที่รับแล้วบนใบเสนอราคา / ใบแจ้งหนี้ — พิมพ์บนเอกสารให้ลูกค้าเห็นว่าจ่ายมัดจำไปเมื่อไร เท่าไร
 * และเหลือต้องชำระอีกเท่าไร (ใบเสร็จไม่ต้อง — ใบเสร็จคือหลักฐานการรับเงินอยู่แล้ว)
 *
 * หน้าที่โหลดเอกสารแนบรายการรับเงินมาเป็น doc.receivedPayments = [{ amount, paidAt, kind }]
 * ใบแจ้งหนี้ที่ออกจากใบเสนอราคาใช้รายการรับเงินของใบเสนอราคาต้นทาง (เงินก้อนเดียวกัน)
 *
 * ไฟล์นี้ไม่แตะฐานข้อมูล — ใช้ได้ทั้งหน้าเว็บและตัววาด JPG
 */

import { formatDateTh } from './thai.js';

export const RECEIVED_DOC_TYPES = ['quotation', 'invoice'];
const KIND_LABEL = { deposit: 'รับมัดจำแล้ว', balance: 'รับชำระแล้ว', full: 'รับชำระเต็มจำนวนแล้ว', other: 'รับชำระแล้ว' };
const round2 = (n) => Math.round(Number(n) * 100) / 100;

/** @returns {{rows: {label: string, amount: number}[], received: number, balance: number} | null} */
export function receivedSummary(doc) {
  if (!RECEIVED_DOC_TYPES.includes(doc?.docType)) return null;
  const list = (doc.receivedPayments ?? []).filter((p) => Number(p.amount) > 0);
  if (!list.length) return null;
  const rows = list.map((p) => ({
    label: `${KIND_LABEL[p.kind] ?? 'รับชำระแล้ว'} ${p.paidAt ? formatDateTh(p.paidAt) : ''}`.trim(),
    amount: round2(p.amount),
  }));
  const received = round2(rows.reduce((s, r) => s + r.amount, 0));
  const due = Number(doc.netPayable ?? doc.grandTotal ?? 0);
  return { rows, received, balance: round2(Math.max(0, due - received)) };
}

/** รายการรับเงินที่จะพิมพ์ — ของใบนี้เอง ถ้าไม่มีใช้ของใบต้นทาง (ใบแจ้งหนี้ที่ออกจากใบเสนอราคา) */
export function receivedPaymentsOf(doc) {
  const own = doc?.payments ?? [];
  const list = own.length ? own : (doc?.convertedFrom?.payments ?? []);
  return list.map((p) => ({ amount: Number(p.amount), paidAt: p.paidAt, kind: p.kind }));
}
