import { prisma } from '@/lib/db';
import { getSession, companyScope, scopeOf } from '@/lib/session';
import { viewingCompanyId } from '@/lib/company-filter';
import { can } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { resolveDownloadUrl } from '@/lib/storage';
import { currentPeriod, periodOptions, parsePeriod } from '@/lib/payroll';
import { PageHeader } from '@/components/ui';
import ExportButton from '@/components/ExportButton';
import PayrollBoard from './PayrollBoard';
import PayrollRuns from './PayrollRuns';
import MyPayslips from './MyPayslips';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'เงินเดือน' };

/**
 * หน้าเงินเดือนมีสามหน้าตาในที่เดียว ตามสิทธิ์และสิ่งที่ผู้ใช้กำลังทำ:
 *
 *   พนักงานทั่วไป     -> สลิปของตัวเอง ดาวน์โหลดได้อย่างเดียว (MyPayslips)
 *   ผู้ดูแล ไม่ระบุงวด -> รายการรอบทั้งหมด + เลือกบริษัท (PayrollRuns)
 *   ผู้ดูแล ระบุงวด    -> รายละเอียดงวดนั้น แก้สลิปรายคนได้ (PayrollBoard)
 *
 * แยกเป็นสามหน้าจอไม่ได้เพราะทั้งสามคือ "เงินเดือน" ในความเข้าใจของผู้ใช้ —
 * พนักงานที่ถูกเลื่อนเป็นแอดมินจะได้เห็นของเพิ่มในหน้าเดิม ไม่ต้องเรียนรู้เมนูใหม่
 */
export default async function PayrollPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;

  // ---------- พนักงานทั่วไป ----------
  if (!can(session, 'payroll.view')) {
    if (!session.employeeId) {
      return (
        <div>
          <PageHeader title="เงินเดือน" description="สลิปเงินเดือนของคุณ" />
          <p className="text-sm text-[var(--color-ink-muted)]">
            บัญชีของคุณยังไม่ได้ผูกกับข้อมูลพนักงาน จึงยังไม่มีสลิปเงินเดือน — กรุณาติดต่อฝ่ายบุคคล
          </p>
        </div>
      );
    }

    const slips = await prisma.payslip.findMany({
      // เห็นเฉพาะรอบที่ปิดแล้ว — รอบที่ยังเปิดตัวเลขยังเปลี่ยนได้
      where: { employeeId: session.employeeId, period: { status: { in: ['locked', 'paid'] } } },
      include: { period: true },
      orderBy: { period: { periodEnd: 'desc' } },
      take: 36,
    });

    return (
      <div>
        <PageHeader
          title="เงินเดือน"
          description="สลิปเงินเดือนของคุณย้อนหลัง — เปิดดูหรือบันทึกเป็น PDF ได้ทุกงวดที่ปิดรอบแล้ว"
        />
        <MyPayslips slips={serialise(slips)} />
      </div>
    );
  }

  // ---------- ผู้ดูแล ----------
  /**
   * เห็น/ทำเงินเดือนข้ามบริษัทได้ไหม — อ่านจากขอบเขตของสิทธิ์ ไม่ใช่ตำแหน่ง
   *
   * ถ้าตัดสินจากตำแหน่ง ฝ่ายบุคคลที่ถูกตั้งสิทธิ์ "ดู/คำนวณเงินเดือนทุกบริษัท" ไว้
   * จะได้รายชื่อบริษัทแค่ของตัวเอง ตัวเลือกบริษัทจึงไม่ขึ้นเลย และเลือกบริษัท
   * ปลายทางตอนสร้างรอบก็ไม่ได้ ทั้งที่ API อนุญาตแล้ว
   */
  const crossCompany =
    scopeOf(session, 'payroll.view') === 'all' || scopeOf(session, 'payroll.run') === 'all';
  const companies = await prisma.company.findMany({
    where: crossCompany ? { isActive: true } : { id: session.companyId },
    select: { id: true, name: true, payrollCutoffDay: true },
    orderBy: { name: 'asc' },
  });

  /**
   * บริษัทที่กำลังทำเงินเดือนอยู่ — ?company= ของหน้าชนะ แล้วถอยมาที่ตัวเลือกบนแถบบน
   *
   * เงินเดือนเป็นรายการของนิติบุคคลเดียวเสมอ (แต่ละบริษัทยื่นประกันสังคมและภาษี
   * หัก ณ ที่จ่ายแยกกัน) หน้านี้จึงต้องเลือกบริษัทเดียวอยู่แล้ว — การถอยมาอ่าน
   * ตัวเลือกบนแถบบนทำให้ "ดูเฉพาะบริษัท ก" พามาถึงรอบเงินเดือนของบริษัทนั้นเลย
   * ไม่ใช่เด้งกลับไปบริษัทที่บัญชีผูกอยู่
   */
  const viewingId = await viewingCompanyId(session, 'payroll.view');
  const activeCompany =
    companies.find((c) => c.id === sp?.company) ??
    companies.find((c) => c.id === viewingId) ??
    companies.find((c) => c.id === session.companyId) ??
    companies[0];

  const cutoffDay = activeCompany?.payrollCutoffDay ?? 25;

  // ไม่ระบุงวด = แสดงรายการรอบทั้งหมด
  if (!sp?.period) {
    const runs = await prisma.payrollPeriod.findMany({
      where: { companyId: activeCompany?.id },
      orderBy: { periodEnd: 'desc' },
      take: 36,
    });

    return (
      <div>
        <PageHeader
          title="รายการเงินเดือน/ค่าจ้าง"
          description={`ตัดรอบทุกวันที่ ${cutoffDay} — ค่า OT ที่ยืนยันแล้วถูกดึงเข้าสลิปของรอบนั้นโดยอัตโนมัติ`}
        />
        <PayrollRuns
          companies={serialise(companies)}
          companyId={activeCompany?.id ?? null}
          runs={serialise(runs)}
          canRun={can(session, 'payroll.run')}
          // เลือกบริษัทปลายทางตอนสร้างรอบได้เมื่อสิทธิ์ครอบทุกบริษัท
          canPickCompany={scopeOf(session, 'payroll.run') === 'all'}
        />
      </div>
    );
  }

  // ---------- รายละเอียดงวดหนึ่ง ----------
  const period = sp.period || currentPeriod(cutoffDay);
  const scope = crossCompany ? { companyId: activeCompany?.id } : companyScope(session, 'payroll.view');

  const [payroll, approvedOt, unconfirmedOt, prerollNext] = await Promise.all([
    prisma.payrollPeriod.findFirst({
      where: { ...scope, period },
      include: {
        // สลิปโอนเงินเดือน — หน้าจอต้องเปิดดูหลักฐานได้โดยไม่ต้องไปหาที่อื่น
        paymentSlips: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
        paidBy: { select: { fullName: true } },
        payslips: {
          include: {
            employee: {
              select: {
                firstName: true,
                lastName: true,
                nickname: true,
                employeeCode: true,
                // ไม่ดึง bankAccount มา — เก็บเข้ารหัสไว้ ส่งดิบ ๆ ไปหน้าจอจะเป็นข้อความขยะ
                // และไม่จำเป็นต่อการดูรอบเงินเดือน (ดูได้ที่หน้าข้อมูลพนักงาน)
                bankName: true,
                socialSecurityExempt: true,
                department: { select: { name: true } },
              },
            },
            lines: { orderBy: { sortOrder: 'asc' } },
          },
          orderBy: { employee: { employeeCode: 'asc' } },
        },
      },
    }),
    prisma.overtimeRequest.aggregate({
      where: { ...scope, payrollPeriod: period, status: 'approved' },
      _sum: { amount: true, hours: true },
      _count: { _all: true },
    }),
    prisma.overtimeRequest.count({ where: { ...scope, payrollPeriod: period, status: 'pending' } }),
    prisma.overtimeRequest.count({ where: { ...scope, payrollPeriod: period, isPreroll: true } }),
  ]);

  return (
    <div>
      <PageHeader
        title="เงินเดือน"
        description={`${activeCompany?.name} · ตัดรอบทุกวันที่ ${cutoffDay} — ค่า OT ที่ยืนยันแล้วถูกดึงเข้าสลิปโดยอัตโนมัติ`}
        actions={
          <ExportButton
            type="payroll"
            label="ดาวน์โหลดรอบนี้ (Excel)"
            params={{ period, company: activeCompany?.id }}
          />
        }
      />
      <PayrollBoard
        period={period}
        periodLabel={parsePeriod(period)?.label ?? period}
        options={periodOptions({ count: 12, cutoffDay })}
        companyId={activeCompany?.id ?? null}
        payroll={serialise(payroll)}
        approvedOt={serialise(approvedOt)}
        unconfirmedOt={unconfirmedOt}
        prerollCount={prerollNext}
        cutoffDay={cutoffDay}
        canRun={can(session, 'payroll.run')}
        canLock={can(session, 'payroll.lock')}
        // ลบรอบเงินเดือนได้ด้วยสิทธิ์ของฝ่ายบุคคลเอง ไม่ต้องรอเจ้าของระบบ
        // (เป็นการลบแบบกู้คืนได้ และรอบที่จ่ายแล้วถูกกันไว้ที่ lib/record-delete.js)
        canDelete={can(session, 'payroll.run')}
        paymentSlipUrls={serialise(
          (payroll?.paymentSlips ?? []).map((f) => ({
            fileName: f.fileName,
            mimeType: f.mimeType,
            url: resolveDownloadUrl(f.fileKey),
          }))
        )}
      />
    </div>
  );
}
