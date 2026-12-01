/**
 * GET   /api/finance/:id — ใบเบิกจ่ายหนึ่งใบ พร้อมใบเสร็จที่แนบและประวัติ
 * PATCH /api/finance/:id — { action, reason, payMethod, payRef }
 * PUT   /api/finance/:id — แก้ไขเนื้อใบ (หัวข้อ ยอด หมวด วันที่ ใบเสร็จที่แนบ)
 *
 * action ที่รองรับอยู่ในตาราง EXPENSE_ACTIONS (lib/expense.js) ซึ่ง UI ใช้ตัวเดียวกัน
 * ในการตัดสินว่าจะโชว์ปุ่มไหน ปุ่มที่กดได้จึงไม่มีทางโดน 400
 *
 * ExpenseClaim ไม่มีตาราง events แยกเหมือนใบขอซื้อ ประวัติการเปลี่ยนสถานะจึงอยู่ใน
 * audit_logs — เขียนทุกครั้งพร้อมสถานะก่อน/หลังและเหตุผล เพื่อให้ตรวจย้อนได้เท่ากัน
 */

import { prisma } from '@/lib/db';
import { authorize, can } from '@/lib/session';
import { EXPENSE_ACTIONS, PAY_METHOD_LABEL, editability, validateClaim, isCitizenId, EVIDENCE_TYPES } from '@/lib/expense';
import { rolesFor, nextStepFor, progressText } from '@/lib/approval';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

const INCLUDE = {
  employee: {
    select: { id: true, firstName: true, lastName: true, nickname: true, employeeCode: true },
  },
  approvedBy: { select: { fullName: true } },
  // เรียงตามลำดับที่คนแนบตั้งไว้ ไม่ใช่ตามเวลาอัปโหลด — บิลหลายหน้าต้องเรียงตามหน้า
  receipts: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
};

/** ไฟล์ที่รับเป็นใบเสร็จ — บิลถ่ายจากมือถือส่วนใหญ่เป็น JPG ส่วนใบกำกับภาษีมักเป็น PDF */
const RECEIPT_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'];
const MAX_RECEIPTS = 20;

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'expense.view');
  if (response) return response;

  const { id } = await params;
  try {
    const claim = await prisma.expenseClaim.findUnique({ where: { id }, include: INCLUDE });
    if (!claim) return notFound('ไม่พบใบเบิกจ่ายนี้');
    if (!canSee(session, claim)) return forbidden();

    const history = await prisma.auditLog.findMany({
      where: { entityType: 'expense_claim', entityId: id },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

    const isOwner = Boolean(session.employeeId) && session.employeeId === claim.employeeId;
    return ok({
      claim,
      history,
      // กติกาแก้ไขคิดที่เดียวกับที่ PUT ใช้ ปุ่มแก้ไขจึงไม่มีทางโผล่บนใบที่แก้ไม่ได้
      edit: editability(claim, { isOwner, canApprove: can(session, 'expense.approve') }),
    });
  } catch (err) {
    return routeError('[api/finance/:id GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  const actionKey = body?.action;
  const def = EXPENSE_ACTIONS[actionKey];
  if (!def) return badRequest('การกระทำไม่ถูกต้อง');

  try {
    const claim = await prisma.expenseClaim.findUnique({ where: { id }, include: INCLUDE });
    if (!claim) return notFound('ไม่พบใบเบิกจ่ายนี้');
    if (!canSee(session, claim)) return forbidden();

    if (!def.from.includes(claim.status)) {
      return badRequest('ใบนี้อยู่ในสถานะที่ทำรายการนี้ไม่ได้');
    }

    const isOwner = Boolean(session.employeeId) && session.employeeId === claim.employeeId;
    const allowed = (def.byOwner && isOwner) || can(session, def.permission);
    if (!allowed) return forbidden('ไม่มีสิทธิ์ทำรายการนี้');

    const reason = body?.reason?.trim();
    if (def.requiresReason && !reason) {
      return badRequest(`กรุณาระบุเหตุผลสำหรับ "${def.label}"`);
    }

    // ผู้อนุมัติต้องเห็นใบเสร็จก่อนอนุมัติ — ใบที่บันทึกเป็นร่างไว้อาจยังไม่ได้แนบ
    // นับจากรายการไฟล์ที่แนบจริง ไม่ใช่คอลัมน์ receiptKey เดิม เพราะคนที่ลบไฟล์แรกทิ้ง
    // แล้วแนบใหม่จะยังมีใบเสร็จอยู่ แต่คอลัมน์เดิมอาจว่าง
    //
    // บังคับเฉพาะชนิดหลักฐานที่ต้องมีไฟล์ — "จ่ายด้วยเงินสด (ไม่มีบิล)" ใช้รายการย่อยแทนไฟล์
    // และ "ใบรับรองแทนใบเสร็จ" ใช้คำอธิบายแทน (ดู EVIDENCE_TYPES) เดิมเช็คทุกใบ ใบชนิดนั้น
    // จึงกดอนุมัติไม่ได้เลยทั้งที่ส่งมาถูกกติกา
    const evidence = EVIDENCE_TYPES[claim.evidenceType ?? 'cash_receipt'] ?? EVIDENCE_TYPES.cash_receipt;
    if ((actionKey === 'submit' || actionKey === 'approve') && evidence.requiresFile) {
      const attached = claim.receipts?.length ?? 0;
      if (attached === 0) {
        return badRequest(`ใบนี้ยังไม่ได้${evidence.fileLabel ?? 'แนบใบเสร็จ'} — ต้องแนบก่อนจึงจะดำเนินการต่อได้`);
      }
    }

    // ---- สายอนุมัติหลายขั้นตามวงเงิน (ดู lib/approval.js) ----
    // บริษัทที่ไม่ได้ตั้งกติกาไว้ = อนุมัติขั้นเดียวเหมือนเดิมทุกประการ
    let chain = null;
    if (actionKey === 'approve') {
      const [policies, steps] = await Promise.all([
        prisma.approvalPolicy.findMany({
          where: { companyId: claim.companyId, module: 'expense', isActive: true },
        }),
        prisma.approvalStep.findMany({
          where: { module: 'expense', documentId: id },
          orderBy: { stepIndex: 'asc' },
        }),
      ]);
      const roles = rolesFor(policies, Number(claim.amount));
      const next = nextStepFor({ roles, steps, session });
      if (!next.canApprove) return forbidden(next.reason ?? 'อนุมัติขั้นนี้ไม่ได้');
      chain = { roles, steps, next };
    }

    const finishesChain = !chain || chain.roles.length === 0 || chain.next.index + 1 >= chain.roles.length;
    const data = { status: actionKey === 'approve' && !finishesChain ? claim.status : def.to };
    let payMethod = null;

    if (actionKey === 'approve') {
      if (chain?.roles.length) {
        await prisma.approvalStep.create({
          data: {
            companyId: claim.companyId,
            module: 'expense',
            documentId: id,
            stepIndex: chain.next.index,
            requiredRole: chain.next.role,
            approvedById: session.sub,
            note: reason ?? null,
          },
        });
      }
      if (finishesChain) {
        data.approvedById = session.sub;
        data.approvedAt = new Date();
        data.rejectReason = null;
      }
    } else if (actionKey === 'reject' || actionKey === 'cancel') {
      data.rejectReason = reason;
    } else if (actionKey === 'revert') {
      // ถอนอนุมัติ — ล้างผู้อนุมัติและขั้นที่ผ่านมาแล้ว ใบกลับไปรอพิจารณาใหม่ตั้งแต่ต้น
      data.approvedById = null;
      data.approvedAt = null;
      data.rejectReason = reason;
      await prisma.approvalStep.deleteMany({ where: { module: 'expense', documentId: id } });
    } else if (actionKey === 'pay') {
      payMethod = PAY_METHOD_LABEL[body?.payMethod] ? body.payMethod : 'transfer';
      data.paidAt = new Date();
      data.paidMethod = payMethod;
      data.paidRef = body?.payRef?.trim() || null;
    }

    const updated = await prisma.expenseClaim.update({ where: { id }, data, include: INCLUDE });

    await writeAudit({
      session,
      action: `expense.${actionKey}`,
      entityType: 'expense_claim',
      entityId: id,
      before: { status: claim.status },
      after: {
        status: updated.status,
        reason: reason ?? null,
        ...(payMethod ? { payMethod, payRef: updated.paidRef } : {}),
      },
      companyId: claim.companyId,
      request,
    });

    return ok({
      claim: updated,
      approval: chain?.roles.length
        ? {
            progress: progressText({ roles: chain.roles, steps: [...chain.steps, {}] }),
            complete: updated.status === 'approved',
          }
        : null,
    });
  } catch (err) {
    return routeError('[api/finance/:id PATCH]', err);
  }
}

/**
 * PUT — แก้ไขใบเบิกจ่ายที่ยื่นไปแล้ว
 *
 * รับทั้งการแก้เนื้อใบ (หัวข้อ ยอด หมวด วันที่ คำอธิบาย) และการจัดการใบเสร็จ
 * (แนบเพิ่ม / ลบทิ้ง) ในคำขอเดียว เพราะหน้าจอแก้ทั้งสองอย่างพร้อมกันในฟอร์มเดียว
 * — ถ้าแยกเป็นสองปลายทาง ผู้ใช้ที่แนบไฟล์แล้วปิดหน้าไปโดยไม่กดบันทึกจะได้ใบที่มี
 * ไฟล์ใหม่แต่ยอดเงินเก่า ซึ่งไม่มีใครตั้งใจ
 *
 * `receipts` ที่ส่งมาคือ **ชุดเต็มที่ต้องการให้เหลือ** ไม่ใช่ส่วนต่าง — ไฟล์ที่ไม่อยู่
 * ในชุดถือว่าถูกลบ อ่านง่ายกว่าการส่ง add/remove แยกกันแล้วมาคิดว่าอะไรหายไป
 */
export async function PUT(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  try {
    const claim = await prisma.expenseClaim.findUnique({ where: { id }, include: INCLUDE });
    if (!claim) return notFound('ไม่พบใบเบิกจ่ายนี้');
    if (!canSee(session, claim)) return forbidden();

    const isOwner = Boolean(session.employeeId) && session.employeeId === claim.employeeId;
    const gate = editability(claim, { isOwner, canApprove: can(session, 'expense.approve') });
    if (!gate.ok) return badRequest(gate.reason);

    // ---- ใบเสร็จ ----
    const incoming = Array.isArray(body?.receipts) ? body.receipts : null;
    let receipts = claim.receipts;

    if (incoming) {
      if (incoming.length > MAX_RECEIPTS) {
        return badRequest(`แนบใบเสร็จได้ไม่เกิน ${MAX_RECEIPTS} ไฟล์ต่อหนึ่งใบเบิก`);
      }
      for (const r of incoming) {
        if (!r?.fileKey || typeof r.fileKey !== 'string') return badRequest('ไฟล์ใบเสร็จไม่ถูกต้อง');
        if (r.mimeType && !RECEIPT_MIMES.includes(r.mimeType)) {
          return badRequest('ใบเสร็จรองรับเฉพาะรูปภาพ (JPG · PNG · WebP · HEIC) และไฟล์ PDF');
        }
      }
    }

    // ---- เนื้อใบ ----
    const patch = {};
    const wantsContentEdit = ['title', 'category', 'amount', 'claimDate', 'description'].some(
      (k) => k in (body ?? {})
    );

    if (wantsContentEdit) {
      const draft = {
        title: body.title ?? claim.title,
        category: body.category ?? claim.category,
        amount: body.amount ?? Number(claim.amount),
        claimDate: body.claimDate ?? claim.claimDate.toISOString().slice(0, 10),
        // ตรวจใบเสร็จจากชุดที่กำลังจะเหลือจริง ไม่ใช่จากที่มีอยู่เดิม
        receiptKey: (incoming ?? claim.receipts)[0]?.fileKey ?? null,
      };
      const invalid = validateClaim(draft, { requireReceipt: claim.status !== 'draft' });
      if (invalid) return badRequest(invalid);

      patch.title = draft.title.trim();
      patch.category = draft.category;
      patch.amount = Number(draft.amount);
      patch.claimDate = new Date(`${draft.claimDate}T00:00:00.000Z`);
      patch.description = body.description?.trim() || null;
    }

    /**
     * ผู้รับเงินบุคคลธรรมดา (ค่าจ้าง/พาร์ทไทม์) — แก้เลขบัตรและแนบสำเนาบัตรภายหลังได้
     * บังคับเลขบัตร 13 หลักเมื่อติ๊กว่าเป็นบุคคลธรรมดา (ยกเว้นฉบับร่าง) · สำเนาบัตรไม่บังคับ
     */
    if (['payeeIsIndividual', 'payeeCitizenId', 'payeeIdCardKey'].some((k) => k in (body ?? {}))) {
      const individual = 'payeeIsIndividual' in body ? Boolean(body.payeeIsIndividual) : claim.payeeIsIndividual;
      const citizenId = String(('payeeCitizenId' in body ? body.payeeCitizenId : claim.payeeCitizenId) ?? '').replace(/\D/g, '');
      if (individual && claim.status !== 'draft' && !isCitizenId(citizenId)) {
        return badRequest('กรุณากรอกเลขประจำตัวประชาชน 13 หลักของผู้รับเงินให้ถูกต้อง — บัญชีใช้ทำ ภ.ง.ด.');
      }
      const idCard = 'payeeIdCardKey' in body ? body.payeeIdCardKey : claim.payeeIdCardKey;
      patch.payeeIsIndividual = individual;
      patch.payeeCitizenId = individual ? citizenId || null : null;
      patch.payeeIdCardKey = individual && typeof idCard === 'string' && idCard.startsWith('company/') ? idCard : null;
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (incoming) {
        const keep = incoming.filter((r) => r.id).map((r) => r.id);
        await tx.expenseReceipt.deleteMany({
          where: { claimId: id, ...(keep.length ? { id: { notIn: keep } } : {}) },
        });

        for (const [index, r] of incoming.entries()) {
          if (r.id) {
            await tx.expenseReceipt.update({ where: { id: r.id }, data: { sortOrder: index } });
          } else {
            await tx.expenseReceipt.create({
              data: {
                claimId: id,
                fileKey: r.fileKey,
                fileName: r.fileName?.slice(0, 255) || null,
                mimeType: r.mimeType?.slice(0, 100) || null,
                sizeBytes: Number.isFinite(Number(r.sizeBytes)) ? Number(r.sizeBytes) : null,
                sortOrder: index,
                uploadedById: session.sub,
              },
            });
          }
        }

        /**
         * คอลัมน์เดิมบนใบเบิกชี้ไปที่ไฟล์แรกเสมอ
         *
         * หน้ารายการ ไฟล์ที่ส่งออก และการแจ้งเตือนยังอ่านช่องนี้อยู่ — ถ้าปล่อยให้
         * ค้างชี้ไปไฟล์ที่เพิ่งถูกลบ จะกลายเป็นลิงก์เสียที่ไม่มีใครสังเกตจนกดแล้วพัง
         */
        const first = await tx.expenseReceipt.findFirst({
          where: { claimId: id },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        });
        patch.receiptKey = first?.fileKey ?? null;
        patch.receiptName = first?.fileName ?? null;
      }

      return tx.expenseClaim.update({ where: { id }, data: patch, include: INCLUDE });
    });

    await writeAudit({
      session,
      action: 'expense.edit',
      entityType: 'expense_claim',
      entityId: id,
      before: {
        title: claim.title,
        amount: Number(claim.amount),
        category: claim.category,
        receipts: claim.receipts.length,
        // เลขบัตรเก็บลงประวัติเฉพาะ 4 หลักท้าย — audit log ถูกเปิดอ่านกว้างกว่าตัวใบ
        payeeIsIndividual: claim.payeeIsIndividual,
        payeeCitizenId: maskId(claim.payeeCitizenId),
        payeeIdCard: Boolean(claim.payeeIdCardKey),
      },
      after: {
        title: updated.title,
        amount: Number(updated.amount),
        category: updated.category,
        receipts: updated.receipts.length,
        payeeIsIndividual: updated.payeeIsIndividual,
        payeeCitizenId: maskId(updated.payeeCitizenId),
        payeeIdCard: Boolean(updated.payeeIdCardKey),
      },
      companyId: claim.companyId,
      request,
    });

    return ok({ claim: updated, message: 'บันทึกการแก้ไขแล้ว' });
  } catch (err) {
    return routeError('[api/finance/:id PUT]', err);
  }
}

function canSee(session, claim) {
  if (session.role === 'owner' || session.role === 'management') return true;
  // เจ้าของใบเห็นใบของตัวเองเสมอ แม้จะขอในนามบริษัทอื่นในเครือ
  if (session.employeeId && session.employeeId === claim.employeeId) return true;
  if (claim.companyId !== session.companyId) return false;
  if (can(session, 'expense.approve')) return true;
  return session.employeeId === claim.employeeId;
}

const maskId = (v) => (v ? `•••••••••${String(v).slice(-4)}` : null);
