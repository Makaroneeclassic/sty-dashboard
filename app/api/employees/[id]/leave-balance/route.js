/**
 * GET /api/employees/:id/leave-balance?year=2026 — โควต้า ยอดใช้ไป และประวัติการลา
 * PUT /api/employees/:id/leave-balance          — ตั้ง/แก้โควต้าของประเภทหนึ่ง
 *
 * แยกออกมาจาก /api/leave เพราะคนละมุมมองกัน: /api/leave มองเป็น "ใบลา" ส่วนที่นี่
 * มองเป็น "สิทธิ์วันลาของพนักงานคนหนึ่ง" ซึ่งเป็นสิ่งที่ฝ่ายบุคคลมาตั้งค่า ไม่ใช่สิ่งที่
 * พนักงานยื่นเข้ามา
 *
 * เรื่องช่วงเวลา (periodStart / periodEnd): ลาพักร้อนของหลายบริษัทนับรอบจากวันเริ่มงาน
 * ของแต่ละคน ไม่ใช่ปีปฏิทิน — ตั้งช่วงไว้แล้วใบลาที่วันเริ่มลาตกอยู่ในช่วงนั้นจะไปหัก
 * ก้อนนี้ (ดู resolveBalance ใน lib/leave.js) ไม่ตั้งก็ใช้ปีปฏิทินตามเดิม
 */

import { prisma } from '@/lib/db';
import { authorize, can, ownsEmployee } from '@/lib/session';
import { leaveYearOf } from '@/lib/leave';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

/** "2026-09-02" -> Date เที่ยงคืน UTC — คอลัมน์เป็น @db.Date จึงไม่เก็บเวลา */
function asDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function load(id) {
  return prisma.employee.findUnique({
    where: { id },
    select: {
      id: true,
      companyId: true,
      firstName: true,
      lastName: true,
      employeeCode: true,
      hireDate: true,
      userId: true,
    },
  });
}

/**
 * ผู้เรียกดูวันลาของพนักงานคนนี้ได้ไหม
 *
 * ดูของตัวเองได้เสมอ ส่วนของคนอื่นต้องมีสิทธิ์ leave.view ที่ครอบถึงเขา —
 * ใช้ ownsEmployee เหมือนปลายทางอื่นในโมดูลวันลา เพื่อไม่ให้กติกาแตกกันเอง
 */
function readable(session, employee) {
  if (session.employeeId && session.employeeId === employee.id) return true;
  if (employee.companyId !== session.companyId && !can(session, 'leave.view')) return false;
  return ownsEmployee(session, employee.id, 'leave.view');
}

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'leave.view');
  if (response) return response;

  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const year = Number(searchParams.get('year')) || new Date().getFullYear();

  try {
    const employee = await load(id);
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');
    if (!readable(session, employee)) return forbidden();

    const [types, balances, requests] = await Promise.all([
      prisma.leaveType.findMany({
        where: { companyId: employee.companyId, isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      prisma.leaveBalance.findMany({
        where: { employeeId: employee.id, year },
        orderBy: { leaveType: { sortOrder: 'asc' } },
      }),
      // ประวัติการใช้วันลา — เอาทุกสถานะมาแสดง ไม่ใช่เฉพาะที่อนุมัติแล้ว เพราะคนที่
      // เปิดดูอยากรู้ว่ายื่นอะไรค้างไว้ด้วย ไม่ใช่แค่ที่หักโควต้าไปแล้ว
      prisma.leaveRequest.findMany({
        where: { employeeId: employee.id },
        include: {
          leaveType: { select: { id: true, nameTh: true, colorHex: true, deductsBalance: true } },
          approvedBy: { select: { fullName: true } },
        },
        orderBy: { startDate: 'desc' },
        take: 200,
      }),
    ]);

    const byType = new Map(balances.map((b) => [b.leaveTypeId, b]));

    return ok({
      employee: {
        id: employee.id,
        name: `${employee.firstName} ${employee.lastName}`.trim(),
        employeeCode: employee.employeeCode,
        hireDate: employee.hireDate,
      },
      year,
      canAdjust: can(session, 'leave.balance.adjust'),
      // ส่งประเภทการลาทั้งชุดพร้อมโควต้าที่ตั้งไว้ (ถ้ามี) — หน้าจอจึงแสดงประเภทที่
      // "ยังไม่ได้ตั้งโควต้า" ได้ด้วย ซึ่งเป็นกรณีที่ฝ่ายบุคคลต้องเห็นมากที่สุด
      types: types.map((t) => {
        const b = byType.get(t.id);
        return {
          leaveTypeId: t.id,
          code: t.code,
          nameTh: t.nameTh,
          colorHex: t.colorHex,
          deductsBalance: t.deductsBalance,
          defaultQuota: Number(t.defaultQuota),
          balance: b
            ? {
                id: b.id,
                totalQuota: Number(b.totalQuota),
                used: Number(b.used),
                remaining: Number(b.remaining),
                periodStart: b.periodStart,
                periodEnd: b.periodEnd,
                note: b.note,
                updatedAt: b.updatedAt,
              }
            : null,
        };
      }),
      requests: requests.map((r) => ({
        id: r.id,
        leaveType: r.leaveType,
        startDate: r.startDate,
        endDate: r.endDate,
        totalDays: Number(r.totalDays),
        status: r.status,
        reason: r.reason,
        isManualEntry: r.isManualEntry,
        approvedBy: r.approvedBy?.fullName ?? null,
        // ปีที่ใบนี้ไปหักโควต้า ใช้แยกว่าใบไหนอยู่ในรอบที่กำลังดูอยู่
        chargedYear: leaveYearOf(r.startDate),
      })),
    });
  } catch (err) {
    return routeError('[api/employees/:id/leave-balance GET]', err);
  }
}

export async function PUT(request, { params }) {
  const { session, response } = await authorize(request, 'leave.balance.adjust');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  const leaveTypeId = body?.leaveTypeId;
  const year = Number(body?.year);
  const totalQuota = Number(body?.totalQuota);

  if (!leaveTypeId) return badRequest('ไม่ได้ระบุประเภทการลา');
  if (!Number.isInteger(year) || year < 2000 || year > 2200) return badRequest('ปีไม่ถูกต้อง');
  if (!Number.isFinite(totalQuota) || totalQuota < 0 || totalQuota > 999) {
    return badRequest('โควต้าต้องเป็นตัวเลข 0–999 วัน');
  }
  // ครึ่งวันเป็นหน่วยที่เล็กที่สุดที่ระบบรองรับ (LeaveRequest.totalDays เป็นทศนิยม 1 ตำแหน่ง)
  if (Math.round(totalQuota * 2) !== totalQuota * 2) {
    return badRequest('โควต้ากรอกได้ทีละครึ่งวัน เช่น 6 หรือ 6.5');
  }

  const periodStart = body?.periodStart ? asDate(body.periodStart) : null;
  const periodEnd = body?.periodEnd ? asDate(body.periodEnd) : null;
  if (body?.periodStart && !periodStart) return badRequest('วันเริ่มรอบไม่ถูกต้อง');
  if (body?.periodEnd && !periodEnd) return badRequest('วันสิ้นสุดรอบไม่ถูกต้อง');
  if (Boolean(periodStart) !== Boolean(periodEnd)) {
    return badRequest('ต้องระบุทั้งวันเริ่มและวันสิ้นสุดของรอบ หรือเว้นว่างทั้งคู่');
  }
  if (periodStart && periodEnd && periodStart > periodEnd) {
    return badRequest('วันเริ่มรอบต้องมาก่อนวันสิ้นสุด');
  }

  try {
    const employee = await load(id);
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');
    if (!ownsEmployee(session, employee.id, 'leave.balance.adjust')) return forbidden();

    const leaveType = await prisma.leaveType.findFirst({
      where: { id: leaveTypeId, companyId: employee.companyId },
    });
    if (!leaveType) return badRequest('ไม่พบประเภทการลานี้ในบริษัทของพนักงาน');

    const before = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: employee.id, leaveTypeId, year } },
    });

    /**
     * `used` ไม่ถูกแตะเลยตรงนี้
     *
     * ยอดที่ใช้ไปแล้วมาจากใบลาที่อนุมัติจริง การแก้โควต้าคือการเปลี่ยน "สิทธิ์"
     * ไม่ใช่การลบประวัติ — เขียนทับ used ตรงนี้จะทำให้ยอดคงเหลือกับใบลาที่มีอยู่
     * ไม่ตรงกันโดยไม่มีร่องรอย คำนวณ remaining ใหม่จาก used เดิมเท่านั้น
     */
    const used = Number(before?.used ?? 0);
    const data = {
      totalQuota,
      remaining: totalQuota - used,
      periodStart,
      periodEnd,
      note: body?.note?.trim() || null,
      adjustedById: session.sub,
    };

    const balance = await prisma.leaveBalance.upsert({
      where: { employeeId_leaveTypeId_year: { employeeId: employee.id, leaveTypeId, year } },
      create: {
        companyId: employee.companyId,
        employeeId: employee.id,
        leaveTypeId,
        year,
        used: 0,
        ...data,
      },
      update: data,
    });

    await writeAudit({
      session,
      action: 'leave.balance.adjust',
      entityType: 'leave_balance',
      entityId: balance.id,
      before: before
        ? {
            totalQuota: Number(before.totalQuota),
            periodStart: before.periodStart,
            periodEnd: before.periodEnd,
          }
        : null,
      after: {
        employeeCode: employee.employeeCode,
        leaveType: leaveType.nameTh,
        year,
        totalQuota,
        periodStart,
        periodEnd,
        note: data.note,
      },
      companyId: employee.companyId,
      request,
    });

    return ok({
      balance: {
        id: balance.id,
        leaveTypeId,
        totalQuota: Number(balance.totalQuota),
        used: Number(balance.used),
        remaining: Number(balance.remaining),
        periodStart: balance.periodStart,
        periodEnd: balance.periodEnd,
        note: balance.note,
        updatedAt: balance.updatedAt,
      },
      message: `ตั้งโควต้า${leaveType.nameTh} ปี ${year} เป็น ${totalQuota} วันแล้ว`,
    });
  } catch (err) {
    return routeError('[api/employees/:id/leave-balance PUT]', err);
  }
}
