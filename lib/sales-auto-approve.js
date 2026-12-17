/**
 * อนุมัติอัตโนมัติ — ใบเสนอราคา/ใบแจ้งหนี้ที่ยอดไม่เกิน AUTO_APPROVE_LIMIT
 *
 * ประทับเหมือนกด "อนุมัติ" ทุกอย่าง (ลายเซ็นผู้มีอำนาจ · ชื่อ · ตำแหน่ง) แต่หมายเหตุบอกว่า
 * ระบบอนุมัติตามวงเงิน — ทางออกเอกสาร (พิมพ์ · JPG · อีเมล · ลิงก์) จึงเปิดเองโดยไม่ต้องแก้ที่อื่น
 *
 * ใช้เฉพาะบริษัทที่อัปโหลดลายเซ็นแล้ว — ไม่มีลายเซ็นก็ยังรออนุมัติตามเดิม (กด "อนุมัติ" ก็จะบอกให้อัปโหลด)
 *
 * เรียกหลังสร้าง/แก้ใบ และตอนเปิดหน้า (เก็บตกใบที่ค้างอยู่ก่อนมีกติกานี้ หรือใบที่ลายเซ็นมาทีหลัง)
 * แก้ยอดเกินวงเงินหลังอนุมัติ → route แก้ใบล้างการอนุมัติอยู่แล้ว → ไม่ผ่านที่นี่ → ต้องอนุมัติใหม่
 */

import { prisma } from './db.js';
import { AUTO_APPROVE_LIMIT, AWAITING_APPROVAL_WHERE } from './sales-approval.js';
import { writeAudit } from './audit.js';
import { formatBaht } from './thai.js';

export const AUTO_APPROVE_NOTE = `อนุมัติอัตโนมัติ (ยอดไม่เกิน ${formatBaht(AUTO_APPROVE_LIMIT, { decimals: 0 })})`;

/**
 * @param {object} where เงื่อนไขเพิ่ม เช่น { id } หรือ { companyId }
 * @returns {Promise<number>} จำนวนใบที่อนุมัติ
 */
export async function autoApproveSmallDocs(where = {}, { session = null, request = null } = {}) {
  const docs = await prisma.salesDocument.findMany({
    where: {
      ...AWAITING_APPROVAL_WHERE,
      deletedAt: null,
      grandTotal: { lte: AUTO_APPROVE_LIMIT },
      company: { signatureKey: { not: null } },
      ...where,
    },
    select: {
      id: true,
      companyId: true,
      docNumber: true,
      grandTotal: true,
      issuerSnapshot: true,
      company: { select: { signatureKey: true, authorizedSigner: true, signerPosition: true } },
    },
    take: 200,
  });

  let n = 0;
  for (const doc of docs) {
    if (!doc.company.signatureKey) continue;
    // เงื่อนไขซ้ำใน where — ถ้ามีคนกดอนุมัติ/แก้ยอดไปพร้อมกัน จะไม่ทับ
    const res = await prisma.salesDocument.updateMany({
      where: { id: doc.id, internalSignedAt: null, grandTotal: { lte: AUTO_APPROVE_LIMIT } },
      data: {
        internalSignedAt: new Date(),
        internalSignerName: doc.company.authorizedSigner || null,
        internalSignerPosition: doc.company.signerPosition || null,
        internalSignature: null,
        internalSignerIp: null,
        internalSignerNote: AUTO_APPROVE_NOTE,
        useDigitalSignature: true,
        issuerSnapshot: { ...(doc.issuerSnapshot ?? {}), signatureKey: doc.company.signatureKey },
        approvalEnabled: false,
        approvalTokenHash: null,
        approvalExpiresAt: null,
      },
    });
    if (!res.count) continue;
    n += 1;
    await writeAudit({
      session,
      request,
      action: 'sales.auto_approve',
      entityType: 'sales_document',
      entityId: doc.id,
      companyId: doc.companyId,
      after: { docNumber: doc.docNumber, grandTotal: Number(doc.grandTotal ?? 0), limit: AUTO_APPROVE_LIMIT },
    });
  }
  return n;
}
