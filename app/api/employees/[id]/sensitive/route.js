/**
 * GET /api/employees/:id/sensitive — ขอดูเลขอ่อนไหวแบบเต็ม
 *
 * ปกติหน้าโปรไฟล์ส่งเลขบัตรประชาชนและเลขบัญชีไปแบบปิดบัง (••••1234) เพราะค่าเต็ม
 * ไม่ควรติดไปกับทุกการเปิดหน้า — หน้าจอที่เปิดค้างไว้ในออฟฟิศหรือถูกแชร์จอ จะทำให้
 * เลขที่เอาไปเปิดบัญชีหรือสวมรอยได้หลุดโดยไม่มีใครตั้งใจ
 *
 * ปลายทางนี้จึงเป็น "การขอดูอย่างตั้งใจ" ครั้งต่อครั้ง และถูกบันทึกไว้ทุกครั้งว่าใคร
 * ขอดูของใครเมื่อไร — ข้อมูลระดับนี้ต้องตอบได้ว่าเคยมีใครเห็นบ้าง
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { scopeOf } from '@/lib/rbac';
import { decrypt } from '@/lib/crypto';
import { writeAudit } from '@/lib/audit';
import { ok, notFound, forbidden, routeError } from '@/lib/json';

const FIELDS = ['nationalId', 'bankAccount', 'socialSecurityNo', 'taxpayerId'];

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'employee.sensitive.view');
  if (response) return response;

  const { id } = await params;

  try {
    const employee = await prisma.employee.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
        nationalId: true,
        bankAccount: true,
        socialSecurityNo: true,
        taxpayerId: true,
      },
    });
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');

    /**
     * ขอบเขต 'self' = ดูได้เฉพาะของตัวเอง — พนักงานทั่วไปอยู่กลุ่มนี้
     * ส่วน 'own'/'all' ดูของคนอื่นได้ตามขอบเขตบริษัท
     */
    const scope = scopeOf(session, 'employee.sensitive.view');
    const allowed =
      scope === 'self'
        ? session.employeeId === employee.id
        : ownsCompany(session, employee.companyId, 'employee.sensitive.view');
    if (!allowed) return forbidden('ไม่มีสิทธิ์ดูข้อมูลนี้');

    const values = {};
    for (const key of FIELDS) values[key] = employee[key] ? decrypt(employee[key]) : null;

    // บันทึกทุกครั้งที่มีคนขอดู — ไม่เก็บค่าที่ดูลง log (จะกลายเป็นที่รั่วอีกทาง)
    await writeAudit({
      session,
      action: 'employee.sensitive.view',
      entityType: 'employee',
      entityId: employee.id,
      after: {
        employee: `${employee.employeeCode ?? ''} ${employee.firstName} ${employee.lastName}`.trim(),
        fields: FIELDS.filter((k) => values[k]),
      },
      companyId: employee.companyId,
      request,
    });

    return ok({ values });
  } catch (err) {
    return routeError('[api/employees/:id/sensitive GET]', err);
  }
}
