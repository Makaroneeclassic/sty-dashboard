import Link from 'next/link';
import { prisma } from '@/lib/db';
import { getSession, companyScope, employeeScope, scopeOf } from '@/lib/session';
import { viewingCompanyId } from '@/lib/company-filter';
import { PageHeader, Card, StatusBadge, EmptyState } from '@/components/ui';
import { formatDateTh, formatBaht, formatDays } from '@/lib/thai';
import { can } from '@/lib/rbac';
import { photoUrl } from '@/lib/photos';
import { serialise, isUuid } from '@/lib/json';
import EmployeeToolbar from './EmployeeToolbar';
import WorkforceAnalysisPanel from './WorkforceAnalysisPanel';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'พนักงาน' };

/** รูปพนักงาน หรืออักษรย่อเมื่อยังไม่มีรูป */
function Avatar({ employee }) {
  const url = photoUrl(employee.photoKey);
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        className="w-8 h-8 rounded-full object-cover shrink-0 border border-[var(--color-line)]"
      />
    );
  }
  return (
    <span className="w-8 h-8 rounded-full shrink-0 grid place-items-center text-xs font-semibold bg-[var(--color-surface-muted)] text-[var(--color-ink-soft)]">
      {(employee.nickname || employee.firstName || '?').charAt(0)}
    </span>
  );
}

export default async function EmployeesPage({ searchParams }) {
  const session = await getSession();
  const year = new Date().getFullYear();
  const scope = employeeScope(session);

  const params = await searchParams;
  /**
   * เห็นข้ามบริษัทไหม — อ่านจากขอบเขตของสิทธิ์ ไม่ใช่ตำแหน่ง
   *
   * employeeScope() ด้านบนอ่านขอบเขตถูกต้องอยู่แล้ว ถ้าตรงนี้ยังตัดสินจากตำแหน่ง
   * คนที่ถูกตั้งสิทธิ์ "ดูข้อมูลพนักงานทุกบริษัท" จะเห็นรายชื่อข้ามบริษัทจริงตาม scope
   * แต่กลับไม่มีตัวกรองบริษัทให้เลือก และรายชื่อบริษัทก็เหลือแค่ของตัวเอง
   */
  const crossCompany = scopeOf(session, 'employee.view') === 'all';
  // กรองบริษัทได้เฉพาะคนที่เห็นข้ามบริษัทอยู่แล้ว — คนอื่นถูกจำกัดด้วย scope ตามเดิม
  /**
   * ?company= ของหน้าชนะตัวเลือกบนแถบบนสุด แล้วจึงถอยมาใช้บริษัทที่เลือกไว้ —
   * ลำดับเดียวกับ resolveCompanyFilter เพื่อให้ทุกหน้าตอบคำถาม "ตอนนี้ดูของใคร"
   * เหมือนกันหมด ไม่ใช่หน้านี้อย่างหน้าอื่นอย่าง
   */
  const selectedCompany = crossCompany
    ? isUuid(params?.company ?? '')
      ? params.company
      : await viewingCompanyId(session, 'employee.view')
    : null;

  const [employees, departments, companies] = await Promise.all([
    prisma.employee.findMany({
      where: { ...scope, isActive: true, ...(selectedCompany ? { companyId: selectedCompany } : {}) },
      include: {
        department: { select: { name: true } },
        company: { select: { code: true, colorHex: true } },
        user: { select: { email: true, role: true, status: true, lastLoginAt: true } },
        leaveBalances: { where: { year }, include: { leaveType: { select: { code: true, nameTh: true } } } },
      },
      orderBy: [{ companyId: 'asc' }, { employeeCode: 'asc' }],
    }),
    prisma.department.findMany({
      where: scope,
      select: { id: true, name: true, companyId: true },
      orderBy: { name: 'asc' },
    }),
    prisma.company.findMany({
      where: crossCompany ? { isActive: true } : { id: session.companyId },
      select: { id: true, name: true, code: true },
      orderBy: { code: 'asc' },
    }),
  ]);

  const showSalary = can(session, 'employee.manage') && session.role === 'management';

  /**
   * แถบวิเคราะห์ด้วย AI เห็นเฉพาะคนที่ดูการลงเวลาได้ระดับบริษัทขึ้นไป
   *
   * บทวิเคราะห์พูดถึงพนักงานเป็นรายชื่อ (ใครมาสายกี่ครั้ง ลากี่วัน) คนที่ดูได้แค่
   * ของตัวเองจึงไม่ควรเห็นแม้แต่ปุ่ม — ปลายทาง /api/ai/analyze กันซ้ำอีกชั้น
   */
  const canAnalyse = ['all', 'own'].includes(scopeOf(session, 'attendance.view')) && can(session, 'ai.use');

  return (
    <div>
      <PageHeader
        title="พนักงาน"
        description={`${employees.length} คน ใน ${departments.length} แผนก · ยอดวันลาคงเหลือปี ${year + 543}`}
        actions={
          <EmployeeToolbar
            companies={serialise(companies)}
            companyId={selectedCompany}
            departments={serialise(departments)}
            canManage={can(session, 'employee.manage')}
            canCreate={can(session, 'employee.create') || can(session, 'employee.manage')}
          />
        }
      />

      {canAnalyse ? <WorkforceAnalysisPanel /> : null}

      <Card bodyClass="">
        {employees.length === 0 ? (
          <EmptyState icon="Users" title="ยังไม่มีข้อมูลพนักงาน" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>รหัส</th>
                  {/* คอลัมน์บริษัทขึ้นเฉพาะตอนดูรวมทุกบริษัท — เลือกบริษัทเดียวแล้วรู้อยู่แล้วว่าใคร */}
                  {crossCompany && !selectedCompany ? <th>บริษัท</th> : null}
                  <th>ชื่อ-นามสกุล</th>
                  <th>แผนก / ตำแหน่ง</th>
                  <th>บัญชีเข้าระบบ</th>
                  <th className="num">พักร้อนคงเหลือ</th>
                  <th className="num">ลากิจคงเหลือ</th>
                  {showSalary ? <th className="num">เงินเดือน</th> : null}
                  <th>เริ่มงาน</th>
                </tr>
              </thead>
              <tbody>
                {employees.map((e) => {
                  const annual = e.leaveBalances.find((b) => b.leaveType.code === 'annual');
                  const personal = e.leaveBalances.find((b) => b.leaveType.code === 'personal');
                  return (
                    <tr key={e.id}>
                      <td className="tnum text-[var(--color-ink-muted)]">{e.employeeCode}</td>
                      {crossCompany && !selectedCompany ? (
                        <td>
                          <span className="inline-flex items-center gap-1.5 text-xs">
                            <span className="w-2 h-2 rounded-full" style={{ background: e.company?.colorHex }} />
                            {e.company?.code}
                          </span>
                        </td>
                      ) : null}
                      <td>
                        <span className="flex items-center gap-2">
                          <Avatar employee={e} />
                          <span>
                            <Link href={`/employees/${e.id}`} className="font-medium text-[var(--color-brand)]">
                              {e.firstName} {e.lastName}
                            </Link>
                            {e.nickname ? (
                              <span className="text-[var(--color-ink-muted)]"> ({e.nickname})</span>
                            ) : null}
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className="block">{e.department?.name ?? '-'}</span>
                        <span className="block text-xs text-[var(--color-ink-muted)]">
                          {e.position ?? '-'}
                        </span>
                      </td>
                      <td>
                        {e.user ? (
                          <>
                            <span className="block text-xs">{e.user.email}</span>
                            <span className="flex items-center gap-1.5 mt-0.5">
                              <span className="badge badge-brand">{e.user.role}</span>
                              <StatusBadge status={e.user.status} />
                            </span>
                          </>
                        ) : (
                          <span className="badge badge-neutral">ยังไม่มีบัญชี</span>
                        )}
                      </td>
                      <td className="num tnum">{annual ? `${formatDays(annual.remaining)} วัน` : '-'}</td>
                      <td className="num tnum">{personal ? `${formatDays(personal.remaining)} วัน` : '-'}</td>
                      {showSalary ? (
                        <td className="num tnum">{e.baseSalary ? formatBaht(e.baseSalary, { decimals: 0 }) : '-'}</td>
                      ) : null}
                      <td className="whitespace-nowrap text-[var(--color-ink-muted)]">
                        {e.hireDate ? formatDateTh(e.hireDate) : '-'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="mt-3 text-xs text-[var(--color-ink-muted)]">
        เลขบัตรประชาชนและเลขบัญชีธนาคารถูกเข้ารหัสด้วย AES-256-GCM ก่อนบันทึกลงฐานข้อมูล
        และไม่แสดงในตารางนี้ตามหลัก PDPA
      </p>
    </div>
  );
}
