/**
 * GET  /api/purchase — รายการใบขอซื้อตามสิทธิ์
 * POST /api/purchase — สร้างใบขอซื้อ (ส่งขออนุมัติทันที หรือเก็บเป็นร่าง)
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewOwnerScope } from '@/lib/company-filter';
import { nextPrNumber, withOwnRequests, hideOthersDrafts } from '@/lib/purchase';
import { readPurchaseInput, resolveRequesterId, planApproveNow, submitFields, recordApproveNow } from '@/lib/purchase-input';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, readJson, serverError, isUuid } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'purchase.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');

  try {
    // ร่างเห็นเฉพาะเจ้าของใบ — ซ้อนด้วย AND เพราะ visible อาจมี OR ของตัวเองอยู่แล้ว
    const visible = {
      AND: [withOwnRequests(await viewOwnerScope(session, 'purchase.view', 'requesterId'), session), hideOthersDrafts(session)],
    };
    const where = {
      ...visible,
      deletedAt: null,
      ...(status && status !== 'all' ? { status } : {}),
    };

    const [requests, counts] = await Promise.all([
      prisma.purchaseRequest.findMany({
        where,
        include: {
          requester: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
          department: { select: { name: true } },
          approvedBy: { select: { fullName: true } },
          items: { orderBy: { sortOrder: 'asc' } },
        },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
      prisma.purchaseRequest.groupBy({
        by: ['status'],
        where: { ...visible, deletedAt: null },
        _count: { _all: true },
        _sum: { totalAmount: true },
      }),
    ]);

    return ok({ requests, counts });
  } catch (err) {
    console.error('[api/purchase GET]', err);
    return serverError();
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'purchase.create');
  if (response) return response;

  const body = await readJson(request);
  // ปุ่มหลักของฟอร์มคือ "บันทึกร่าง" — ส่งขออนุมัติเฉพาะเมื่อขอมาชัด ๆ
  const submitNow = body?.submit === true;

  const requesterId = await resolveRequesterId(session);
  if (!requesterId) {
    return badRequest(
      'บัญชีนี้ยังไม่ได้ผูกกับข้อมูลพนักงาน — ไปที่เมนูพนักงาน เปิดประวัติของคุณ (หรือเพิ่มใหม่) แล้วกด "ผูกกับบัญชีที่มีอยู่แล้ว" ที่แท็บ "บัญชีและสิทธิ์" จากนั้นลองใหม่'
    );
  }

  try {
    /**
     * ขอซื้อในนามบริษัทไหนในเครือ — ไม่ส่งมา = บริษัทของผู้ขอ
     *
     * บริษัทที่เลือกเป็นเจ้าของใบ: ใช้เลขที่ชุดของบริษัทนั้น อัตรา VAT ของบริษัทนั้น
     * และไปเข้าคิวผู้อนุมัติของบริษัทนั้น (สายอนุมัติอ่านจาก row.companyId)
     */
    const companyId = isUuid(body?.companyId ?? '') ? body.companyId : session.companyId;
    const parsed = await readPurchaseInput(body, { companyId, submitting: submitNow });
    if (parsed.error) return badRequest(parsed.error);
    const { company, fields, itemRows } = parsed.input;

    const approveNow =
      submitNow && body.approveNow === true ? await planApproveNow(session, companyId, fields.totalAmount) : null;

    const result = await prisma.$transaction(async (tx) => {
      const prNumber = await nextPrNumber(tx, {
        companyId,
        year: new Date().getFullYear(),
        useBuddhistYear: company?.numberUsesBuddhistYear ?? true,
      });

      const row = await tx.purchaseRequest.create({
        data: {
          companyId,
          prNumber,
          requesterId,
          // แผนกเป็นของบริษัทผู้ขอ — ขอในนามบริษัทอื่นไม่ผูกแผนก ไม่งั้นรายงานแยกแผนกของบริษัทนั้นเพี้ยน
          departmentId: companyId === session.companyId ? (session.departmentId ?? null) : null,
          ...fields,
          ...(submitNow ? submitFields(session, approveNow) : { status: 'draft', submittedAt: null }),
          items: { create: itemRows },
        },
        include: { items: true },
      });

      await tx.purchaseRequestEvent.create({
        data: {
          requestId: row.id,
          action: submitNow ? 'submit' : 'create',
          toStatus: submitNow ? 'pending' : 'draft',
          actorId: session.sub,
          actorName: session.name,
          reason: submitNow ? 'ส่งขออนุมัติ' : 'บันทึกเป็นร่าง',
        },
      });

      await recordApproveNow(tx, { session, companyId, requestId: row.id, approveNow });
      return row;
    });

    await writeAudit({
      session,
      action: 'purchase.create',
      entityType: 'purchase_request',
      entityId: result.id,
      after: { prNumber: result.prNumber, total: Number(result.totalAmount), status: result.status },
      companyId,
      request,
    });

    return created({ request: result, approved: result.status === 'approved' });
  } catch (err) {
    console.error('[api/purchase POST]', err);
    return serverError();
  }
}
