/**
 * GET  /api/leave   — list, scoped by role
 * POST /api/leave   — submit a request, or record one on someone's behalf
 *
 * §4.4 flow: pick type + dates + reason -> system checks the balance -> the
 * request enters the approval queue -> approval deducts the balance and pushes
 * a Flex Message to the LINE group -> it appears on the homepage calendar.
 *
 * A manual entry (§4.3, บริหาร/แอดมิน กรอกวันลาย้อนหลัง) skips the queue: it is
 * written as already-approved and deducts immediately, because it is recording
 * something that already happened rather than asking permission for it.
 */

import { prisma } from '@/lib/db';
import { authorize, can, crossCompany } from '@/lib/session';
import { viewOwnerScope } from '@/lib/company-filter';
import { toISODate } from '@/lib/thai';
import {
  countWorkingDays,
  DEFAULT_WEEKLY_DAYS_OFF,
  holidaySet,
  checkBalance,
  checkAdvanceNotice,
  applyBalanceDelta,
  resolveBalance,
  leaveYearOf,
  rangesOverlap,
} from '@/lib/leave';
import { writeAudit } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { leaveRequestedFlex, leaveDecidedFlex } from '@/lib/flex';
import { ok, created, badRequest, notFound, forbidden, readJson, serverError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'leave.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');
  const employeeId = searchParams.get('employeeId');
  const year = Number(searchParams.get('year')) || undefined;
  const take = Math.min(200, Number(searchParams.get('take')) || 50);

  try {
    const where = {
      ...await viewOwnerScope(session, 'leave.view'),
      ...(status && status !== 'all' ? { status } : {}),
      ...(employeeId && can(session, 'leave.view') && session.role !== 'employee'
        ? { employeeId }
        : {}),
      ...(year
        ? { startDate: { gte: new Date(year, 0, 1), lte: new Date(year, 11, 31, 23, 59, 59) } }
        : {}),
    };

    const [rows, counts] = await Promise.all([
      prisma.leaveRequest.findMany({
        where,
        include: {
          leaveType: { select: { nameTh: true, colorHex: true, code: true } },
          employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
          approvedBy: { select: { fullName: true } },
          createdBy: { select: { fullName: true } },
        },
        orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
        take,
      }),
      prisma.leaveRequest.groupBy({
        by: ['status'],
        where: await viewOwnerScope(session, 'leave.view'),
        _count: { _all: true },
      }),
    ]);

    return ok({
      requests: rows,
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
    });
  } catch (err) {
    console.error('[api/leave GET]', err);
    return serverError();
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'leave.request.self');
  if (response) return response;

  const body = await readJson(request);
  if (!body?.leaveTypeId || !body?.startDate || !body?.endDate) {
    return badRequest('กรุณาเลือกประเภทการลาและช่วงวันที่');
  }

  const start = new Date(body.startDate);
  const end = new Date(body.endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return badRequest('รูปแบบวันที่ไม่ถูกต้อง');
  if (end < start) return badRequest('วันสิ้นสุดต้องไม่มาก่อนวันเริ่มต้น');

  // Whose leave is this?
  const targetEmployeeId = body.employeeId ?? session.employeeId;
  if (!targetEmployeeId) {
    return badRequest('บัญชีของคุณยังไม่ได้ผูกกับข้อมูลพนักงาน กรุณาติดต่อฝ่ายบุคคล');
  }
  const isForSomeoneElse = targetEmployeeId !== session.employeeId;
  if (isForSomeoneElse && !can(session, 'leave.manualEntry')) {
    return forbidden('ไม่มีสิทธิ์กรอกวันลาให้พนักงานคนอื่น');
  }

  try {
    const employee = await prisma.employee.findUnique({
      where: { id: targetEmployeeId },
      // weeklyDaysOff — ธุรกิจที่เปิดทุกวันต้องยื่นลาวันเสาร์–อาทิตย์ได้ (ดู countWorkingDays)
      include: { company: { select: { id: true, weeklyDaysOff: true } } },
    });
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');
    if (!crossCompany(session, 'leave.view') && employee.companyId !== session.companyId) {
      return forbidden('พนักงานคนนี้อยู่คนละบริษัท');
    }

    const leaveType = await prisma.leaveType.findFirst({
      where: { id: body.leaveTypeId, companyId: employee.companyId, isActive: true },
    });
    if (!leaveType) return badRequest('ไม่พบประเภทการลาที่เลือก');

    // ลากิจ/ลาพักร้อนต้องยื่นล่วงหน้า (ดู ADVANCE_NOTICE_DAYS ใน lib/leave.js)
    // ผู้มีสิทธิ์กรอกวันลาให้คนอื่นข้ามได้ เพราะบางครั้งต้องบันทึกเคสที่หัวหน้า
    // อนุมัติปากเปล่าไปแล้ว แต่ต้องกดยืนยันตั้งใจ ไม่ใช่ข้ามให้เงียบ ๆ
    const notice = checkAdvanceNotice(leaveType, start);
    const noticeOverridden =
      !notice.ok && isForSomeoneElse && can(session, 'leave.manualEntry') && body.overrideAdvanceNotice === true;
    if (!notice.ok && !noticeOverridden) {
      return badRequest(
        isForSomeoneElse
          ? `${notice.message} — ถ้าจำเป็นต้องบันทึกจริง ให้ติ๊กยืนยันข้ามกติกาล่วงหน้า`
          : notice.message
      );
    }

    const year = leaveYearOf(start);

    // Working days = calendar days minus weekends minus company holidays.
    const holidays = await prisma.companyHoliday.findMany({
      where: { companyId: employee.companyId, OR: [{ year }, { year: null }, { isRecurring: true }] },
    });
    const totalDays = countWorkingDays(start, end, holidaySet(holidays, year), {
      halfDay: Boolean(body.isHalfDay),
      weeklyDaysOff: employee.company?.weeklyDaysOff,
    });
    if (totalDays <= 0) {
      /**
       * บอกให้ชัดว่าติดวันหยุดแบบไหน
       *
       * ข้อความเดิมบอกแค่ "เป็นวันหยุดทั้งหมด" ซึ่งคนยื่นแยกไม่ออกว่าระบบเสียหรือ
       * เป็นกติกาจริง — โดยเฉพาะตอนเลือกวันเดียวแล้วบังเอิญตรงเสาร์–อาทิตย์
       * (เจอจริง: มีคนแจ้งว่า "กดส่งใบลาไม่ได้" ทั้งที่ระบบทำงานถูกต้อง)
       */
      return badRequest(offReasonMessage(start, end, holidaySet(holidays, year), employee.company?.weeklyDaysOff));
    }

    // Block double-booking the same days.
    const overlapping = await prisma.leaveRequest.findMany({
      where: {
        employeeId: employee.id,
        status: { in: ['pending', 'approved'] },
        startDate: { lte: end },
        endDate: { gte: start },
      },
      select: { id: true, startDate: true, endDate: true },
    });
    if (overlapping.some((o) => rangesOverlap(start, end, o.startDate, o.endDate))) {
      return badRequest('มีใบลาในช่วงวันที่นี้อยู่แล้ว');
    }

    // หาก้อนโควต้าที่ครอบวันเริ่มลาก่อน แล้วค่อยถอยไปก้อนของปีปฏิทิน (ดู lib/leave.js)
    const balance = await resolveBalance(prisma, {
      employeeId: employee.id,
      leaveTypeId: leaveType.id,
      date: start,
      year,
    });
    const balanceCheck = checkBalance(balance, totalDays, leaveType);
    if (!balanceCheck.ok) return badRequest(balanceCheck.message);

    // A back-dated entry by an approver is a record, not a request.
    const status = isForSomeoneElse && body.autoApprove !== false ? 'approved' : 'pending';

    const leaveRequest = await prisma.$transaction(async (tx) => {
      const row = await tx.leaveRequest.create({
        data: {
          companyId: employee.companyId,
          employeeId: employee.id,
          leaveTypeId: leaveType.id,
          startDate: start,
          endDate: end,
          totalDays,
          isHalfDay: Boolean(body.isHalfDay),
          halfDayPeriod: body.isHalfDay ? (body.halfDayPeriod ?? 'morning') : null,
          reason: body.reason?.trim() || null,
          status,
          isManualEntry: isForSomeoneElse,
          createdById: session.sub,
          ...(status === 'approved' ? { approvedById: session.sub, approvedAt: new Date() } : {}),
        },
        include: {
          leaveType: true,
          employee: { select: { firstName: true, lastName: true, nickname: true } },
        },
      });

      if (status === 'approved' && leaveType.deductsBalance) {
        await applyBalanceDelta(tx, {
          employeeId: employee.id,
          leaveTypeId: leaveType.id,
          year,
          date: start,
          days: totalDays,
        });
      }
      return row;
    });

    await writeAudit({
      session,
      action: isForSomeoneElse ? 'leave.manual_entry' : 'leave.request',
      entityType: 'leave_request',
      entityId: leaveRequest.id,
      after: {
        status,
        totalDays,
        startDate: start,
        endDate: end,
        ...(noticeOverridden ? { advanceNoticeOverridden: notice.requiredDays } : {}),
      },
      companyId: employee.companyId,
      request,
    });

    const who =
      leaveRequest.employee?.nickname ||
      `${leaveRequest.employee?.firstName ?? ''} ${leaveRequest.employee?.lastName ?? ''}`.trim();

    // Fire-and-forget: LINE must never delay the response.
    const flex =
      status === 'approved'
        ? leaveDecidedFlex({
            employeeName: who,
            leaveTypeName: leaveType.nameTh,
            startDate: start,
            endDate: end,
            totalDays,
            approved: true,
            approverName: session.name,
            remaining: balanceCheck.remainingAfter,
            requestId: leaveRequest.id,
          })
        : leaveRequestedFlex({
            employeeName: who,
            leaveTypeName: leaveType.nameTh,
            startDate: start,
            endDate: end,
            totalDays,
            reason: leaveRequest.reason,
            requestId: leaveRequest.id,
          });

    notify(status === 'approved' ? 'leave_approved' : 'leave_requested', employee.companyId, flex, {
      referenceType: 'leave_request',
      referenceId: leaveRequest.id,
    });

    return created({ request: leaveRequest, remainingAfter: balanceCheck.remainingAfter });
  } catch (err) {
    console.error('[api/leave POST]', err);
    return serverError();
  }
}

/**
 * อธิบายว่าทำไมช่วงที่เลือกถึงนับวันลาไม่ได้ — วันหยุดประจำสัปดาห์ หรือวันหยุดบริษัท
 *
 * ตั้งค่าวันหยุดประจำสัปดาห์ได้ที่หน้าข้อมูลบริษัท จึงบอกทางไปแก้ไว้ด้วย เผื่อว่า
 * บริษัทนั้นเปิดทำการวันเสาร์จริงแต่ยังไม่ได้ตั้งค่า
 */
function offReasonMessage(start, end, holidays, weeklyDaysOff) {
  const daysOff = new Set(weeklyDaysOff ?? DEFAULT_WEEKLY_DAYS_OFF);
  const names = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  const cursor = new Date(start);
  const last = new Date(end);
  const hitWeekly = new Set();
  let hitHoliday = false;

  while (cursor <= last) {
    if (daysOff.has(cursor.getDay())) hitWeekly.add(names[cursor.getDay()]);
    else if (holidays.has(toISODate(cursor))) hitHoliday = true;
    cursor.setDate(cursor.getDate() + 1);
  }

  if (hitWeekly.size > 0) {
    return (
      `วันที่เลือกตรงกับวันหยุดประจำสัปดาห์ (${[...hitWeekly].join(' · ')}) จึงไม่นับเป็นวันลา — ` +
      'ถ้าบริษัทเปิดทำการวันนี้ ให้แก้ที่หน้าข้อมูลบริษัท หัวข้อ "วันหยุดประจำสัปดาห์"'
    );
  }
  if (hitHoliday) return 'วันที่เลือกเป็นวันหยุดของบริษัททั้งหมด ไม่ต้องยื่นใบลา';
  return 'ช่วงวันที่เลือกไม่มีวันทำงานเลย ไม่ต้องยื่นใบลา';
}
