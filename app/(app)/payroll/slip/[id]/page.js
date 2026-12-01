import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can, scopeOf } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import { parsePeriod } from '@/lib/payroll';
import PayslipView from '@/components/PayslipView';
import PrintButton from '@/components/PrintButton';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'สลิปเงินเดือน' };

/**
 * สลิปเงินเดือนหนึ่งใบ — หน้าพิมพ์ล้วน
 *
 * เข้าถึงได้สองทาง: ผู้ดูแลเปิดของใครก็ได้ในบริษัท (payroll.view) และพนักงาน
 * เปิดของตัวเองได้ (payslip.viewOwn) — สองเงื่อนไขนี้ต้องตรวจแยกกัน ไม่ใช่ตรวจ
 * สิทธิ์เดียวแล้วค่อยกรอง เพราะพนักงานไม่มีสิทธิ์ payroll.view เลย
 *
 * "ดาวน์โหลด PDF" ทำผ่านกล่องพิมพ์ของเบราว์เซอร์ (Save as PDF) เหมือนเอกสารขาย —
 * ให้ผลลัพธ์ภาษาไทยถูกต้องกว่าการเรนเดอร์ฝั่งเซิร์ฟเวอร์
 */
export default async function PayslipPage({ params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const session = await getSession();

  const slip = await prisma.payslip.findUnique({
    where: { id },
    include: {
      lines: { orderBy: { sortOrder: 'asc' } },
      period: true,
      employee: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeCode: true,
          position: true,
          socialSecurityExempt: true,
          department: { select: { name: true } },
        },
      },
    },
  });

  if (!slip) notFound();

  const isMine = session.employeeId != null && session.employeeId === slip.employeeId;
  // ดูจากขอบเขตสิทธิ์ ไม่ใช่ตำแหน่ง — คนทำเงินเดือนทั้งเครือต้องเปิดสลิปของบริษัทในเครือได้
  const crossCompany = scopeOf(session, 'payroll.view') === 'all';
  const isPayrollAdmin = can(session, 'payroll.view') && (crossCompany || slip.companyId === session.companyId);

  if (!isMine && !isPayrollAdmin) notFound();

  // สลิปของรอบที่ยังไม่ปิดยังไม่ใช่ตัวเลขสุดท้าย — พนักงานไม่ควรถือไปอ้างอิง
  if (isMine && !isPayrollAdmin && slip.period.status === 'open') notFound();

  const company = await prisma.company.findUnique({ where: { id: slip.companyId } });
  const parsed = parsePeriod(slip.period.period);

  return (
    <div className="-m-4 sm:-m-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[var(--color-surface)] border-b border-[var(--color-line)]">
        <p className="text-sm">
          <span className="font-semibold">
            {slip.employee?.firstName} {slip.employee?.lastName}
          </span>
          <span className="text-[var(--color-ink-muted)]"> · งวด {parsed?.label ?? slip.period.period}</span>
        </p>
        <PrintButton className="btn btn-primary btn-sm" label="พิมพ์ / บันทึกเป็น PDF" />
      </div>

      <div className="doc-stage">
        <PayslipView
          slip={serialise(slip)}
          period={serialise({ ...slip.period, label: parsed?.label ?? slip.period.period })}
          company={serialise(company)}
          employee={serialise(slip.employee)}
        />
      </div>
    </div>
  );
}
