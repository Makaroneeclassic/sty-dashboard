import { redirect } from 'next/navigation';
import { prisma } from '@/lib/db';
import { getSession, crossCompany } from '@/lib/session';
import { can } from '@/lib/rbac';
import { PageHeader } from '@/components/ui';
import LeaveForm from './LeaveForm';
import { serialise } from '@/lib/json';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ยื่นใบลา' };

export default async function NewLeavePage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  const manual = sp?.mode === 'manual' && can(session, 'leave.manualEntry');
  const year = new Date().getFullYear();

  const companyId = session.companyId;

  const [company, leaveTypes, balances, employees, holidays] = await Promise.all([
    // วันหยุดประจำสัปดาห์ของบริษัท — ตัวเลขวันลาในฟอร์มต้องคิดด้วยกติกาเดียวกับ API
    prisma.company.findUnique({ where: { id: companyId }, select: { weeklyDaysOff: true } }),
    prisma.leaveType.findMany({
      where: { companyId, isActive: true },
      orderBy: { sortOrder: 'asc' },
    }),
    session.employeeId
      ? prisma.leaveBalance.findMany({ where: { employeeId: session.employeeId, year } })
      : [],
    manual
      ? prisma.employee.findMany({
          where: {
            isActive: true,
            ...(crossCompany(session, 'leave.view') ? {} : { companyId }),
          },
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            nickname: true,
            department: { select: { name: true } },
          },
          orderBy: { employeeCode: 'asc' },
        })
      : [],
    prisma.companyHoliday.findMany({
      where: { companyId, OR: [{ year }, { year: null }, { isRecurring: true }] },
      select: { holidayDate: true, isRecurring: true, title: true },
    }),
  ]);

  if (!manual && !session.employeeId) {
    // Someone with a login but no employee record cannot own leave days.
    redirect('/leave?error=no-employee');
  }

  return (
    <div className="max-w-3xl">
      <PageHeader
        title={manual ? 'กรอกวันลาให้พนักงาน' : 'ยื่นใบลา'}
        description={
          manual
            ? 'สำหรับบริหาร/แอดมิน บันทึกวันลาย้อนหลัง ระบบจะบันทึกเป็นอนุมัติแล้วและหักยอดทันที'
            : 'เลือกประเภทการลาและช่วงวันที่ ระบบจะคำนวณวันทำการและตรวจสอบยอดคงเหลือให้อัตโนมัติ'
        }
      />
      <LeaveForm
        manual={manual}
        leaveTypes={serialise(leaveTypes)}
        balances={serialise(balances)}
        employees={serialise(employees)}
        holidays={serialise(holidays)}
        year={year}
        weeklyDaysOff={company?.weeklyDaysOff ?? undefined}
      />
    </div>
  );
}
