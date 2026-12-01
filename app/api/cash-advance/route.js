/**
 * GET  /api/cash-advance — รายการเงินทดรองจ่ายตามสิทธิ์ พร้อมยอดสรุป
 * POST /api/cash-advance — สร้างคำขอเบิกเงินทดรอง (ส่งขออนุมัติทันที หรือเก็บเป็นร่าง)
 */

import { prisma } from '@/lib/db';
import { isCostCenter } from '@/lib/cost-center';
import { authorize } from '@/lib/session';
import { viewOwnerScope, withOwnRecords } from '@/lib/company-filter';
import {
  ADVANCE_STATUS,
  nextRequestNo,
  validateRequest,
  clearingStatus,
} from '@/lib/advance';
import { writeAudit } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { advanceRequestedFlex } from '@/lib/flex';
import { ok, created, badRequest, readJson, routeError, isUuid } from '@/lib/json';

const LIST_INCLUDE = {
  requester: {
    select: { id: true, firstName: true, lastName: true, nickname: true, employeeCode: true },
  },
  approvedBy: { select: { fullName: true } },
  paidBy: { select: { fullName: true } },
  _count: { select: { items: true } },
};

export async function GET(request) {
  const { session, response } = await authorize(request, 'advance.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');
  const onlyOverdue = searchParams.get('overdue') === '1';

  try {
    const scope = withOwnRecords(await viewOwnerScope(session, 'advance.view', 'requesterId'), session, 'requesterId');

    const [rows, groups] = await Promise.all([
      prisma.cashAdvance.findMany({
        where: { ...scope, ...(status && status !== 'all' ? { status } : {}) },
        include: LIST_INCLUDE,
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      prisma.cashAdvance.groupBy({
        by: ['status'],
        where: scope,
        _sum: { requestedAmount: true, spentAmount: true },
        _count: { _all: true },
      }),
    ]);

    // แนบสถานะการเลยกำหนดเคลียร์มากับแต่ละแถว — หน้าจอไม่ต้องคิดวันที่เอง
    const advances = rows.map((a) => ({ ...a, clearing: clearingStatus(a) }));
    const filtered = onlyOverdue ? advances.filter((a) => a.clearing?.overdue) : advances;

    const summary = {};
    for (const key of Object.keys(ADVANCE_STATUS)) {
      const row = groups.find((g) => g.status === key);
      summary[key] = {
        count: row?._count?._all ?? 0,
        requested: Number(row?._sum?.requestedAmount ?? 0),
        spent: Number(row?._sum?.spentAmount ?? 0),
      };
    }
    summary.overdue = advances.filter((a) => a.clearing?.overdue).length;

    return ok({ advances: filtered, summary });
  } catch (err) {
    return routeError('[api/cash-advance GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'advance.create');
  if (response) return response;

  if (!session.employeeId) {
    return badRequest('บัญชีของคุณยังไม่ได้ผูกกับข้อมูลพนักงาน กรุณาติดต่อฝ่ายบุคคล');
  }

  const body = await readJson(request);
  const invalid = validateRequest(body);
  if (invalid) return badRequest(invalid);

  // ธุรกิจที่ใบนี้เป็นต้นทุน — ต้องเลือกทุกใบใหม่ (หน้าวิเคราะห์ธุรกิจใช้คิดต้นทุนรายสาย)
  if (!isCostCenter(body?.businessLine)) {
    return badRequest('กรุณาเลือกว่าค่าใช้จ่ายนี้เป็นของธุรกิจไหน หรือเป็นค่าใช้จ่ายทั่วไปของออฟฟิศ');
  }

  const submitNow = body.submit !== false;

  try {
    /**
     * ขอในนามบริษัทไหนในเครือ — ไม่ส่งมา = บริษัทของผู้ขอ
     * บริษัทที่เลือกเป็นเจ้าของใบ: เลขที่ชุดของบริษัทนั้น และเข้าคิวผู้อนุมัติของบริษัทนั้น
     */
    const companyId = isUuid(body?.companyId ?? '') ? body.companyId : session.companyId;
    const company = await prisma.company.findFirst({
      where: { id: companyId, isActive: true },
      select: { numberUsesBuddhistYear: true },
    });
    if (!company) return badRequest('ไม่พบบริษัทที่เลือก หรือบริษัทนี้ปิดใช้งานแล้ว');

    const advance = await prisma.$transaction(async (tx) => {
      const requestNo = await nextRequestNo(tx, {
        companyId: companyId,
        year: new Date().getFullYear(),
        useBuddhistYear: company?.numberUsesBuddhistYear ?? true,
      });

      const row = await tx.cashAdvance.create({
        data: {
          companyId: companyId,
          requestNo,
          requesterId: session.employeeId,
          purpose: body.purpose.trim(),
          businessLine: body.businessLine,
          requestedAmount: Number(body.requestedAmount),
          expectedUseDate: new Date(`${body.expectedUseDate}T00:00:00.000Z`),
          status: submitNow ? 'pending_advance_approval' : 'draft',
          submittedAt: submitNow ? new Date() : null,
        },
        include: LIST_INCLUDE,
      });

      await tx.cashAdvanceEvent.create({
        data: {
          advanceId: row.id,
          action: submitNow ? 'submit' : 'create',
          toStatus: row.status,
          amount: row.requestedAmount,
          actorId: session.sub,
          actorName: session.name,
          reason: submitNow ? 'ส่งขออนุมัติการเบิกเงินทดรอง' : 'บันทึกเป็นร่าง',
        },
      });

      return row;
    });

    await writeAudit({
      session,
      action: 'advance.create',
      entityType: 'cash_advance',
      entityId: advance.id,
      after: {
        requestNo: advance.requestNo,
        amount: Number(advance.requestedAmount),
        status: advance.status,
      },
      request,
    });

    if (submitNow) {
      notify(
        'advance_requested',
        companyId,
        advanceRequestedFlex({
          employeeName: session.name,
          requestNo: advance.requestNo,
          purpose: advance.purpose,
          amount: Number(advance.requestedAmount),
          expectedUseDate: advance.expectedUseDate,
          advanceId: advance.id,
        }),
        { referenceType: 'cash_advance', referenceId: advance.id }
      ).catch(() => {});
    }

    return created({ advance });
  } catch (err) {
    return routeError('[api/cash-advance POST]', err);
  }
}
