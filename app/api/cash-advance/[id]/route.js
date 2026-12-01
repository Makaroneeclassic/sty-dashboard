/**
 * GET   /api/cash-advance/:id — รายการเดียว พร้อมบิลและประวัติทั้งหมด
 * PATCH /api/cash-advance/:id — { action, reason, payMethod, payRef, slipKey }
 *
 * ทุกการเปลี่ยนสถานะเดินตามตาราง ADVANCE_ACTIONS (lib/advance.js) ซึ่ง UI ใช้ตัวเดียวกัน
 * ในการตัดสินว่าจะโชว์ปุ่มไหน ปุ่มที่กดได้จึงไม่มีทางโดน 400
 *
 * จุดที่ต่างจากโมดูลอื่น: `approveClearing` ไม่ได้มีสถานะปลายทางตายตัว
 * ถ้ายอดใช้จ่ายจริงตรงกับยอดที่เบิก รายการปิดทันที (completed)
 * ถ้าไม่ตรง ต้องผ่านขั้นกระทบยอดก่อน (pending_reconcile) — ดู reconcile()
 */

import { prisma } from '@/lib/db';
import { authorize, can } from '@/lib/session';
import { scopeOf } from '@/lib/rbac';
import {
  ADVANCE_ACTIONS,
  PAY_METHOD_LABEL,
  reconcile,
  resolveClearingTarget,
  resolveSubmitTarget,
  validateOverspendReason,
  clearingDueDate,
  clearingStatus,
} from '@/lib/advance';
import { syncReimbursementClaim } from '@/lib/advance-reimbursement';
import { writeAudit } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { advancePaidFlex, advanceReconcileFlex } from '@/lib/flex';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

const INCLUDE = {
  requester: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      nickname: true,
      employeeCode: true,
      position: true,
    },
  },
  approvedBy: { select: { fullName: true } },
  paidBy: { select: { fullName: true } },
  clearingApprovedBy: { select: { fullName: true } },
  items: { orderBy: { spentDate: 'asc' } },
  events: { orderBy: { createdAt: 'desc' } },
};

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'advance.view');
  if (response) return response;

  const { id } = await params;
  try {
    const advance = await prisma.cashAdvance.findUnique({ where: { id }, include: INCLUDE });
    if (!advance) return notFound('ไม่พบรายการเงินทดรองจ่ายนี้');
    if (!canSee(session, advance)) return forbidden();

    return ok({
      advance,
      reconciliation: reconcile(advance),
      clearing: clearingStatus(advance),
    });
  } catch (err) {
    return routeError('[api/cash-advance/:id GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  const actionKey = body?.action;
  const def = ADVANCE_ACTIONS[actionKey];
  if (!def) return badRequest('การกระทำไม่ถูกต้อง');

  try {
    const advance = await prisma.cashAdvance.findUnique({ where: { id }, include: INCLUDE });
    if (!advance) return notFound('ไม่พบรายการเงินทดรองจ่ายนี้');
    if (!canSee(session, advance)) return forbidden();

    if (!def.from.includes(advance.status)) {
      return badRequest('รายการนี้อยู่ในสถานะที่ทำรายการนี้ไม่ได้');
    }

    const isOwner = Boolean(session.employeeId) && session.employeeId === advance.requesterId;
    const allowed = (def.byOwner && isOwner) || can(session, def.permission);
    if (!allowed) return forbidden('ไม่มีสิทธิ์ทำรายการนี้');

    // คนที่โอนคืนเองตรวจรับเงินของตัวเองไม่ได้ — ต้องเป็นอีกคนที่เห็นเงินเข้าบัญชีบริษัท
    if (actionKey === 'confirmRefund' && isOwner) {
      return forbidden('ผู้โอนคืนยืนยันรับเงินของตัวเองไม่ได้ — ให้ฝ่ายการเงินคนอื่นตรวจรับ');
    }

    const reason = body?.reason?.trim();
    if (def.requiresReason && !reason) {
      return badRequest(`กรุณาระบุเหตุผลสำหรับ "${def.label}"`);
    }
    // จ่ายเป็นเงินสดไม่มีสลิปโอน — ไม่บังคับแนบ ทั้งตอนจ่ายเงินทดรองและตอนกระทบยอดส่วนต่าง
    // (คืนเงินทอนเป็นเงินสดที่การเงิน / จ่ายส่วนเกินให้พนักงานเป็นเงินสด) โอนเข้าบัญชียังบังคับ
    const paidInCash =
      (actionKey === 'pay' && body?.payMethod === 'cash') || (actionKey === 'settle' && body?.settleMethod === 'cash');
    if (def.requiresSlip && !paidInCash && !body?.slipKey) {
      return badRequest('กรุณาแนบหลักฐานการโอนเงินก่อนบันทึก');
    }

    // ส่งบิลเคลียร์ได้ต่อเมื่อมีบิลอย่างน้อยหนึ่งใบ — ไม่งั้นไม่มีอะไรให้ตรวจ
    if (actionKey === 'submitClearing' && advance.items.length === 0) {
      return badRequest('ยังไม่ได้เพิ่มบิล — เพิ่มบิลอย่างน้อย 1 ใบก่อนส่งเคลียร์ยอด');
    }

    const summary = reconcile(advance);
    const now = new Date();
    const data = {};
    let toStatus = def.to;

    switch (actionKey) {
      case 'submit':
        data.submittedAt = now;
        break;

      case 'approve':
        data.approvedById = session.sub;
        data.approvedAt = now;
        data.rejectReason = null;
        break;

      case 'reject':
      case 'cancel':
      case 'returnClearing':
        data.rejectReason = reason;
        // ตีกลับให้แก้บิล — ล้างการส่งเคลียร์ออก ผู้เบิกกลับไปแก้แล้วส่งใหม่ได้
        if (actionKey === 'returnClearing') data.clearingSubmittedAt = null;
        break;

      case 'pay': {
        const company = await prisma.company.findUnique({
          where: { id: advance.companyId },
          select: { advanceClearingDays: true },
        });
        data.paidById = session.sub;
        data.paidAt = now;
        data.paidMethod = PAY_METHOD_LABEL[body?.payMethod] ? body.payMethod : 'transfer';
        data.paidRef = body?.payRef?.trim() || null;
        data.paidSlipKey = body.slipKey || null;
        data.clearingDueAt = clearingDueDate(now, company?.advanceClearingDays ?? 7);
        break;
      }

      case 'submitClearing': {
        data.clearingSubmittedAt = now;
        toStatus = resolveSubmitTarget(summary);

        /**
         * ใช้เกินวงเงินต้องอธิบายก่อนส่ง
         *
         * ส่วนเกินคือเงินที่บริษัทต้องจ่ายคืนโดยไม่ได้อนุมัติวงเงินไว้ก่อน ผู้อนุมัติ
         * ต้องอ่านเหตุผลก่อนตัดสินใจ — ตัวเลขติดลบเฉย ๆ ตอบไม่ได้ว่าควรจ่ายไหม
         */
        if (summary.kind === 'reimburse') {
          const text = body?.overspendReason?.trim() || advance.overspendReason?.trim() || '';
          const invalid = validateOverspendReason(text);
          if (invalid) return badRequest(invalid);
          data.overspendReason = text;
        } else {
          // แก้บิลจนไม่เกินแล้ว — เหตุผลเดิมไม่มีความหมายอีก
          data.overspendReason = null;
        }
        break;
      }

      case 'approveClearing':
        data.clearingApprovedById = session.sub;
        data.clearingApprovedAt = now;
        data.differenceAmount = summary.difference;
        toStatus = resolveClearingTarget(summary);
        // ยอดตรงพอดี ปิดรายการได้เลย ไม่ต้องผ่านขั้นกระทบยอด
        if (toStatus === 'completed') data.completedAt = now;
        break;

      case 'returnRefund':
        data.settlementSlipKey = body.slipKey;
        data.settlementRef = body?.settlementRef?.trim() || null;
        data.rejectReason = null;
        break;

      case 'confirmRefund':
        data.settledAt = now;
        data.completedAt = now;
        break;

      case 'rejectRefund':
        // ล้างสลิปเดิมทิ้ง — ปุ่มแนบสลิปจะกลับมาให้ผู้เคลียร์บิลแนบใหม่
        data.settlementSlipKey = null;
        data.settlementRef = null;
        data.rejectReason = reason;
        break;

      case 'settle': {
        data.settlementSlipKey = body.slipKey || null;
        // ไม่มีคอลัมน์วิธีชำระส่วนต่าง — บันทึกคำว่า "เงินสด" ไว้ในเลขอ้างอิง ให้หน้ารายละเอียด
        // และผู้ตรวจบัญชีเห็นว่าทำไมไม่มีสลิป
        const ref = body?.settlementRef?.trim() || null;
        data.settlementRef = paidInCash ? (ref ? `เงินสด · ${ref}` : 'เงินสด').slice(0, 120) : ref;
        data.settledAt = now;
        data.completedAt = now;
        break;
      }

      default:
        break;
    }

    data.status = toStatus;

    let reimbursement = { claim: null, action: 'none' };

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.cashAdvance.update({ where: { id }, data, include: INCLUDE });

      /**
       * ส่งเคลียร์บิลแล้วใช้เกิน → ออกใบตั้งเบิกให้การเงินทันที
       *
       * ทำในทรานแซกชันเดียวกับการเปลี่ยนสถานะ — ใบตั้งเบิกกับสถานะของเงินทดรอง
       * ต้องไม่มีทางไม่ตรงกัน (สถานะบอกว่ารออนุมัติส่วนเกิน แต่ไม่มีใบให้ตั้งเบิก)
       */
      if (actionKey === 'submitClearing') {
        reimbursement = await syncReimbursementClaim(tx, next, { session });
      }

      await tx.cashAdvanceEvent.create({
        data: {
          advanceId: id,
          action: actionKey,
          fromStatus: advance.status,
          toStatus,
          amount:
            ['approveClearing', 'settle', 'returnRefund', 'confirmRefund', 'rejectRefund'].includes(actionKey)
              ? summary.difference
              : advance.requestedAmount,
          reason: reason ?? data.overspendReason ?? null,
          actorId: session.sub,
          actorName: session.name,
        },
      });

      return next;
    });

    await writeAudit({
      session,
      action: `advance.${actionKey}`,
      entityType: 'cash_advance',
      entityId: id,
      before: { status: advance.status },
      after: { status: updated.status, reason: reason ?? null },
      companyId: advance.companyId,
      request,
    });

    const who =
      advance.requester?.nickname ||
      `${advance.requester?.firstName ?? ''} ${advance.requester?.lastName ?? ''}`.trim();

    if (actionKey === 'pay') {
      notify(
        'advance_paid',
        advance.companyId,
        advancePaidFlex({
          employeeName: who,
          requestNo: advance.requestNo,
          amount: Number(advance.requestedAmount),
          clearingDueAt: updated.clearingDueAt,
          advanceId: id,
        }),
        { referenceType: 'cash_advance', referenceId: id }
      ).catch(() => {});
    }

    if (actionKey === 'approveClearing' && summary.kind !== 'match') {
      notify(
        'advance_reconcile',
        advance.companyId,
        advanceReconcileFlex({
          employeeName: who,
          requestNo: advance.requestNo,
          requested: Number(advance.requestedAmount),
          spent: Number(advance.spentAmount),
          difference: summary.difference,
          kind: summary.kind,
          advanceId: id,
        }),
        { referenceType: 'cash_advance', referenceId: id }
      ).catch(() => {});
    }

    /** บอกให้รู้ว่าระบบออกใบตั้งเบิกให้แล้ว — ไม่ใช่ให้ไปเดาเองว่าต้องทำอะไรต่อ */
    const reimburseNote = {
      created: `ระบบออกใบเบิกชดเชย ${reimbursement.claim?.claimNo} ให้แล้ว — การเงินตั้งเบิกจ่ายคืนได้ทันที`,
      updated: `ปรับยอดใบเบิกชดเชย ${reimbursement.claim?.claimNo} ให้ตรงกับส่วนเกินล่าสุดแล้ว`,
      removed: 'ยอดไม่เกินวงเงินแล้ว — ยกเลิกใบเบิกชดเชยที่ออกไว้ก่อนหน้าให้',
    }[reimbursement.action];

    return ok({
      advance: updated,
      reconciliation: reconcile(updated),
      reimbursementClaim: reimbursement.claim
        ? { id: reimbursement.claim.id, claimNo: reimbursement.claim.claimNo, amount: Number(reimbursement.claim.amount) }
        : null,
      ...(reimburseNote ? { message: reimburseNote } : {}),
    });
  } catch (err) {
    return routeError('[api/cash-advance/:id PATCH]', err);
  }
}

/**
 * เปิดดูรายการนี้ได้ไหม — อ่านจากขอบเขตของสิทธิ์ ไม่ใช่ตำแหน่ง
 *
 *   all   เห็นทุกบริษัท
 *   own   เห็นทั้งบริษัทของตัวเอง (ผู้ตรวจสอบบัญชีอยู่กลุ่มนี้ เดิมตกหล่นจนเปิดไม่ได้)
 *   self  เห็นเฉพาะคำขอของตัวเอง — หรือของคนอื่นเมื่อมีหน้าที่อนุมัติ/จ่ายเงิน
 */
function canSee(session, advance) {
  const viewScope = scopeOf(session, 'advance.view');
  if (viewScope === 'all') return true;
  // เจ้าของใบเห็นใบของตัวเองเสมอ แม้จะขอในนามบริษัทอื่นในเครือ
  if (session.employeeId && session.employeeId === advance.requesterId) return true;
  if (advance.companyId !== session.companyId) return false;
  if (viewScope === 'own') return true;
  if (can(session, 'advance.approve') || can(session, 'advance.pay')) return true;
  return session.employeeId === advance.requesterId;
}
