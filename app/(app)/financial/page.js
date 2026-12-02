import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { currentCompanyView } from '@/lib/company-filter';
import { financialOverview } from '@/lib/financial';
import { serialise } from '@/lib/json';
import { PageHeader } from '@/components/ui';
import FinancialDashboard from './FinancialDashboard';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ภาพรวมการเงิน' };

export default async function FinancialPage() {
  const session = await getSession();

  /**
   * ขอบเขตบริษัทจากตัวเลือกบนแถบบนสุด — ไม่ใช่ scope เพียว ๆ
   * เลือกบริษัทเดียวอยู่ก็ไม่ต้องแยกงบรายนิติบุคคล ตารางจะมีแถวเดียวซ้ำกับยอดรวม
   */
  const view = await currentCompanyView(session, 'payroll.view');

  // โหลดชุดแรกฝั่งเซิร์ฟเวอร์ หน้าจึงมีตัวเลขตั้งแต่เฟรมแรก ไม่ต้องรอ fetch
  const data = await financialOverview(view.where, {
    months: 12,
    byCompany: view.companies.length > 1 && !view.companyId,
  });

  /**
   * ปีที่มีข้อมูล — ให้เลือกดูทั้งปีได้ (รวมประวัติที่ย้ายมาจากโปรแกรมเดิม)
   * นับเฉพาะปีที่เริ่มแล้ว ปีหน้ายังไม่มีตัวเลขให้ดู
   */
  const first = await prisma.salesDocument.findFirst({
    where: { ...view.where, deletedAt: null },
    orderBy: { issueDate: 'asc' },
    select: { issueDate: true },
  });
  const thisYear = new Date().getFullYear();
  const startYear = first?.issueDate ? new Date(first.issueDate).getUTCFullYear() : thisYear;
  const years = [];
  for (let y = thisYear; y >= startYear && years.length < 3; y -= 1) years.push(y);

  return (
    <div className="space-y-5">
      <PageHeader
        title="ภาพรวมการเงิน"
        description="รายรับ รายจ่าย กำไร ลูกหนี้ และภาระค้างจ่าย — รวมจากทุกโมดูลในระบบ"
      />
      <FinancialDashboard initial={serialise(data)} years={years} />
    </div>
  );
}
