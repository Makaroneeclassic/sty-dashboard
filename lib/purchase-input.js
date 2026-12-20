/**
 * อ่านและตรวจข้อมูลใบขอซื้อจากฟอร์ม — ใช้ร่วมกันทั้งสร้างใบใหม่ (POST /api/purchase)
 * และแก้ร่าง (PUT /api/purchase/:id) กติกาจึงตรงกันทุกทาง
 *
 * ร่าง: บังคับแค่ชื่อเรื่อง ที่เหลือเว้นว่างได้ (หมวด ธุรกิจ VAT ในฐานข้อมูลเป็น null ได้อยู่แล้ว)
 * ส่งขออนุมัติ: ตรวจครบด้วย purchaseSubmitProblem() ตัวเดียวกับที่ฟอร์มใช้
 *
 * ไฟล์นี้ใช้ฝั่งเซิร์ฟเวอร์เท่านั้น (import prisma) — กติกาที่ฟอร์มต้องใช้ด้วยอยู่ใน lib/purchase.js
 */

import { prisma } from './db.js';
import { can, scopeOf } from './rbac.js';
import { rolesFor, nextStepFor } from './approval.js';
import { isCostCenter } from './cost-center.js';
import { validItemIds } from './product-lookup.js';
import {
  summarisePurchase,
  purchaseSubmitProblem,
  PURCHASE_CATEGORIES,
  PURCHASE_VAT_MODES,
  PRIORITY_LABEL,
} from './purchase.js';

const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? '') ? new Date(`${v}T00:00:00.000Z`) : null);
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * @param {object} body           ข้อมูลจากฟอร์ม
 * @param {object} opts
 * @param {string} opts.companyId บริษัทที่เป็นเจ้าของใบ (ตรวจแล้วว่ามีอยู่จริง)
 * @param {boolean} opts.submitting จะส่งขออนุมัติในคำขอนี้ด้วยหรือไม่
 * @returns {Promise<{ error: string } | { input: object }>}
 */
export async function readPurchaseInput(body, { companyId, submitting }) {
  const title = text(body?.title);
  if (!title) return { error: 'กรุณากรอกชื่อรายการที่ขอซื้อ' };

  const company = await prisma.company.findFirst({ where: { id: companyId, isActive: true } });
  if (!company) return { error: 'ไม่พบบริษัทที่เลือก หรือบริษัทนี้ปิดใช้งานแล้ว' };
  const vatRate = company.vatRegistered ? Number(company.vatRate ?? 7) : 0;

  // ค่าที่ไม่อยู่ในตัวเลือกถือว่ายังไม่ได้เลือก — ร่างเว้นว่างได้ ตอนส่งจะโดนตรวจ
  const category = PURCHASE_CATEGORIES[body?.category] ? body.category : null;
  const businessLine = isCostCenter(body?.businessLine) ? body.businessLine : null;
  const vatMode = PURCHASE_VAT_MODES[body?.vatMode] ? body.vatMode : null;

  const raw = Array.isArray(body?.items) ? body.items.filter((i) => text(i?.name)) : [];
  // ผูกรายการกับสินค้าในคลังของบริษัทนี้เท่านั้น — id ของบริษัทอื่นถูกทิ้ง
  const valid = raw.length ? await validItemIds(companyId, raw.map((i) => ({ itemId: i.inventoryItemId }))) : new Set();
  const items = raw.map((i) => ({ ...i, inventoryItemId: valid.has(i.inventoryItemId) ? i.inventoryItemId : null }));

  if (submitting) {
    const problem = purchaseSubmitProblem({ title, items, category, businessLine, vatMode });
    if (problem) return { error: problem };
  }

  const totals = summarisePurchase({ items, vatRate, vatMode });

  return {
    input: {
      company,
      fields: {
        title,
        category,
        businessLine,
        vatMode,
        // ไม่บังคับ — คอลัมน์เป็น NOT NULL จึงเก็บข้อความว่างแทน null
        justification: text(body?.justification),
        priority: PRIORITY_LABEL[body?.priority] ? body.priority : 'normal',
        neededBy: isoDate(body?.neededBy),
        paymentDueDate: isoDate(body?.paymentDueDate),
        suggestedSupplier: text(body?.suggestedSupplier) || null,
        note: text(body?.note) || null,
        subtotal: totals.subtotal,
        vatAmount: totals.vatAmount,
        totalAmount: totals.totalAmount,
      },
      itemRows: totals.lines.map((i, index) => ({
        sortOrder: index,
        name: text(i.name),
        spec: text(i.spec) || null,
        quantity: Number(i.quantity ?? 1),
        unitLabel: text(i.unitLabel) || 'ชิ้น',
        unitPrice: Number(i.unitPrice ?? 0),
        lineTotal: i.lineTotal,
        inventoryItemId: i.inventoryItemId,
        note: text(i.note) || null,
      })),
    },
  };
}

/**
 * พนักงานของบัญชีที่ล็อกอิน — ผูกพนักงานหลังล็อกอิน session ยังไม่รู้ จึงอ่านจากฐานข้อมูลซ้ำก่อนปฏิเสธ
 */
export async function resolveRequesterId(session) {
  if (session.employeeId) return session.employeeId;
  const emp = await prisma.employee
    .findFirst({ where: { userId: session.sub }, select: { id: true } })
    .catch(() => null);
  return emp?.id ?? null;
}

/**
 * ส่งแล้วอนุมัติทันที — ผู้ที่มีสิทธิ์อนุมัติใบขอซื้อของบริษัทนี้ (เจ้าของ/แอดมิน) ขอซื้อเอง
 * ไม่ต้องรอใคร ใช้กติกาเดียวกับปุ่ม "อนุมัติ" — ถ้าบริษัทตั้งสายอนุมัติหลายขั้นตามวงเงิน
 * คนเดียวผ่านได้แค่ขั้นแรก ใบจะรอขั้นถัดไปตามปกติ
 *
 * @returns {Promise<null | { roles: string[], next: object, finishes: boolean }>}
 */
export async function planApproveNow(session, companyId, totalAmount) {
  if (!can(session, 'purchase.approve')) return null;
  const inScope = scopeOf(session, 'purchase.approve') === 'all' || companyId === session.companyId;
  if (!inScope) return null;
  const policies = await prisma.approvalPolicy.findMany({ where: { companyId, module: 'purchase', isActive: true } });
  const roles = rolesFor(policies, Number(totalAmount));
  const next = nextStepFor({ roles, steps: [], session });
  return next.canApprove ? { roles, next, finishes: roles.length <= 1 } : null;
}

/** ค่าที่ต้องเขียนลงใบตอนส่งขออนุมัติ (และอนุมัติในตัวถ้ามี) */
export function submitFields(session, approveNow) {
  return {
    status: approveNow?.finishes ? 'approved' : 'pending',
    submittedAt: new Date(),
    ...(approveNow?.finishes ? { approvedById: session.sub, approvedAt: new Date() } : {}),
  };
}

/** บันทึกขั้นอนุมัติและประวัติของการ "อนุมัติทันที" — เรียกภายในทรานแซกชันเดียวกับที่ส่งใบ */
export async function recordApproveNow(tx, { session, companyId, requestId, approveNow }) {
  if (!approveNow) return;
  if (approveNow.roles.length) {
    await tx.approvalStep.create({
      data: {
        companyId,
        module: 'purchase',
        documentId: requestId,
        stepIndex: 0,
        requiredRole: approveNow.next.role,
        approvedById: session.sub,
        note: 'อนุมัติตอนสร้างใบ (ผู้ขอมีสิทธิ์อนุมัติ)',
      },
    });
  }
  await tx.purchaseRequestEvent.create({
    data: {
      requestId,
      action: 'approve',
      fromStatus: 'pending',
      toStatus: approveNow.finishes ? 'approved' : 'pending',
      actorId: session.sub,
      actorName: session.name,
      reason: approveNow.finishes ? 'อนุมัติทันทีตอนส่งใบ' : 'อนุมัติขั้นแรกตอนส่งใบ — รอขั้นถัดไป',
    },
  });
}
