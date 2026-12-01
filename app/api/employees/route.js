/**
 * GET  /api/employees  — รายชื่อพนักงาน (?companyId= เฉพาะผู้ที่ข้ามบริษัทได้)
 * POST /api/employees  — เพิ่มพนักงานใหม่
 *
 * การสร้าง "บัญชีเข้าระบบ" เป็นคนละขั้นกับการเพิ่มพนักงาน — ทำต่อได้ที่แท็บ
 * "บัญชีและสิทธิ์" ในหน้าของพนักงานคนนั้น เพราะพนักงานจำนวนมาก (พนักงานรายวัน
 * คนขับ แม่ครัว) ไม่เคยต้องล็อกอินเข้าระบบเลย การบังคับตั้งอีเมลกับรหัสผ่านตั้งแต่
 * ตอนเพิ่มจึงเป็นภาระที่ไม่ได้ใช้
 */

import { prisma, INCLUDING_DELETED } from '@/lib/db';
import { authorize, can, companyScope, employeeScope } from '@/lib/session';
import { scopeOf } from '@/lib/rbac';
import { encrypt } from '@/lib/crypto';
import { writeAudit } from '@/lib/audit';
import { badRequest, conflict, created, forbidden, ok, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'employee.view');
  if (response) return response;

  const companyId = new URL(request.url).searchParams.get('companyId');
  const crossCompany = scopeOf(session, 'employee.view') === 'all';

  try {
    const employees = await prisma.employee.findMany({
      where: {
        ...employeeScope(session),
        ...(companyId && crossCompany ? { companyId } : {}),
        isActive: true,
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        nickname: true,
        position: true,
        companyId: true,
        department: { select: { id: true, name: true } },
      },
      orderBy: { employeeCode: 'asc' },
      take: 500,
    });

    return ok({ employees });
  } catch (err) {
    return routeError('[api/employees GET]', err);
  }
}

export async function POST(request) {
  /**
   * เพิ่มพนักงานใหม่ — รับได้ทั้งสิทธิ์ใหม่ (employee.create) และสิทธิ์เดิม
   *
   * คนที่เคยได้ employee.manage ไว้ต้องเพิ่มพนักงานได้ต่อโดยไม่ต้องไปตั้งสิทธิ์ใหม่
   * ส่วนคนที่ได้แค่ employee.create จะเพิ่มได้อย่างเดียว แก้ข้อมูลคนอื่นไม่ได้
   */
  const { session, response } = await authorize(request);
  if (response) return response;
  if (!can(session, 'employee.create') && !can(session, 'employee.manage')) {
    return forbidden('ไม่มีสิทธิ์เพิ่มพนักงานใหม่');
  }

  const body = await readJson(request);
  if (!body?.firstName?.trim()) return badRequest('กรุณากรอกชื่อ');
  if (!body?.lastName?.trim()) return badRequest('กรุณากรอกนามสกุล');

  /**
   * เพิ่มให้บริษัทอื่นได้ไหม — อ่านจากขอบเขตของสิทธิ์ ไม่ใช่ตำแหน่ง
   * คนที่ถูกตั้งสิทธิ์ "เพิ่มพนักงานทุกบริษัท" ไว้ ต้องเลือกบริษัทปลายทางได้จริง
   */
  const crossCompany =
    scopeOf(session, 'employee.create') === 'all' || scopeOf(session, 'employee.manage') === 'all';
  const companyId = body.companyId && crossCompany ? body.companyId : session.companyId;

  try {
    if (!crossCompany && companyId !== session.companyId) return forbidden();

    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, code: true } });
    if (!company) return badRequest('ไม่พบบริษัทที่เลือก');

    if (body.departmentId) {
      const department = await prisma.department.findFirst({
        where: { id: body.departmentId, companyId },
        select: { id: true },
      });
      if (!department) return badRequest('ไม่พบแผนกที่เลือกในบริษัทนี้');
    }

    const employeeCode = body.employeeCode?.trim() || (await nextEmployeeCode(companyId, company.code));

    const employee = await prisma.employee.create({
      data: {
        companyId,
        employeeCode,
        firstName: body.firstName.trim(),
        lastName: body.lastName.trim(),
        nickname: body.nickname?.trim() || null,
        position: body.position?.trim() || null,
        departmentId: body.departmentId || null,
        employmentType: ['fulltime', 'parttime', 'contract', 'probation'].includes(body.employmentType)
          ? body.employmentType
          : 'fulltime',
        hireDate: body.hireDate ? new Date(`${body.hireDate}T00:00:00.000Z`) : null,
        phone: body.phone?.trim() || null,
        personalEmail: body.personalEmail?.trim() || null,
        baseSalary: body.baseSalary === '' || body.baseSalary == null ? null : Number(body.baseSalary),
        bankName: body.bankName?.trim() || null,
        // เลขอ่อนไหวเข้ารหัสก่อนบันทึกเหมือนช่องอื่นในระบบ (PDPA)
        nationalId: body.nationalId?.trim() ? encrypt(body.nationalId.trim()) : null,
        bankAccount: body.bankAccount?.trim() ? encrypt(body.bankAccount.trim()) : null,
        isActive: true,
      },
      include: { department: { select: { name: true } } },
    });

    await writeAudit({
      session,
      action: 'employee.create',
      entityType: 'employee',
      entityId: employee.id,
      // ไม่บันทึกข้อมูลส่วนบุคคลลง audit — เก็บแค่ว่าเพิ่มใครเข้ามา
      after: { employeeCode: employee.employeeCode, position: employee.position },
      companyId,
      request,
    });

    return created({ employee });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('รหัสพนักงานนี้ถูกใช้ไปแล้วในบริษัทนี้');
    return routeError('[api/employees POST]', err);
  }
}

/**
 * รหัสพนักงานถัดไปของบริษัท
 *
 * ใช้ค่าสูงสุดที่มีอยู่จริง +1 ไม่ใช่ COUNT(*)+1 — พนักงานที่ถูกลบออกจะทำให้
 * การนับจำนวนคืนเลขที่ถูกใช้ไปแล้ว แล้วชนกับของเดิม
 */
async function nextEmployeeCode(companyId, companyCode) {
  const prefix = `${(companyCode ?? 'EMP').slice(0, 6).toUpperCase()}-`;

  const last = await prisma.employee.findFirst({
    where: { companyId, employeeCode: { startsWith: prefix }, ...INCLUDING_DELETED },
    orderBy: { employeeCode: 'desc' },
    select: { employeeCode: true },
  });

  const lastSeq = last ? Number(last.employeeCode.slice(prefix.length)) : 0;
  const next = (Number.isFinite(lastSeq) ? lastSeq : 0) + 1;
  return `${prefix}${String(next).padStart(3, '0')}`;
}
