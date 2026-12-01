import { prisma } from '@/lib/db';
import { getSession, ownerScope } from '@/lib/session';
import { applyCompanyView, viewingCompanyId } from '@/lib/company-filter';
import { can, scopeOf } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { PageHeader, Stat } from '@/components/ui';
import ExportButton from '@/components/ExportButton';
import { canDeleteRecords } from '@/lib/record-delete';
import { formatBaht } from '@/lib/thai';
import { currentPeriod, formatPeriodTh } from '@/lib/payroll';
import OvertimeBoard from './OvertimeBoard';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'เบิก OT + เบี้ยเลี้ยง' };

export default async function OvertimePage({ searchParams }) {
  const session = await getSession();
  const canDelete = await canDeleteRecords(session);
  const sp = await searchParams;
  const status = sp?.status ?? 'pending';

  const scope = await applyCompanyView(session, 'overtime.view', ownerScope(session, 'overtime.view'));
  // บริษัทที่เลือกไว้ ใช้กับรายชื่อพนักงานในฟอร์มลง OT แทนคนด้านล่างด้วย
  const viewingId = await viewingCompanyId(session, 'overtime.view');
  const isApprover = can(session, 'overtime.approve');

  const [company, requests, counts, employees, myEmployee] = await Promise.all([
    prisma.company.findUnique({ where: { id: session.companyId } }),
    prisma.overtimeRequest.findMany({
      where: { ...scope, ...(status !== 'all' ? { status } : {}) },
      include: {
        employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
        approvedBy: { select: { fullName: true } },
        revisedBy: { select: { fullName: true } },
      },
      orderBy: [{ workDate: 'desc' }],
      take: 150,
    }),
    prisma.overtimeRequest.groupBy({
      by: ['status'],
      where: scope,
      _count: { _all: true },
      // รวมเบี้ยเลี้ยงเข้าไปด้วย — การ์ดสรุปต้องบอกยอดที่จะเข้าเงินเดือนจริง
      _sum: { amount: true, hours: true, allowanceAmount: true },
    }),
    can(session, 'overtime.entryForOthers')
      ? prisma.employee.findMany({
          where: {
            isActive: true,
            ...(scopeOf(session, 'overtime.entryForOthers') === 'all'
              ? viewingId
                ? { companyId: viewingId }
                : {}
              : { companyId: session.companyId }),
          },
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            nickname: true,
            baseSalary: true,
            otFlatEnabled: true,
            otFlatRate: true,
            // ใช้คิดเบี้ยเลี้ยงตอนแอดมินกรอกใบให้พนักงานคนอื่น
            allowanceRate: true,
          },
          orderBy: { employeeCode: 'asc' },
        })
      : [],
    session.employeeId
      ? prisma.employee.findUnique({
          where: { id: session.employeeId },
          select: { id: true, baseSalary: true, allowanceRate: true, otFlatEnabled: true, otFlatRate: true },
        })
      : null,
  ]);

  const sumOf = (s, field) => Number(counts.find((c) => c.status === s)?._sum?.[field] ?? 0);
  const countOf = (s) => counts.find((c) => c.status === s)?._count._all ?? 0;

  // ยอดที่รอเข้าเงินเดือนรอบปัจจุบัน
  const period = currentPeriod(company?.payrollCutoffDay ?? 25);
  const approvedThisPeriod = await prisma.overtimeRequest.aggregate({
    where: { ...scope, status: 'approved', payrollPeriod: period },
    // รวมเบี้ยเลี้ยงเข้าไปด้วย — การ์ดสรุปต้องบอกยอดที่จะเข้าเงินเดือนจริง
      _sum: { amount: true, hours: true, allowanceAmount: true },
    _count: { _all: true },
  });

  return (
    <div>
      <PageHeader
        title="เบิก OT + เบี้ยเลี้ยง"
        description={
          isApprover
            ? `ยืนยัน OT ของพนักงานก่อนไหลเข้ารอบเงินเดือน · ตัดรอบทุกวันที่ ${company?.payrollCutoffDay ?? 25}`
            : `ยื่นเบิกค่าล่วงเวลาและเบี้ยเลี้ยงในใบเดียวกัน · ตัดรอบทุกวันที่ ${company?.payrollCutoffDay ?? 25} ของเดือน`
        }
        actions={<ExportButton type="overtime" />}
      />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4 mb-5">
        <Stat
          label="รอยืนยัน"
          value={countOf('pending')}
          sub={`${formatBaht(sumOf('pending', 'amount') + sumOf('pending', 'allowanceAmount'), { decimals: 0 })} · ${sumOf('pending', 'hours')} ชม.`}
          icon="Clock"
          tone={countOf('pending') > 0 ? 'warn' : 'ok'}
        />
        <Stat
          label={`เข้ารอบ ${formatPeriodTh(period)}`}
          value={formatBaht(
            Number(approvedThisPeriod._sum.amount ?? 0) +
              Number(approvedThisPeriod._sum.allowanceAmount ?? 0),
            { decimals: 0 }
          )}
          sub={`${approvedThisPeriod._count._all} ใบ · ${Number(approvedThisPeriod._sum.hours ?? 0)} ชม.`}
          icon="CalendarClock"
          tone="brand"
        />
        <Stat
          label="ยืนยันแล้วทั้งหมด"
          value={formatBaht(sumOf('approved', 'amount') + sumOf('approved', 'allowanceAmount'), { decimals: 0 })}
          sub={`${countOf('approved')} ใบ`}
          icon="CircleCheck"
          tone="ok"
        />
        <Stat
          label="จ่ายแล้ว"
          value={formatBaht(sumOf('paid', 'amount'), { decimals: 0 })}
          sub={`${countOf('paid')} ใบ`}
          icon="Banknote"
          tone="info"
        />
      </div>

      <OvertimeBoard
        canDelete={canDelete}
        status={status}
        requests={serialise(requests)}
        counts={serialise(counts)}
        company={serialise(company)}
        employees={serialise(employees)}
        myBaseSalary={myEmployee?.baseSalary == null ? null : Number(myEmployee.baseSalary)}
        myAllowanceRate={myEmployee?.allowanceRate == null ? 0 : Number(myEmployee.allowanceRate)}
        myOtFlatEnabled={Boolean(myEmployee?.otFlatEnabled)}
        myOtFlatRate={myEmployee?.otFlatRate == null ? 0 : Number(myEmployee.otFlatRate)}
        canApprove={isApprover}
        canEntryForOthers={can(session, 'overtime.entryForOthers')}
        hasEmployeeRecord={Boolean(session.employeeId)}
      />
    </div>
  );
}
