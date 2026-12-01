/**
 * GET   /api/leave/:id           — one request
 * PATCH /api/leave/:id           — { action: 'approve' | 'reject' | 'cancel' }
 *
 * The balance only ever moves inside the same transaction as the status change,
 * so `used + remaining` cannot drift from `totalQuota` if a request is approved
 * and then cancelled. Approving deducts; cancelling an already-approved request
 * hands the days back.
 */

import { prisma } from '@/lib/db';
import { authorize, can, crossCompany, ownsEmployee } from '@/lib/session';
import { applyBalanceDelta, leaveYearOf } from '@/lib/leave';
import { writeAudit } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { leaveDecidedFlex } from '@/lib/flex';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

async function load(id) {
  return prisma.leaveRequest.findUnique({
    where: { id },
    include: {
      leaveType: true,
      employee: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          nickname: true,
          employeeCode: true,
          department: { select: { name: true } },
        },
      },
      approvedBy: { select: { fullName: true } },
      createdBy: { select: { fullName: true } },
      attachments: { where: { deletedAt: null }, select: { id: true, title: true, storageKey: true } },
    },
  });
}

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'leave.view');
  if (response) return response;

  const { id } = await params;
  try {
    const row = await load(id);
    if (!row) return notFound('ไม่พบใบลานี้');
    // ข้ามบริษัทได้ตามขอบเขตของสิทธิ์ ไม่ใช่ตามตำแหน่ง — เดิมเช็คแค่ 'management'
    // ทำให้เจ้าของระบบซึ่งมีสิทธิ์สูงสุดเปิดใบลาของบริษัทอื่นไม่ได้
    if (!crossCompany(session, 'leave.view') && row.companyId !== session.companyId) return forbidden();
    if (!ownsEmployee(session, row.employeeId, 'leave.view')) return forbidden();

    const balance = await prisma.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: {
          employeeId: row.employeeId,
          leaveTypeId: row.leaveTypeId,
          year: leaveYearOf(row.startDate),
        },
      },
    });

    return ok({ request: row, balance });
  } catch (err) {
    return routeError('[api/leave/:id GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  const action = body?.action;
  if (!['approve', 'reject', 'cancel'].includes(action)) {
    return badRequest('การกระทำไม่ถูกต้อง');
  }

  try {
    const row = await load(id);
    if (!row) return notFound('ไม่พบใบลานี้');
    // ข้ามบริษัทได้ตามขอบเขตของสิทธิ์ ไม่ใช่ตามตำแหน่ง — เดิมเช็คแค่ 'management'
    // ทำให้เจ้าของระบบซึ่งมีสิทธิ์สูงสุดเปิดใบลาของบริษัทอื่นไม่ได้
    if (!crossCompany(session, 'leave.view') && row.companyId !== session.companyId) return forbidden();

    // approve/reject need the approver permission; cancel is also allowed to the
    // owner of a request that has not been decided yet.
    if (action === 'cancel') {
      const isOwner = session.employeeId && session.employeeId === row.employeeId;
      if (!isOwner && !can(session, 'leave.approve')) return forbidden();
    } else if (!can(session, 'leave.approve')) {
      return forbidden('ไม่มีสิทธิ์อนุมัติใบลา');
    }

    if (action !== 'cancel' && row.status !== 'pending') {
      return badRequest('ใบลานี้ได้รับการพิจารณาไปแล้ว');
    }
    if (action === 'cancel' && row.status === 'cancelled') {
      return badRequest('ใบลานี้ถูกยกเลิกไปแล้ว');
    }
    if (action === 'reject' && !body?.reason?.trim()) {
      return badRequest('กรุณาระบุเหตุผลที่ไม่อนุมัติ');
    }

    const year = leaveYearOf(row.startDate);
    const days = Number(row.totalDays);
    const deducts = row.leaveType?.deductsBalance;

    const updated = await prisma.$transaction(async (tx) => {
      const data =
        action === 'approve'
          ? { status: 'approved', approvedById: session.sub, approvedAt: new Date(), rejectReason: null }
          : action === 'reject'
            ? { status: 'rejected', approvedById: session.sub, approvedAt: new Date(), rejectReason: body.reason.trim() }
            : { status: 'cancelled', cancelledAt: new Date() };

      const next = await tx.leaveRequest.update({ where: { id }, data });

      if (deducts) {
        if (action === 'approve') {
          await applyBalanceDelta(tx, { employeeId: row.employeeId, leaveTypeId: row.leaveTypeId, year, date: row.startDate, days });
        } else if (action === 'cancel' && row.status === 'approved') {
          // Return the days that were taken when it was approved.
          await applyBalanceDelta(tx, { employeeId: row.employeeId, leaveTypeId: row.leaveTypeId, year, date: row.startDate, days: -days });
        }
      }
      return next;
    });

    await writeAudit({
      session,
      action: `leave.${action}`,
      entityType: 'leave_request',
      entityId: id,
      before: { status: row.status },
      after: { status: updated.status },
      companyId: row.companyId,
      request,
    });

    if (action !== 'cancel') {
      const balance = deducts
        ? await prisma.leaveBalance.findUnique({
            where: {
              employeeId_leaveTypeId_year: { employeeId: row.employeeId, leaveTypeId: row.leaveTypeId, year },
            },
          })
        : null;

      const who = row.employee?.nickname || `${row.employee?.firstName ?? ''} ${row.employee?.lastName ?? ''}`.trim();
      notify(
        'leave_approved',
        row.companyId,
        leaveDecidedFlex({
          employeeName: who,
          leaveTypeName: row.leaveType?.nameTh,
          startDate: row.startDate,
          endDate: row.endDate,
          totalDays: days,
          approved: action === 'approve',
          approverName: session.name,
          rejectReason: updated.rejectReason,
          remaining: balance ? Number(balance.remaining) : null,
          requestId: id,
        }),
        { referenceType: 'leave_request', referenceId: id }
      );
    }

    return ok({ request: updated });
  } catch (err) {
    return routeError('[api/leave/:id PATCH]', err);
  }
}
