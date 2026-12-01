/**
 * ใบเบิกชดเชยส่วนที่พนักงานออกเงินเกินวงเงินทดรอง
 *
 * เดิมเมื่อพนักงานใช้เกินวงเงิน ระบบรู้ยอดส่วนต่างแต่ไม่มีเอกสารตั้งเบิกให้การเงิน
 * ทางเดียวคือให้พนักงานไปกรอกใบเบิกจ่ายใหม่เองทั้งใบ ทั้งที่ข้อมูลทุกอย่าง
 * (ยอด · บิล · เหตุผล) อยู่ในระบบครบแล้ว — คนก็ลืมกรอก แล้วเงินส่วนตัวก็ค้างอยู่
 * อย่างนั้นโดยไม่มีใครเห็นว่าค้าง
 *
 * ใบที่ออกจากที่นี่ **ไม่ใช่ค่าใช้จ่ายก้อนใหม่** — ค่าใช้จ่ายถูกบันทึกไว้ที่บิลของ
 * เงินทดรองไปแล้ว ใบนี้เป็นเอกสารสั่งจ่ายเงินคืนพนักงานเท่านั้น จึงถูกกันออกจาก
 * ยอดสรุปค่าใช้จ่าย (ดู sourceAdvanceId ใน schema และ EXCLUDE_REIMBURSEMENT)
 */

import { nextClaimNo } from './expense.js';
import { reconcile } from './advance.js';

/**
 * ตัวกรองสำหรับ "ใบเบิกจ่ายที่เป็นค่าใช้จ่ายจริง" — กันใบเบิกชดเชยออก
 * ใช้กับรายงานและการ์ดสรุปทุกที่ที่บวกยอดค่าใช้จ่าย
 */
export const EXCLUDE_REIMBURSEMENT = { sourceAdvanceId: null };

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * ให้ query เห็นใบที่ถูกยกเลิก (soft delete) ด้วย
 *
 * sourceAdvanceId เป็น unique — ใบที่ยกเลิกไว้ยังคาคีย์นั้นอยู่ ถ้ามองไม่เห็นแล้ว
 * ไปสร้างใหม่จะชนคีย์ทันที (เกิดจริง: แก้บิลจนไม่เกิน → ยกเลิกใบ → แก้กลับให้เกิน
 * → ส่งเคลียร์ใหม่ไม่ได้เลย ขึ้นว่าข้อมูลซ้ำ) กรณีนี้ต้องปลุกใบเดิมกลับมาใช้
 */
const INCLUDING_DELETED = { deletedAt: undefined };

/**
 * สร้างหรืออัปเดตใบเบิกชดเชยให้ตรงกับส่วนต่างล่าสุด
 *
 * เรียกทุกครั้งที่ส่งเคลียร์บิล — เพราะยอดส่วนต่างเปลี่ยนได้ตลอดจนถึงวินาทีที่ส่ง
 * (เพิ่มบิล ลบบิล แก้ยอด) ถ้าสร้างครั้งเดียวแล้วไม่แตะอีก ใบตั้งเบิกจะค้างเป็นยอดเก่า
 *
 * ไม่ใช้เกินแล้ว (แก้บิลจนยอดไม่เกิน) → ลบใบที่ยังไม่ได้อนุมัติทิ้ง ไม่ปล่อยให้
 * การเงินเห็นใบตั้งเบิกที่ไม่มีมูลแล้ว ส่วนใบที่อนุมัติหรือจ่ายไปแล้วไม่แตะ
 *
 * @param {import('@prisma/client').Prisma.TransactionClient} tx
 * @param {object} advance เงินทดรองพร้อม items และ requester
 * @param {{session: object}} opts
 * @returns {Promise<{claim: object|null, action: 'created'|'updated'|'removed'|'none'}>}
 */
export async function syncReimbursementClaim(tx, advance, { session }) {
  const summary = reconcile(advance);
  const existing = await tx.expenseClaim.findFirst({
    where: { sourceAdvanceId: advance.id, ...INCLUDING_DELETED },
  });

  // ---- ไม่ได้ใช้เกิน (หรือไม่เกินแล้ว) ----
  if (summary.kind !== 'reimburse') {
    if (existing && existing.status === 'pending' && !existing.deletedAt) {
      await tx.expenseClaim.update({
        where: { id: existing.id },
        data: { deletedAt: new Date() },
      });
      return { claim: null, action: 'removed' };
    }
    return { claim: null, action: 'none' };
  }

  const amount = round2(Math.abs(summary.difference));
  const billCount = advance.items?.length ?? 0;

  /**
   * คำอธิบายต้องอ่านแล้วตั้งเบิกได้โดยไม่ต้องเปิดระบบอื่น — การเงินคนที่จ่ายเงิน
   * อาจไม่ได้เข้าหน้าเงินทดรองเลย
   */
  const description = [
    `เบิกชดเชยส่วนที่พนักงานออกเงินเกินวงเงินทดรอง ${advance.requestNo}`,
    `วงเงินที่เบิกไป ${Number(advance.requestedAmount).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท`,
    `ใช้จ่ายจริง ${Number(advance.spentAmount).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท (${billCount} บิล)`,
    advance.overspendReason ? `เหตุผลที่ใช้เกิน: ${advance.overspendReason}` : null,
    'หลักฐานคือบิลที่แนบไว้ในรายการเงินทดรองจ่ายต้นทาง',
  ]
    .filter(Boolean)
    .join('\n');

  const shared = {
    category: 'other',
    // เงินชดเชยเป็นต้นทุนของธุรกิจเดียวกับเงินทดรองต้นทาง
    businessLine: advance.businessLine ?? null,
    title: `ชดเชยส่วนเกินเงินทดรอง ${advance.requestNo}`,
    description,
    amount,
    claimDate: new Date(),
    /**
     * ไม่บังคับแนบไฟล์ที่ใบนี้ — บิลตัวจริงอยู่ที่รายการเงินทดรองแล้ว
     * การให้แนบซ้ำคือให้พนักงานถ่ายรูปบิลเดิมส่งใหม่โดยไม่ได้อะไรเพิ่ม
     */
    evidenceType: 'certificate',
  };

  if (existing) {
    // อนุมัติหรือจ่ายไปแล้ว ห้ามแก้ยอด — ต้องให้คนตัดสินใจ ไม่ใช่ระบบเปลี่ยนเงียบ ๆ
    if (existing.status !== 'pending') return { claim: existing, action: 'none' };

    const claim = await tx.expenseClaim.update({
      where: { id: existing.id },
      // ใบที่เคยถูกยกเลิกเพราะยอดไม่เกิน กลับมาใช้ได้เมื่อยอดเกินอีกครั้ง
      data: { ...shared, deletedAt: null },
    });
    return { claim, action: existing.deletedAt ? 'created' : 'updated' };
  }

  const company = await tx.company.findUnique({
    where: { id: advance.companyId },
    select: { numberUsesBuddhistYear: true },
  });
  const claimNo = await nextClaimNo(tx, {
    companyId: advance.companyId,
    year: new Date().getFullYear(),
    useBuddhistYear: company?.numberUsesBuddhistYear ?? true,
  });

  const claim = await tx.expenseClaim.create({
    data: {
      ...shared,
      companyId: advance.companyId,
      employeeId: advance.requesterId,
      claimNo,
      status: 'pending',
      // ระบบออกใบให้ แต่ยังนับว่าเป็นใบของผู้เบิก — เขาเป็นคนที่ต้องได้เงินคืน
      sourceAdvanceId: advance.id,
    },
  });
  return { claim, action: 'created' };
}
