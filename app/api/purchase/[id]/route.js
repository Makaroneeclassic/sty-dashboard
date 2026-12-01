/**
 * GET   /api/purchase/:id — ใบขอซื้อพร้อมประวัติทุกการกระทำ
 * PATCH /api/purchase/:id — { action, reason }
 *
 * action ที่รองรับอยู่ในตาราง PURCHASE_ACTIONS (lib/purchase.js) ซึ่ง UI
 * ใช้ตัวเดียวกันในการตัดสินว่าจะโชว์ปุ่มไหน ปุ่มที่กดได้จึงไม่มีทางโดน 400
 *
 * ทุกการเปลี่ยนสถานะถูกบันทึกลง purchase_request_events พร้อมเหตุผลและผู้ทำ
 * รวมถึง `revert` (ยกเลิกการอนุมัติ) ที่บังคับให้ระบุเหตุผลเสมอ
 */

import { prisma } from '@/lib/db';
import { authorize, can } from '@/lib/session';
import { PURCHASE_ACTIONS } from '@/lib/purchase';
import { rolesFor, nextStepFor, progressText } from '@/lib/approval';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

async function load(id) {
  return prisma.purchaseRequest.findUnique({
    where: { id },
    include: {
      requester: {
        select: { id: true, userId: true, firstName: true, lastName: true, nickname: true, employeeCode: true },
      },
      department: { select: { name: true } },
      approvedBy: { select: { fullName: true } },
      items: { orderBy: { sortOrder: 'asc' } },
      events: { orderBy: { createdAt: 'desc' } },
    },
  });
}

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'purchase.view');
  if (response) return response;

  const { id } = await params;
  const row = await load(id);
  if (!row || row.deletedAt) return notFound('ไม่พบใบขอซื้อนี้');
  if (!canSee(session, row)) return forbidden();
  return ok({ request: row });
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  const actionKey = body?.action;
  const def = PURCHASE_ACTIONS[actionKey];
  if (!def) return badRequest('การกระทำไม่ถูกต้อง');

  try {
    const row = await load(id);
    if (!row || row.deletedAt) return notFound('ไม่พบใบขอซื้อนี้');
    if (!canSee(session, row)) return forbidden();

    if (!def.from.includes(row.status)) {
      return badRequest(`ใบนี้อยู่ในสถานะที่ทำรายการนี้ไม่ได้`);
    }

    const isRequester = session.employeeId && session.employeeId === row.requesterId;
    const allowed = (def.byRequester && isRequester) || can(session, def.permission);
    if (!allowed) return forbidden('ไม่มีสิทธิ์ทำรายการนี้');

    const reason = body?.reason?.trim();
    if (def.requiresReason && !reason) {
      return badRequest(`กรุณาระบุเหตุผลสำหรับ "${def.label}"`);
    }

    // สั่งซื้อต้องมีสลิปโอน รับของต้องมีใบเสร็จ — ตรวจซ้ำฝั่งเซิร์ฟเวอร์ ไม่เชื่อหน้าจออย่างเดียว
    const fileKey = typeof body?.fileKey === 'string' ? body.fileKey : '';
    if (def.requiresFile && !fileKey.startsWith('company/')) {
      return badRequest(
        def.requiresFile === 'paymentSlip'
          ? 'กรุณาแนบสลิปการโอนเงินก่อนบันทึกว่าสั่งซื้อแล้ว'
          : 'กรุณาแนบใบเสร็จรับเงินก่อนบันทึกว่ารับของ/รับบริการแล้ว'
      );
    }
    const fileName = typeof body?.fileName === 'string' ? body.fileName.slice(0, 255) : null;

    // ---- สายอนุมัติหลายขั้นตามวงเงิน ----
    // บริษัทที่ไม่ได้ตั้งกติกาไว้จะได้ roles = [] แล้วทุกอย่างทำงานเหมือนเดิมทุกประการ
    let chain = null;
    if (actionKey === 'approve') {
      const [policies, steps] = await Promise.all([
        prisma.approvalPolicy.findMany({
          where: { companyId: row.companyId, module: 'purchase', isActive: true },
        }),
        prisma.approvalStep.findMany({
          where: { module: 'purchase', documentId: id },
          orderBy: { stepIndex: 'asc' },
        }),
      ]);

      const roles = rolesFor(policies, Number(row.totalAmount));
      const next = nextStepFor({ roles, steps, session });
      if (!next.canApprove) return forbidden(next.reason ?? 'อนุมัติขั้นนี้ไม่ได้');
      chain = { roles, steps, next };
    }

    const updated = await prisma.$transaction(async (tx) => {
      // ยังไม่ครบทุกขั้น = ใบยังอยู่สถานะเดิม (รออนุมัติ) แค่บันทึกว่าผ่านขั้นนี้แล้ว
      const finishesChain = !chain || chain.roles.length === 0 || chain.next.index + 1 >= chain.roles.length;
      const data = { status: finishesChain ? def.to : row.status };

      if (actionKey === 'approve') {
        if (chain?.roles.length) {
          await tx.approvalStep.create({
            data: {
              companyId: row.companyId,
              module: 'purchase',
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
          data.decisionReason = reason ?? null;
        }
      } else if (actionKey === 'submit') {
        data.submittedAt = new Date();
      } else if (actionKey === 'revert') {
        // ถอนอนุมัติ — ล้างผู้อนุมัติออก ใบกลับไปรอพิจารณาใหม่
        // ล้างขั้นที่ผ่านมาแล้วด้วย ไม่งั้นใบที่ถอนกลับมาจะเหลือให้กดแค่ขั้นสุดท้าย
        data.approvedById = null;
        data.approvedAt = null;
        data.decisionReason = reason;
        await tx.approvalStep.deleteMany({ where: { module: 'purchase', documentId: id } });
      } else if (actionKey === 'order') {
        data.orderedAt = new Date();
        data.paymentSlipKey = fileKey;
        data.paymentSlipName = fileName;
        data.paymentRef = body?.paymentRef?.trim()?.slice(0, 100) || null;
      } else if (actionKey === 'receive') {
        data.receivedAt = new Date();
        data.receiptKey = fileKey;
        data.receiptName = fileName;
      } else if (actionKey === 'unorder') {
        data.orderedAt = null;
        data.paymentSlipKey = null;
        data.paymentSlipName = null;
        data.paymentRef = null;
        data.decisionReason = reason;
      } else if (actionKey === 'unreceive') {
        data.receivedAt = null;
        data.receiptKey = null;
        data.receiptName = null;
        data.decisionReason = reason;
      } else if (reason) {
        data.decisionReason = reason;
      }

      const next = await tx.purchaseRequest.update({ where: { id }, data });

      await tx.purchaseRequestEvent.create({
        data: {
          requestId: id,
          action: actionKey,
          fromStatus: row.status,
          toStatus: def.to,
          reason: reason ?? null,
          actorId: session.sub,
          actorName: session.name,
        },
      });

      return next;
    });

    await writeAudit({
      session,
      action: `purchase.${actionKey}`,
      entityType: 'purchase_request',
      entityId: id,
      before: { status: row.status },
      after: { status: updated.status, reason: reason ?? null, ...(fileKey ? { file: fileKey } : {}) },
      companyId: row.companyId,
      request,
    });

    return ok({
      request: updated,
      // บอกกลับไปว่ายังเหลือกี่ขั้น เพื่อให้หน้าจอขึ้นข้อความให้ถูก
      // ("อนุมัติแล้ว" กับ "ผ่านขั้นที่ 1 แล้ว รออีกขั้น" คนละเรื่องกัน)
      approval: chain?.roles.length
        ? {
            progress: progressText({ roles: chain.roles, steps: [...chain.steps, {}] }),
            complete: updated.status === 'approved',
          }
        : null,
    });
  } catch (err) {
    return routeError('[api/purchase/:id PATCH]', err);
  }
}

function canSee(session, row) {
  if (session.role === 'owner' || session.role === 'management') return true;
  // ผู้ขอเห็นใบของตัวเองเสมอ แม้จะขอในนามบริษัทอื่นในเครือ
  if (session.employeeId && session.employeeId === row.requesterId) return true;
  if (row.companyId !== session.companyId) return false;
  if (can(session, 'purchase.approve')) return true;
  return session.employeeId === row.requesterId;
}
