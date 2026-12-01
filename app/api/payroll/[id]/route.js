/**
 * PATCH /api/payroll/:id — { action: 'lock' | 'reopen' | 'markPaid' | 'settings' }
 *
 * lock     ปิดรอบ: OT ที่ถูกนับในรอบนี้เปลี่ยนเป็น paid และล็อกไม่ให้แก้
 *          หลังจากนี้ยื่น OT ย้อนเข้ารอบนี้ไม่ได้อีก (ดู /api/overtime)
 * reopen   เปิดรอบกลับ: คืนสถานะ OT เป็น approved เพื่อแก้ไขได้ — เฉพาะรอบที่ยังไม่จ่าย
 * markPaid บันทึกว่าจ่ายเงินแล้ว
 * settings แก้เกณฑ์ประกันสังคมของรอบนี้ แล้วคิดสลิปทุกใบใหม่ทันที
 *
 * การเปลี่ยนสถานะ OT ทำในทรานแซกชันเดียวกับการเปลี่ยนสถานะรอบ ทั้งสองจึงไม่มีทาง
 * ขัดกัน (เช่น รอบปิดแล้วแต่ OT ยังเป็น approved)
 */

import { prisma } from '@/lib/db';
import { authorize, can, ownsCompany } from '@/lib/session';
import { summarisePayslip, validateSsoConfig, round2 } from '@/lib/payroll';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

const ACTIONS = ['lock', 'reopen', 'markPaid', 'settings'];

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'payroll.run');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  const action = body?.action;
  if (!ACTIONS.includes(action)) return badRequest('การกระทำไม่ถูกต้อง');

  if ((action === 'lock' || action === 'reopen') && !can(session, 'payroll.lock')) {
    return forbidden('ปิด/เปิดรอบเงินเดือนได้เฉพาะระดับบริหารขึ้นไป');
  }

  try {
    const period = await prisma.payrollPeriod.findUnique({ where: { id } });
    if (!period) return notFound('ไม่พบรอบเงินเดือนนี้');
    // ตัดสินจากขอบเขตของสิทธิ์ ไม่ใช่ตำแหน่ง — ฝ่ายบุคคลที่ถูกตั้งเป็น "ทุกบริษัท"
    // ต้องปิดรอบ/บันทึกการจ่ายของบริษัทในเครือได้ แม้ตำแหน่งจะเป็นพนักงานทั่วไป
    if (!ownsCompany(session, period.companyId, 'payroll.run')) return forbidden();

    if (action === 'settings') return updateSettings({ session, period, body, request });

    if (action === 'lock' && period.status !== 'open') return badRequest('รอบนี้ถูกปิดไปแล้ว');
    if (action === 'reopen' && period.status !== 'locked') return badRequest('เปิดกลับได้เฉพาะรอบที่ปิดแล้วและยังไม่จ่าย');
    if (action === 'markPaid' && period.status === 'paid') return badRequest('รอบนี้จ่ายไปแล้ว');
    if (action === 'markPaid' && period.status === 'open') {
      return badRequest('ต้องปิดรอบก่อนจึงจะบันทึกการจ่ายได้');
    }

    /** สลิปโอนเงินเดือน — แนบได้หลายไฟล์ (คนละธนาคาร · ทยอยโอนเป็นงวด) */
    const slips = (Array.isArray(body?.slips) ? body.slips : [])
      .filter((f) => f?.fileKey)
      .slice(0, 20)
      .map((f) => ({
        fileKey: String(f.fileKey).slice(0, 500),
        fileName: f.fileName ? String(f.fileName).slice(0, 255) : null,
        mimeType: f.mimeType ? String(f.mimeType).slice(0, 100) : null,
        sizeBytes: Number.isFinite(Number(f.sizeBytes)) ? Number(f.sizeBytes) : null,
      }));
    /**
     * transfer = โอนแล้วแนบสลิป · bank_app = โอนผ่านแอปธนาคาร ไม่แนบสลิป · cash = เงินสด
     * บังคับสลิปเฉพาะแบบ transfer — แอปธนาคารบางเจ้าออกสลิปรายคนไม่ได้เมื่อโอนเงินเดือนเป็นชุด
     */
    const payMethod = ['cash', 'bank_app'].includes(body?.payMethod) ? body.payMethod : 'transfer';
    if (action === 'markPaid' && payMethod === 'transfer' && slips.length === 0) {
      return badRequest('กรุณาแนบสลิปการโอนอย่างน้อย 1 ไฟล์ — หรือเลือก "โอนผ่านแอปธนาคาร (ไม่แนบสลิป)" / เงินสด');
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (action === 'lock') {
        // หมายเหตุ: ลูปด้านล่างวนตามจำนวนพนักงาน — ดู timeout ที่ท้ายฟังก์ชัน
        // ผูก OT ที่ถูกนับเข้ากับสลิปของพนักงานคนนั้น แล้วล็อกเป็น paid
        const payslips = await tx.payslip.findMany({
          where: { periodId: period.id },
          select: { id: true, employeeId: true },
        });
        for (const slip of payslips) {
          await tx.overtimeRequest.updateMany({
            where: {
              companyId: period.companyId,
              employeeId: slip.employeeId,
              payrollPeriod: period.period,
              status: 'approved',
            },
            data: { status: 'paid', payslipId: slip.id },
          });
        }
        return tx.payrollPeriod.update({
          where: { id },
          data: { status: 'locked', lockedById: session.sub, lockedAt: new Date() },
        });
      }

      if (action === 'reopen') {
        await tx.overtimeRequest.updateMany({
          where: { companyId: period.companyId, payrollPeriod: period.period, status: 'paid' },
          data: { status: 'approved', payslipId: null },
        });
        return tx.payrollPeriod.update({
          where: { id },
          data: { status: 'open', lockedById: null, lockedAt: null },
        });
      }

      /**
       * บันทึกการจ่าย — ต้องมีหลักฐานเสมอ
       *
       * เงินเดือนเป็นเงินก้อนใหญ่ที่สุดที่บริษัทจ่ายต่อเดือน การทำเครื่องหมายว่า
       * "จ่ายแล้ว" โดยไม่มีสลิป ทำให้ตรวจย้อนไม่ได้ว่าโอนจริงเมื่อไร ธนาคารไหน
       * และใครเป็นคนโอน (เงินสดยกเว้นได้ เพราะไม่มีสลิปให้แนบตั้งแต่แรก)
       */
      await tx.payrollPaymentSlip.deleteMany({ where: { periodId: id } });
      if (slips.length > 0) {
        await tx.payrollPaymentSlip.createMany({
          data: slips.map((f, index) => ({
            periodId: id,
            fileKey: f.fileKey,
            fileName: f.fileName,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            sortOrder: index,
            uploadedById: session.sub,
          })),
        });
      }

      return tx.payrollPeriod.update({
        where: { id },
        data: {
          status: 'paid',
          paidAt: new Date(),
          payDate: body?.payDate ? new Date(body.payDate) : new Date(),
          paidById: session.sub,
          payMethod,
          payRef: body?.payRef?.trim()?.slice(0, 120) || null,
          paidNote: body?.paidNote?.trim() || null,
        },
      });
      // ฐานข้อมูลอยู่คนละเครื่อง การอัปเดต OT ทีละสลิปจึงกินเวลาเกินค่าเริ่มต้น
      // 5 วินาทีของ Prisma ได้ง่ายเมื่อมีพนักงานหลายสิบคน
    }, { timeout: 60_000, maxWait: 15_000 });

    await writeAudit({
      session,
      action: `payroll.${action}`,
      entityType: 'payroll_period',
      entityId: id,
      before: { status: period.status },
      after: {
        status: updated.status,
        ...(action === 'markPaid'
          ? { payDate: updated.payDate, payMethod: updated.payMethod, slips: slips.length }
          : {}),
      },
      companyId: period.companyId,
      request,
    });

    return ok({ payroll: updated });
  } catch (err) {
    return routeError('[api/payroll/:id PATCH]', err);
  }
}

/**
 * แก้เกณฑ์ประกันสังคมของรอบนี้ แล้วคิดสลิปทุกใบใหม่
 *
 * ต้องคิดใหม่ทันทีในทรานแซกชันเดียวกัน ไม่ใช่รอให้ผู้ใช้กด "คำนวณใหม่" เอง —
 * ไม่งั้นหน้าจอจะแสดงอัตราใหม่คู่กับยอดหักที่คิดจากอัตราเก่า ซึ่งอ่านแล้วเข้าใจผิดได้
 */
async function updateSettings({ session, period, body, request }) {
  if (period.status !== 'open') {
    return badRequest('แก้เกณฑ์ประกันสังคมได้เฉพาะรอบที่ยังเปิดอยู่ — ตัวเลขของรอบที่ปิดแล้วส่งให้บัญชีไปแล้ว');
  }

  const enabled = body.socialSecurityEnabled !== false;
  const rate = Number(body.socialSecurityRate ?? period.socialSecurityRate);
  const min = Number(body.socialSecurityMin ?? period.socialSecurityMin);
  const max = Number(body.socialSecurityMax ?? period.socialSecurityMax);

  const invalid = validateSsoConfig({ rate, min, max });
  if (invalid) return badRequest(invalid);

  const nextPeriod = {
    socialSecurityEnabled: enabled,
    socialSecurityRate: rate,
    socialSecurityMin: min,
    socialSecurityMax: max,
  };

  const [company, slips] = await Promise.all([
    prisma.company.findUnique({ where: { id: period.companyId } }),
    prisma.payslip.findMany({
      where: { periodId: period.id },
      include: { lines: true, employee: { select: { socialSecurityExempt: true } } },
    }),
  ]);

  // คิดใหม่ในหน่วยความจำก่อน แล้วค่อยเขียนรวดเดียว — เหตุผลเดียวกับตอนคำนวณรอบ
  const rows = slips.map((slip) => ({
    id: slip.id,
    summary: summarisePayslip({
      baseSalary: Number(slip.baseSalary),
      overtimeAmount: Number(slip.overtimeAmount),
      lines: slip.lines,
      withholdingTax: Number(slip.withholdingTax),
      company,
      period: nextPeriod,
      employee: slip.employee,
    }),
  }));

  const updated = await prisma.$transaction(
    async (tx) => {
      for (const row of rows) {
        await tx.payslip.update({ where: { id: row.id }, data: row.summary });
      }
      return tx.payrollPeriod.update({
        where: { id: period.id },
        data: {
          ...nextPeriod,
          totalGross: round2(rows.reduce((s, r) => s + r.summary.grossPay, 0)),
          totalDeduction: round2(rows.reduce((s, r) => s + r.summary.deductionTotal, 0)),
          totalNet: round2(rows.reduce((s, r) => s + r.summary.netPay, 0)),
        },
      });
    },
    { timeout: 60_000, maxWait: 15_000 }
  );

  await writeAudit({
    session,
    action: 'payroll.settings',
    entityType: 'payroll_period',
    entityId: period.id,
    before: {
      rate: Number(period.socialSecurityRate),
      min: Number(period.socialSecurityMin),
      max: Number(period.socialSecurityMax),
      enabled: period.socialSecurityEnabled,
    },
    after: { rate, min, max, enabled, slipsRecalculated: rows.length },
    companyId: period.companyId,
    request,
  });

  return ok({
    payroll: updated,
    message: enabled
      ? `ใช้อัตรา ${rate}% กับรอบนี้แล้ว — คิดสลิปใหม่ ${rows.length} ใบ`
      : `ปิดการหักประกันสังคมสำหรับรอบนี้แล้ว — คิดสลิปใหม่ ${rows.length} ใบ`,
  });
}
