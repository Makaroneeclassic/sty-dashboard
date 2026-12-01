/**
 * GET  /api/overtime  — รายการใบเบิก OT ตามสิทธิ์
 * POST /api/overtime  — ยื่นใบเบิก OT
 *
 * ใบที่ยื่นเข้ามาจะอยู่สถานะ pending เสมอ — ต้องให้แอดมินยืนยันก่อน
 * จึงจะถูกดึงเข้ารอบคิดเงินเดือน (ดู /api/payroll)
 *
 * รอบเงินเดือนคำนวณจากวันตัดรอบของบริษัท (ค่าเริ่มต้นวันที่ 25):
 * ทำงานวันที่ 26 ขึ้นไปจะถูกยกไปคิดในรอบเดือนถัดไปโดยอัตโนมัติ (preroll)
 * ตรรกะอยู่ที่ lib/payroll.js ซึ่งฟอร์มฝั่งเบราว์เซอร์ก็เรียกตัวเดียวกัน
 */

import { prisma } from '@/lib/db';
import { authorize, can } from '@/lib/session';
import { viewOwnerScope } from '@/lib/company-filter';
import {
  computeOvertime,
  flatOtRateOf,
  computeAllowance,
  resolvePayrollPeriod,
  formatPeriodTh,
  OVERTIME_KINDS,
} from '@/lib/payroll';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, forbidden, notFound, readJson, serverError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'overtime.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');
  const period = searchParams.get('period');

  try {
    const where = {
      ...await viewOwnerScope(session, 'overtime.view'),
      ...(status && status !== 'all' ? { status } : {}),
      ...(period ? { payrollPeriod: period } : {}),
    };

    const [rows, counts] = await Promise.all([
      prisma.overtimeRequest.findMany({
        where,
        include: {
          employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
          approvedBy: { select: { fullName: true } },
          revisedBy: { select: { fullName: true } },
        },
        orderBy: [{ workDate: 'desc' }],
        take: 200,
      }),
      prisma.overtimeRequest.groupBy({
        by: ['status'],
        where: await viewOwnerScope(session, 'overtime.view'),
        _count: { _all: true },
        _sum: { amount: true },
      }),
    ]);

    return ok({ requests: rows, counts });
  } catch (err) {
    console.error('[api/overtime GET]', err);
    return serverError();
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'overtime.request');
  if (response) return response;

  const body = await readJson(request);
  /**
   * ใบหนึ่งเป็นอย่างใดอย่างหนึ่ง (แถบบนฟอร์ม):
   *   ot        — OT ทั่วไป หรือ OT ปฏิบัติงานขับรถ (kind = driving) มีเวลาเริ่ม–เลิก
   *   allowance — เบี้ยเลี้ยงอย่างเดียว ไม่มีเวลา
   * แยกกันเพื่อให้ผู้อนุมัติเห็นชัดว่ากำลังอนุมัติค่าอะไร และ OT ขับรถไม่ปนกับ OT ทั่วไป
   */
  const mode = body?.mode === 'allowance' ? 'allowance' : 'ot';
  const required = mode === 'allowance' ? ['workDate', 'reason'] : ['workDate', 'startTime', 'endTime', 'reason'];
  for (const field of required) {
    if (!body?.[field]) {
      return badRequest(
        mode === 'allowance'
          ? 'กรุณากรอกวันที่และรายละเอียดงานให้ครบ'
          : 'กรุณากรอกวันที่ เวลาเริ่ม–เลิก และรายละเอียดงานให้ครบ'
      );
    }
  }
  if (String(body.reason).trim().length < 10) {
    return badRequest('กรุณาอธิบายรายละเอียดงานที่ทำอย่างน้อย 10 ตัวอักษร เพื่อให้ผู้อนุมัติตัดสินใจได้');
  }
  const kind = mode === 'allowance' ? 'workday_ot' : (body.kind ?? 'workday_ot');
  if (!OVERTIME_KINDS.some((k) => k.key === kind && k.key !== 'custom')) {
    return badRequest('ประเภท OT ไม่ถูกต้อง');
  }

  const targetEmployeeId = body.employeeId ?? session.employeeId;
  if (!targetEmployeeId) {
    return badRequest('บัญชีของคุณยังไม่ได้ผูกกับข้อมูลพนักงาน กรุณาติดต่อฝ่ายบุคคล');
  }
  const isForSomeoneElse = targetEmployeeId !== session.employeeId;
  if (isForSomeoneElse && !can(session, 'overtime.entryForOthers')) {
    return forbidden('ไม่มีสิทธิ์ยื่น OT แทนพนักงานคนอื่น');
  }

  try {
    const employee = await prisma.employee.findUnique({
      where: { id: targetEmployeeId },
      include: { company: true },
    });
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');
    if (session.role !== 'management' && session.role !== 'owner' && employee.companyId !== session.companyId) {
      return forbidden('พนักงานคนนี้อยู่คนละบริษัท');
    }
    /**
     * เงินเดือนจำเป็นเฉพาะตอนคิดค่า OT — ใบที่เบิกเบี้ยเลี้ยงอย่างเดียวไม่ต้องใช้
     *
     * พนักงานรายวันหลายคนไม่มีเงินเดือนประจำบันทึกไว้ ถ้าบล็อกทุกใบเหมือนเดิม
     * คนกลุ่มนี้จะเบิกเบี้ยเลี้ยงไม่ได้เลยทั้งที่ไม่เกี่ยวกับค่า OT
     */
    const wantsOt = mode === 'ot';
    /**
     * OT ขับรถคิดจากเรทพิเศษ ไม่ต้องมีเงินเดือน — OT ทั่วไปคิดจากเงินเดือนเสมอ
     * คนขับรถที่ไม่มีเงินเดือนในระบบจึงยื่นได้เฉพาะ OT ขับรถ
     */
    if (wantsOt && kind === 'driving' && !(flatOtRateOf(employee) > 0)) {
      return badRequest(
        'พนักงานคนนี้ยังไม่ได้ตั้งเรท OT ขับรถ — เปิด "จ่าย OT เรทพิเศษ" ในข้อมูลการจ้างแล้วใส่ราคาต่อชั่วโมง'
      );
    }
    if (wantsOt && kind !== 'driving' && (!employee.baseSalary || Number(employee.baseSalary) <= 0)) {
      return badRequest('ยังไม่ได้บันทึกเงินเดือนของพนักงานคนนี้ จึงคำนวณค่า OT ทั่วไปไม่ได้');
    }

    const fallbackPeriod = resolvePayrollPeriod(
      body.workDate,
      employee.company?.payrollCutoffDay ?? undefined
    );

    const computed = wantsOt
      ? computeOvertime({
          workDate: body.workDate,
          startTime: body.startTime,
          endTime: body.endTime,
          breakMinutes: body.breakMinutes ?? 0,
          kind,
          baseSalary: employee.baseSalary,
          employee,
          company: employee.company,
        })
      : // ใบที่เบิกเบี้ยเลี้ยงอย่างเดียว — ไม่มีชั่วโมง แต่ยังต้องเข้ารอบเงินเดือนเหมือนกัน
        {
          hours: 0,
          multiplier: 0,
          hourlyRate: 0,
          amount: 0,
          period: fallbackPeriod.period,
          periodLabel: fallbackPeriod.label,
          isPreroll: fallbackPeriod.isPreroll,
        };

    /**
      * เบี้ยเลี้ยง — เบิกมาพร้อมใบเดียวกับ OT ได้
      *
      * อัตราต่อวันมาจากข้อมูลการจ้างของพนักงานคนนั้น ไม่ให้ผู้ยื่นพิมพ์เอง —
      * ไม่งั้นใครก็ใส่ตัวเลขอะไรก็ได้ แล้วผู้อนุมัติต้องมานั่งจำว่าใครได้เท่าไหร่
      * ค่าที่ใช้ถูก snapshot ลงใบ ปรับอัตราทีหลังจึงไม่กระทบใบที่ยื่นไปแล้ว
      */
     const allowance = computeAllowance({
       days: mode === 'allowance' ? (body.allowanceDays ?? 0) : 0,
       rate: employee.allowanceRate ?? 0,
     });

     if (allowance.days > 0 && !(Number(employee.allowanceRate) > 0)) {
       return badRequest(
         'พนักงานคนนี้ยังไม่ได้ตั้งอัตราเบี้ยเลี้ยง — ตั้งได้ที่แท็บ "ข้อมูลการจ้าง" ของพนักงาน'
       );
     }
     if (allowance.days > 31) return badRequest('จำนวนวันเบี้ยเลี้ยงสูงผิดปกติ');

     /**
      * ใบที่ไม่มีทั้ง OT และเบี้ยเลี้ยงคือใบเปล่า — ไม่รับ
      * แต่ใบที่มีเบี้ยเลี้ยงอย่างเดียว (ไปทำงานต่างจังหวัดในเวลางานปกติ) รับได้
      */
     if (mode === 'allowance' && allowance.amount <= 0) {
       return badRequest('ระบุจำนวนวันที่เบิกเบี้ยเลี้ยง');
     }
     if (mode === 'ot' && computed.hours <= 0) {
       return badRequest('ชั่วโมง OT เป็นศูนย์ — ตรวจเวลาเริ่ม–เลิกอีกครั้ง');
     }
    if (computed.hours > 12) {
      return badRequest('ชั่วโมง OT เกิน 12 ชั่วโมงต่อวัน กรุณาแยกเป็นหลายใบหรือตรวจสอบเวลาอีกครั้ง');
    }

    // กันยื่นซ้ำวันเดียวกันช่วงเวลาเดียวกัน — ใบเบี้ยเลี้ยงไม่มีเวลา จึงนับวันละใบ
    const startTime = wantsOt ? body.startTime : '';
    const endTime = wantsOt ? body.endTime : '';
    const duplicate = await prisma.overtimeRequest.findFirst({
      where: {
        employeeId: employee.id,
        workDate: new Date(`${body.workDate}T00:00:00.000Z`),
        startTime,
        ...(wantsOt ? {} : { hours: 0 }),
        status: { in: ['pending', 'approved', 'paid'] },
      },
    });
    if (duplicate) {
      return badRequest(wantsOt ? 'มีใบเบิก OT ของวันและเวลานี้อยู่แล้ว' : 'มีใบเบิกเบี้ยเลี้ยงของวันนี้อยู่แล้ว');
    }

    /**
     * รอบที่ปิดไปแล้วรับใบเพิ่มไม่ได้ — ยอดในสลิปที่จ่ายไปแล้วจะเพี้ยน
     *
     * แต่พนักงานลืมเบิกเป็นเรื่องปกติ (เบี้ยเลี้ยงปลายเดือนที่ส่งบิลช้า) จึงให้ "เบิกย้อนหลัง"
     * เข้ารอบที่ยังเปิดอยู่ถัดไปได้ ใบยังรอฝ่ายบุคคลยืนยันเหมือนทุกใบ — จะจ่ายหรือไม่
     * ขึ้นอยู่กับการพิจารณา ระบบแค่ไม่ปิดทางยื่น · ใบติดป้ายรอบเดิมไว้ให้เห็นว่าย้อนหลัง
     */
    let payrollPeriod = computed.period;
    let lateFromPeriod = null;
    const closed = await closedPeriods(employee.companyId, computed.period);
    if (closed.has(computed.period)) {
      let target = computed.period;
      for (let i = 0; i < 24 && closed.has(target); i += 1) target = nextPeriod(target);
      if (body.late !== true) {
        return badRequest(
          `รอบเงินเดือน ${computed.periodLabel} ถูกปิดไปแล้ว — กด "เบิกย้อนหลัง" เพื่อยื่นเข้ารอบ ${formatPeriodTh(target)} ` +
            '(ฝ่ายบุคคลจะพิจารณา)',
          { closedPeriod: { period: computed.period, label: computed.periodLabel, target, targetLabel: formatPeriodTh(target) } }
        );
      }
      payrollPeriod = target;
      lateFromPeriod = computed.period;
    }

    const row = await prisma.overtimeRequest.create({
      data: {
        companyId: employee.companyId,
        employeeId: employee.id,
        workDate: new Date(`${body.workDate}T00:00:00.000Z`),
        startTime,
        endTime,
        breakMinutes: wantsOt ? Number(body.breakMinutes ?? 0) : 0,
        hours: computed.hours,
        kind,
        multiplier: computed.multiplier,
        hourlyRate: computed.hourlyRate,
        amount: computed.amount,
        allowanceDays: allowance.days,
        allowanceRate: allowance.rate,
        allowanceAmount: allowance.amount,
        payrollPeriod,
        isPreroll: lateFromPeriod ? false : computed.isPreroll,
        lateFromPeriod,
        reason: String(body.reason).trim(),
        location: body.location?.trim() || null,
        projectRef: body.projectRef?.trim() || null,
        status: 'pending', // ต้องผ่านการยืนยันจากแอดมินเสมอ
        createdById: session.sub,
      },
      include: { employee: { select: { firstName: true, lastName: true, nickname: true } } },
    });

    await writeAudit({
      session,
      action: isForSomeoneElse ? 'overtime.entry_for_other' : 'overtime.request',
      entityType: 'overtime_request',
      entityId: row.id,
      after: {
        hours: computed.hours,
        amount: computed.amount,
        allowanceDays: allowance.days,
        allowanceAmount: allowance.amount,
        period: payrollPeriod,
        ...(lateFromPeriod ? { lateFromPeriod } : {}),
      },
      companyId: employee.companyId,
      request,
    });

    return created({ request: row, computed: { ...computed, period: payrollPeriod, lateFromPeriod } });
  } catch (err) {
    console.error('[api/overtime POST]', err);
    return serverError();
  }
}

/** "2026-09" -> "2026-10" */
function nextPeriod(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** รอบที่ปิดแล้ว (ล็อก/จ่ายแล้ว) ของบริษัทนี้ ตั้งแต่รอบที่กำหนดเป็นต้นไป */
async function closedPeriods(companyId, fromPeriod) {
  const rows = await prisma.payrollPeriod.findMany({
    where: { companyId, period: { gte: fromPeriod }, status: { not: 'open' } },
    select: { period: true },
  });
  return new Set(rows.map((r) => r.period));
}
