/**
 * GET  /api/payroll?period=2026-08 — รอบเงินเดือนพร้อมสลิปทุกคน
 * POST /api/payroll                — สร้าง/คำนวณรอบใหม่ (ดึง OT ที่ยืนยันแล้วเข้ามา)
 *
 * การ sync OT -> เงินเดือน:
 *   ดึงเฉพาะใบที่ status = 'approved' และ payrollPeriod ตรงกับรอบที่กำลังคำนวณ
 *   ใบที่ยัง pending จะไม่ถูกนับ — นี่คือเหตุผลที่ต้องให้แอดมินยืนยันก่อน
 *   ใบที่ทำงานหลังวันตัดรอบถูกจัดเข้ารอบถัดไปตั้งแต่ตอนยื่นแล้ว (isPreroll)
 *
 * เรียกซ้ำได้: ถ้ารอบยัง open ระบบจะคำนวณใหม่ทับของเดิม เพื่อให้ OT ที่เพิ่ง
 * อนุมัติเพิ่มเข้ามาสะท้อนในสลิปทันที รอบที่ locked แล้วจะไม่ถูกแตะ
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { scopeOf } from '@/lib/rbac';
import { parsePeriod, periodBounds, summarisePayslip, currentPeriod, round2, ssoMaxForPeriod } from '@/lib/payroll';
import { summarise as summariseAttendance } from '@/lib/attendance';
import { pendingCommissions, commissionLineLabel, COMMISSION_SOURCE } from '@/lib/commission';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, forbidden, readJson, serverError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'payroll.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const period = searchParams.get('period') || currentPeriod();

  try {
    const row = await prisma.payrollPeriod.findFirst({
      where: { ...await viewScope(session, 'payroll.view'), period },
      include: {
        payslips: {
          include: {
            employee: {
              select: {
                firstName: true,
                lastName: true,
                nickname: true,
                employeeCode: true,
                department: { select: { name: true } },
              },
            },
            lines: { orderBy: { sortOrder: 'asc' } },
          },
          orderBy: { employee: { employeeCode: 'asc' } },
        },
      },
    });

    // OT ที่ยืนยันแล้วรอเข้ารอบนี้ — แสดงให้เห็นว่าจะดึงอะไรเข้ามาบ้าง
    const pendingOt = await prisma.overtimeRequest.aggregate({
      where: { ...await viewScope(session, 'payroll.view'), payrollPeriod: period, status: 'approved' },
      _sum: { amount: true, hours: true },
      _count: { _all: true },
    });

    const unconfirmedOt = await prisma.overtimeRequest.count({
      where: { ...await viewScope(session, 'payroll.view'), payrollPeriod: period, status: 'pending' },
    });

    return ok({ period, payroll: row, pendingOt, unconfirmedOt });
  } catch (err) {
    console.error('[api/payroll GET]', err);
    return serverError();
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'payroll.run');
  if (response) return response;

  const body = await readJson(request);
  const period = body?.period || currentPeriod();
  const parsed = parsePeriod(period);
  if (!parsed) return badRequest('รูปแบบรอบไม่ถูกต้อง (ต้องเป็น YYYY-MM)');

  /**
   * สร้างรอบให้บริษัทไหนได้บ้าง — อ่านจากขอบเขตของสิทธิ์ ไม่ใช่ตำแหน่ง
   *
   * เดิมจำกัดไว้ที่ role === 'owner' ทำให้ฝ่ายบุคคลที่ดูแลเงินเดือนทั้งเครือ
   * (ซึ่งถูกตั้งสิทธิ์ "คำนวณรอบเงินเดือนทุกบริษัท" ไว้แล้ว) สร้างรอบให้บริษัทอื่น
   * ไม่ได้เลย ต้องไปขอให้เจ้าของระบบกดให้ทีละบริษัททุกเดือน
   */
  const canPickCompany = scopeOf(session, 'payroll.run') === 'all';
  const companyId = body?.companyId && canPickCompany ? body.companyId : session.companyId;

  try {
    const company = await prisma.company.findUnique({ where: { id: companyId } });
    if (!company) return badRequest('ไม่พบบริษัท');

    const cutoffDay = company.payrollCutoffDay ?? 25;
    const { periodStart, periodEnd } = periodBounds(parsed.year, parsed.month, cutoffDay);

    const existing = await prisma.payrollPeriod.findUnique({
      where: { companyId_period: { companyId, period } },
    });
    if (existing && existing.status !== 'open') {
      return badRequest(`รอบ ${parsed.label} ถูกปิดไปแล้ว ไม่สามารถคำนวณใหม่ได้`);
    }

    // อ่านทุกอย่างที่ต้องใช้ก่อนเปิดทรานแซกชัน — ฐานข้อมูลอยู่คนละเครื่อง
    // แต่ละ round trip กินเวลาจริง การอ่านทีละคนในลูปเคยทำให้ทรานแซกชันหมดเวลา
    // กลางคัน แล้ว statement ที่เหลือหลุดไปทำงานนอกทรานแซกชันจนชน foreign key
    const [employees, overtimes, existingPeriod, attendances] = await Promise.all([
      prisma.employee.findMany({
        where: { companyId, isActive: true },
        // socialSecurityExempt ต้องมาด้วย — summarisePayslip ใช้ตัดสินว่าหักประกันสังคมไหม
        select: { id: true, baseSalary: true, employeeCode: true, socialSecurityExempt: true },
      }),
      // ★ จุดที่ OT ไหลเข้าเงินเดือน — เฉพาะใบที่ยืนยันแล้วเท่านั้น
      prisma.overtimeRequest.groupBy({
        by: ['employeeId'],
        where: { companyId, payrollPeriod: period, status: 'approved' },
        _sum: { amount: true, hours: true, allowanceAmount: true },
      }),
      prisma.payrollPeriod.findUnique({ where: { companyId_period: { companyId, period } } }),
      // ★ จุดที่การลงเวลาไหลเข้าเงินเดือน — ช่วงเดียวกับที่ใช้นับ OT (26 ถึง 25)
      // ตัวเลขพวกนี้ไม่ได้หักเงินเอง แค่ทำให้ฝ่ายบุคคลเห็นว่าคนนี้มากี่วัน สายกี่ครั้ง
      // ก่อนตัดสินใจว่าจะใส่รายการหักหรือเบี้ยขยันเท่าไร
      prisma.attendance.findMany({
        where: { companyId, workDate: { gte: periodStart, lte: periodEnd } },
        select: {
          employeeId: true,
          status: true,
          lateMinutes: true,
          earlyLeaveMinutes: true,
          workedMinutes: true,
          checkInAt: true,
          checkOutAt: true,
          checkInOutside: true,
          checkOutOutside: true,
        },
      }),
    ]);

    // สลิปเดิมของรอบนี้ (ถ้าเคยคำนวณแล้ว) — ดึงมาทีเดียวพร้อมรายการที่กรอกเอง
    // เพื่อไม่ให้การคำนวณใหม่ล้างเงินเพิ่ม/เงินหักที่ฝ่ายบุคคลใส่ไว้
    const previousSlips = existingPeriod
      ? await prisma.payslip.findMany({
          where: { periodId: existingPeriod.id },
          include: { lines: true },
        })
      : [];

    /**
     * ★ จุดที่ค่าคอมมิชชั่นไหลเข้าเงินเดือน — เอกสารขายที่ลูกค้าชำระครบภายในวันตัดรอบ
     * และยังไม่เคยตัดจ่าย (ดู lib/commission.js) · ค่าคอมที่เคยตัดเข้ารอบนี้ถูกคิดใหม่ทั้งก้อน
     * ใบที่ชำระย้อนหลังเข้ารอบที่ปิดไปแล้วจึงไม่หาย — ไปโผล่ในรอบถัดไปที่ยังเปิดอยู่
     */
    const commissions = await pendingCommissions({
      agentWhere: { type: 'internal', employeeId: { in: employees.map((e) => e.id) } },
      until: periodEnd,
      reopenPayslipIds: previousSlips.map((s) => s.id),
    });
    const commissionByEmployee = new Map();
    for (const c of commissions) {
      const list = commissionByEmployee.get(c.agent.employeeId) ?? [];
      list.push(c);
      commissionByEmployee.set(c.agent.employeeId, list);
    }

    /**
     * ค่า OT และเบี้ยเลี้ยงมาจากใบเดียวกัน จึงรวมเข้าช่อง "ค่า OT" ของสลิปด้วยกัน
     *
     * แยกเป็นสองช่องในสลิปได้ในอนาคต แต่ตอนนี้สลิปมีช่อง overtimeAmount ช่องเดียว
     * — ปล่อยให้เบี้ยเลี้ยงที่อนุมัติแล้วตกหล่นไปจะแย่กว่ามาก เพราะพนักงานเบิกแล้ว
     * ผู้อนุมัติกดอนุมัติแล้ว แต่เงินไม่เคยออก
     */
    const otByEmployee = new Map(
      overtimes.map((o) => [
        o.employeeId,
        {
          amount: Number(o._sum.amount ?? 0) + Number(o._sum.allowanceAmount ?? 0),
          hours: Number(o._sum.hours ?? 0),
          allowanceAmount: Number(o._sum.allowanceAmount ?? 0),
        },
      ])
    );
    const previousByEmployee = new Map(previousSlips.map((s) => [s.employeeId, s]));

    const attendanceByEmployee = new Map();
    for (const row of attendances) {
      const list = attendanceByEmployee.get(row.employeeId) ?? [];
      list.push(row);
      attendanceByEmployee.set(row.employeeId, list);
    }

    // คำนวณทุกอย่างในหน่วยความจำก่อน แล้วค่อยเขียนรวดเดียว
    let totalGross = 0;
    let totalDeduction = 0;
    let totalNet = 0;

    // เกณฑ์ที่รอบใหม่จะถูกตรึงไว้ — ใช้ชุดเดียวกันทั้งตอนคิดสลิปและตอนสร้างรอบ
    // ไม่งั้นการคำนวณครั้งแรกจะใช้เพดานของบริษัท (15,000 เดิม) แต่รอบถูกบันทึกเป็นเพดานใหม่
    const ssoPeriod = existingPeriod ?? {
      period,
      socialSecurityEnabled: company.socialSecurityEnabled ?? true,
      socialSecurityRate: company.socialSecurityRate ?? 5,
      socialSecurityMin: company.socialSecurityMin ?? 1650,
      socialSecurityMax: ssoMaxForPeriod(period, company.socialSecurityMax),
    };

    const rows = employees.map((emp) => {
      const ot = otByEmployee.get(emp.id) ?? { amount: 0, hours: 0, allowanceAmount: 0 };
      const baseSalary = Number(emp.baseSalary ?? 0);
      const previous = previousByEmployee.get(emp.id);

      // รายการที่ฝ่ายบุคคลกรอกเองอยู่ต่อ ส่วนค่าคอมของรอบก่อนทิ้งแล้วคิดใหม่จากเอกสาร
      const manualLines = (previous?.lines ?? []).filter((l) => !l.source);
      const commissionRows = commissionByEmployee.get(emp.id) ?? [];
      const commissionTotal = round2(commissionRows.reduce((s, c) => s + c.amount, 0));
      const commissionLine =
        commissionTotal > 0
          ? { kind: 'earning', label: commissionLineLabel(commissionRows), amount: commissionTotal, source: COMMISSION_SOURCE }
          : null;

      const summary = summarisePayslip({
        baseSalary,
        // ค่า OT ที่ฝ่ายบุคคลแก้เองในสลิปชนะยอดที่ sync มาจากใบ OT
        // (เช่น ตกลงจ่ายเหมา หรือแก้ยอดที่คำนวณผิด) — การคำนวณรอบใหม่จึงไม่ล้างทิ้ง
        overtimeAmount: previous?.overtimeManual ? Number(previous.overtimeAmount) : ot.amount,
        lines: commissionLine ? [...manualLines, commissionLine] : manualLines,
        withholdingTax: previous?.withholdingTax ?? 0,
        company,
        period: ssoPeriod,
        employee: emp,
      });

      totalGross += summary.grossPay;
      totalDeduction += summary.deductionTotal;
      totalNet += summary.netPay;

      const att = summariseAttendance(attendanceByEmployee.get(emp.id) ?? []);

      return {
        employeeId: emp.id,
        baseSalary,
        ot: previous?.overtimeManual
          ? { amount: Number(previous.overtimeAmount), hours: Number(previous.overtimeHours) }
          : ot,
        overtimeManual: previous?.overtimeManual ?? false,
        commissionLine,
        commissionRows,
        manualLineCount: manualLines.length,
        attendance: {
          attendanceDays: att.days,
          lateCount: att.late,
          lateMinutes: att.lateMinutes,
          earlyLeaveCount: att.earlyLeave,
          workedMinutes: att.workedMinutes,
        },
        summary,
      };
    });

    const result = await prisma.$transaction(
      async (tx) => {
        const payrollPeriod = await tx.payrollPeriod.upsert({
          where: { companyId_period: { companyId, period } },
          // รอบที่มีอยู่แล้วไม่ถูกเขียนทับเกณฑ์ประกันสังคม — ค่าที่แก้ไว้ต้องอยู่คงเดิม
          // deletedAt: null — รอบที่เคยถูกลบยังคา unique key (บริษัท+เดือน) อยู่ upsert
          // จึงเขียนสลิปลงแถวที่ถูกลบ แล้วหน้าเงินเดือนซึ่งซ่อนของที่ลบไว้ก็มองไม่เห็นอะไร
          // การกดคำนวณรอบนั้นอีกครั้งคือความตั้งใจจะใช้รอบนี้ จึงกู้แถวกลับมาด้วย
          update: { periodStart, periodEnd, cutoffDay, deletedAt: null },
          create: {
            companyId,
            period,
            periodStart,
            periodEnd,
            cutoffDay,
            status: 'open',
            // คัดลอกเกณฑ์ของบริษัทมาตรึงไว้กับรอบตั้งแต่ตอนสร้าง (เพดานไม่ต่ำกว่ากฎหมายของเดือนนั้น)
            socialSecurityEnabled: ssoPeriod.socialSecurityEnabled,
            socialSecurityRate: ssoPeriod.socialSecurityRate,
            socialSecurityMin: ssoPeriod.socialSecurityMin,
            socialSecurityMax: ssoPeriod.socialSecurityMax,
          },
        });

        // ค่าคอมของรอบนี้ถูกคิดใหม่ทั้งก้อน — ล้างของเดิมก่อน (รอบที่ยังไม่มีสลิปไม่มีอะไรให้ล้าง)
        await tx.salesCommission.deleteMany({ where: { payslip: { periodId: payrollPeriod.id } } });
        await tx.payslipLine.deleteMany({ where: { source: COMMISSION_SOURCE, payslip: { periodId: payrollPeriod.id } } });

        for (const row of rows) {
          const slip = await tx.payslip.upsert({
            where: { periodId_employeeId: { periodId: payrollPeriod.id, employeeId: row.employeeId } },
            update: {
              baseSalary: row.baseSalary,
              overtimeHours: row.ot.hours,
              overtimeAmount: row.ot.amount,
              ...row.attendance,
              ...row.summary,
            },
            create: {
              companyId,
              periodId: payrollPeriod.id,
              employeeId: row.employeeId,
              baseSalary: row.baseSalary,
              overtimeHours: row.ot.hours,
              overtimeAmount: row.ot.amount,
              ...row.attendance,
              ...row.summary,
            },
            select: { id: true },
          });

          if (row.commissionLine) {
            const { source, kind, label, amount } = row.commissionLine;
            await tx.payslipLine.create({
              data: { payslipId: slip.id, kind, label, amount, source, sortOrder: row.manualLineCount },
            });
            await tx.salesCommission.createMany({
              data: row.commissionRows.map((c) => ({
                companyId: c.document.companyId,
                agentId: c.agent.id,
                documentId: c.document.id,
                chainRootId: c.chainRootId,
                baseAmount: c.baseAmount,
                ratePercent: c.ratePercent,
                amount: c.amount,
                earnedAt: c.earnedAt,
                payslipId: slip.id,
                createdById: session.sub,
              })),
            });
          }
        }

        return tx.payrollPeriod.update({
          where: { id: payrollPeriod.id },
          data: {
            totalGross: round2(totalGross),
            totalDeduction: round2(totalDeduction),
            totalNet: round2(totalNet),
            employeeCount: employees.length,
          },
        });
      },
      // บริษัทที่มีพนักงานหลายสิบคนต้องเขียนหลายแถวในทรานแซกชันเดียว
      // ค่าเริ่มต้น 5 วินาทีของ Prisma สั้นเกินไปสำหรับฐานข้อมูลที่อยู่คนละเครื่อง
      { timeout: 60_000, maxWait: 15_000 }
    );

    await writeAudit({
      session,
      action: 'payroll.run',
      entityType: 'payroll_period',
      entityId: result.id,
      after: { period, employeeCount: result.employeeCount, totalNet: Number(result.totalNet) },
      companyId,
      request,
    });

    return created({ payroll: result });
  } catch (err) {
    console.error('[api/payroll POST]', err);
    return serverError();
  }
}
