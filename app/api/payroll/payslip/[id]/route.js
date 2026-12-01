/**
 * PATCH  /api/payroll/payslip/:id — แก้สลิปรายคน (ค่า OT, ภาษี, เงินเพิ่ม/เงินหัก)
 * DELETE /api/payroll/payslip/:id — เอาสลิปคนนี้ออกจากรอบ
 *
 * แก้ได้เฉพาะรอบที่ยัง `open` — รอบที่ปิดแล้วคือตัวเลขที่ส่งให้บัญชีและจ่ายเงินไปแล้ว
 * ถ้าต้องแก้จริงต้องเปิดรอบกลับก่อน ซึ่งเป็นการกระทำที่ถูกบันทึกไว้ต่างหาก
 *
 * ทุกครั้งที่สลิปเปลี่ยน ยอดรวมของรอบถูกคิดใหม่จากสลิปทั้งหมดในทรานแซกชันเดียวกัน
 * — ยอดหัวรอบกับผลรวมของแถวจึงไม่มีทางไม่ตรงกัน
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { summarisePayslip, round2 } from '@/lib/payroll';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

const MAX_LINES = 20;

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'payroll.run');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const slip = await load(id);
    if (!slip) return notFound('ไม่พบสลิปนี้');
    if (!ownsCompany(session, slip.companyId, 'payroll.run')) return forbidden();
    if (slip.period.status !== 'open') {
      return badRequest('รอบนี้ปิดไปแล้ว — ต้องเปิดรอบกลับก่อนจึงจะแก้สลิปได้');
    }

    const lines = normaliseLines(body.lines);
    if (typeof lines === 'string') return badRequest(lines);
    // รายการที่ระบบเติมให้ (ค่าคอมมิชชั่น) ไม่ได้มาจากฟอร์ม — คงไว้ตามเดิมและนับรวมในยอด
    // แก้ยอดพวกนี้ต้องแก้ที่ต้นทาง (เอกสารขาย/เรทเซล) แล้วกดคำนวณรอบใหม่
    const autoLines = slip.lines.filter((l) => l.source);

    const overtimeAmount =
      body.overtimeAmount === undefined ? Number(slip.overtimeAmount) : Number(body.overtimeAmount);
    const overtimeHours =
      body.overtimeHours === undefined ? Number(slip.overtimeHours) : Number(body.overtimeHours);
    const withholdingTax =
      body.withholdingTax === undefined ? Number(slip.withholdingTax) : Number(body.withholdingTax);
    const baseSalary =
      body.baseSalary === undefined ? Number(slip.baseSalary) : Number(body.baseSalary);

    for (const [label, value] of [
      ['ค่า OT', overtimeAmount],
      ['ชั่วโมง OT', overtimeHours],
      ['ภาษีหัก ณ ที่จ่าย', withholdingTax],
      ['เงินเดือนฐาน', baseSalary],
    ]) {
      if (!Number.isFinite(value) || value < 0) return badRequest(`${label}ต้องเป็นตัวเลขไม่ติดลบ`);
    }

    const company = await prisma.company.findUnique({ where: { id: slip.companyId } });
    const summary = summarisePayslip({
      baseSalary,
      overtimeAmount,
      lines: [...lines, ...autoLines],
      withholdingTax,
      company,
      period: slip.period,
      employee: slip.employee,
    });

    if (summary.netPay < 0) {
      return badRequest('ยอดสุทธิติดลบ — เงินหักรวมมากกว่าเงินได้รวม กรุณาตรวจตัวเลขอีกครั้ง');
    }

    const updated = await prisma.$transaction(async (tx) => {
      // แทนที่รายการทั้งชุด ไม่ใช่แก้ทีละแถว — ฟอร์มส่งสถานะสุดท้ายมาทั้งก้อน
      // การไล่ diff ทีละแถวเปิดช่องให้รายการที่ผู้ใช้ลบไปแล้วค้างอยู่
      await tx.payslipLine.deleteMany({ where: { payslipId: id, source: null } });
      if (lines.length > 0) {
        await tx.payslipLine.createMany({
          data: lines.map((l, index) => ({
            payslipId: id,
            kind: l.kind,
            label: l.label,
            amount: l.amount,
            sortOrder: index,
          })),
        });
      }

      const next = await tx.payslip.update({
        where: { id },
        data: {
          baseSalary,
          overtimeHours,
          overtimeAmount,
          // ตั้งธงเมื่อยอด OT ต่างจากที่ sync มา เพื่อให้การคำนวณรอบใหม่ไม่ทับ
          overtimeManual: overtimeAmount !== Number(slip.overtimeAmount) ? true : slip.overtimeManual,
          ...summary,
        },
        include: { lines: { orderBy: { sortOrder: 'asc' } } },
      });

      await recalcPeriod(tx, slip.periodId);
      return next;
    });

    await writeAudit({
      session,
      action: 'payroll.payslip.update',
      entityType: 'payslip',
      entityId: id,
      before: { netPay: Number(slip.netPay) },
      after: { netPay: Number(updated.netPay), lines: lines.length },
      companyId: slip.companyId,
      request,
    });

    return ok({ payslip: updated });
  } catch (err) {
    return routeError('[api/payroll/payslip/:id PATCH]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'payroll.run');
  if (response) return response;

  const { id } = await params;
  try {
    const slip = await load(id);
    if (!slip) return notFound('ไม่พบสลิปนี้');
    if (!ownsCompany(session, slip.companyId, 'payroll.run')) return forbidden();
    if (slip.period.status !== 'open') {
      return badRequest('รอบนี้ปิดไปแล้ว — ลบสลิปไม่ได้');
    }

    await prisma.$transaction(async (tx) => {
      await tx.payslip.delete({ where: { id } });
      await recalcPeriod(tx, slip.periodId);
    });

    await writeAudit({
      session,
      action: 'payroll.payslip.delete',
      entityType: 'payslip',
      entityId: id,
      before: {
        employeeId: slip.employeeId,
        netPay: Number(slip.netPay),
        employee: `${slip.employee?.firstName ?? ''} ${slip.employee?.lastName ?? ''}`.trim(),
      },
      companyId: slip.companyId,
      request,
    });

    return ok({
      message: 'ลบสลิปแล้ว',
      // บอกตรง ๆ ว่ากดคำนวณใหม่แล้วจะกลับมา ผู้ใช้จะได้ไม่งงว่าลบไม่ติด
      note: 'พนักงานคนนี้จะกลับเข้ารอบอีกครั้งถ้ากดคำนวณใหม่ — ถ้าไม่ต้องการให้อยู่ในรอบ ให้ปิดสถานะพนักงานแทน',
    });
  } catch (err) {
    return routeError('[api/payroll/payslip/:id DELETE]', err);
  }
}

// ---------- ตัวช่วย -----------------------------------------------------------

function load(id) {
  return prisma.payslip.findUnique({
    where: { id },
    include: {
      period: true,
      lines: { orderBy: { sortOrder: 'asc' } },
      employee: { select: { firstName: true, lastName: true, employeeCode: true, socialSecurityExempt: true } },
    },
  });
}

/** ตรวจและทำความสะอาดรายการเงินเพิ่ม/เงินหัก คืนสตริง = ข้อความผิดพลาด */
function normaliseLines(input) {
  if (!Array.isArray(input)) return [];
  if (input.length > MAX_LINES) return `ใส่รายการได้สูงสุด ${MAX_LINES} รายการต่อสลิป`;

  const out = [];
  for (const raw of input) {
    const label = String(raw?.label ?? '').trim();
    if (!label) continue; // แถวว่างที่ผู้ใช้เพิ่มแล้วไม่ได้กรอก — ตัดทิ้งเงียบ ๆ

    const kind = raw?.kind === 'deduction' ? 'deduction' : 'earning';
    const amount = Number(raw?.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      return `จำนวนเงินของ "${label}" ต้องเป็นตัวเลขไม่ติดลบ`;
    }
    out.push({ kind, label: label.slice(0, 150), amount: round2(amount) });
  }
  return out;
}

/** คิดยอดรวมของรอบใหม่จากสลิปทั้งหมด */
async function recalcPeriod(tx, periodId) {
  const agg = await tx.payslip.aggregate({
    where: { periodId },
    _sum: { grossPay: true, deductionTotal: true, netPay: true },
    _count: { _all: true },
  });

  await tx.payrollPeriod.update({
    where: { id: periodId },
    data: {
      totalGross: round2(Number(agg._sum.grossPay ?? 0)),
      totalDeduction: round2(Number(agg._sum.deductionTotal ?? 0)),
      totalNet: round2(Number(agg._sum.netPay ?? 0)),
      employeeCount: agg._count._all,
    },
  });
}
