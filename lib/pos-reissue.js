/**
 * แก้ไขบิล POS ที่ออกไปแล้ว = ยกเลิกบิลเดิม แล้วออกบิลใหม่แทน (เลขใหม่) ในทรานแซกชันเดียว
 *
 * ไม่แก้บิลเดิมตรง ๆ เพราะบิลที่พิมพ์ให้ลูกค้าไปแล้วจะไม่ตรงกับระบบ และใบกำกับภาษีแก้ไม่ได้
 * ตามกฎหมาย (ต้องยกเลิกแล้วออกใหม่) เงินที่ลูกค้าจ่ายไว้ในบิลเดิมย้ายไปนับในบิลใหม่
 * ลูกค้าจ่ายเพิ่มเฉพาะส่วนต่าง — ใช้ได้ทั้งเพิ่มรายการ แก้จำนวน และเปลี่ยนชนิดบิล
 *
 * พนักงานขายแก้ได้เฉพาะบิลของวันนี้ บิลวันก่อน ๆ ต้องมีสิทธิ์ยกเลิกเอกสาร (sales.void)
 */

import { can } from './rbac.js';
import { POS_BILL_TYPES, POS_BUSINESS_LINE } from './pos.js';

/** ข้อมูลที่ต้อง include ตอนอ่านบิลเดิม เพื่อให้ reissueProblem ตัดสินได้ */
export const REISSUE_INCLUDE = {
  convertedTo: { where: { status: { not: 'cancelled' } }, select: { docNumber: true, docType: true } },
  _count: { select: { whtCertificates: true, warrantyClaims: true } },
};

const bangkokDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(d));

/** บิลนี้แก้ (ยกเลิกแล้วออกใหม่) ได้ไหม — คืนข้อความเหตุผลที่ไม่ได้ หรือ null ถ้าได้ */
export function reissueProblem(session, doc, now = new Date()) {
  if (!doc || doc.deletedAt || doc.businessLine !== POS_BUSINESS_LINE || !POS_BILL_TYPES[doc.docType]) {
    return 'ไม่พบบิลขายหน้าร้านนี้';
  }
  if (doc.status === 'cancelled') return `บิล ${doc.docNumber} ถูกยกเลิกแล้ว`;
  if (doc.convertedFromId) return `บิล ${doc.docNumber} เปิดจากใบเสนอราคา/ใบแจ้งหนี้ — แก้ด้วยวิธีนี้ไม่ได้ ให้ยกเลิกบิลแล้วเปิดใหม่จากใบนั้น`;
  const credit = (doc.convertedTo ?? []).find((d) => d.docType === 'credit_note');
  if (credit) return `บิล ${doc.docNumber} มีใบลดหนี้ ${credit.docNumber} (รับคืนสินค้า) อยู่ — แก้บิลไม่ได้`;
  if (doc._count?.whtCertificates) return `บิล ${doc.docNumber} มีหนังสือรับรองหัก ณ ที่จ่ายแล้ว — แก้บิลไม่ได้`;
  if (doc._count?.warrantyClaims) return `บิล ${doc.docNumber} มีการแจ้งเคลมสินค้าแล้ว — แก้บิลไม่ได้`;
  if (bangkokDay(doc.createdAt) !== bangkokDay(now) && !can(session, 'sales.void')) {
    return 'แก้ได้เฉพาะบิลของวันนี้ — บิลวันก่อน ๆ ต้องให้ระดับบริหารเป็นผู้แก้';
  }
  return null;
}
