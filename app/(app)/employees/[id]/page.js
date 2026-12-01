import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession, ownsCompany } from '@/lib/session';
import { can, scopeOf } from '@/lib/rbac';
import { decrypt, maskTail } from '@/lib/crypto';
import { serialise, isUuid } from '@/lib/json';
import { fullNameOf } from '@/lib/employee';
import { photoUrl } from '@/lib/photos';
import { StatusBadge } from '@/components/ui';
import EmployeeProfile from './EmployeeProfile';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ข้อมูลพนักงาน' };

const ENCRYPTED = ['nationalId', 'bankAccount', 'socialSecurityNo', 'taxpayerId'];

export default async function EmployeeDetailPage({ params }) {
  const { id } = await params;
  // id ที่ไม่ใช่รูปแบบ uuid แปลว่าไม่มีของชิ้นนี้ — ต้องเป็น 404 ไม่ใช่ 500 จาก PostgreSQL
  if (!isUuid(id)) notFound();
  const session = await getSession();

  const employee = await prisma.employee.findUnique({
    where: { id },
    include: {
      department: { select: { id: true, name: true } },
      company: { select: { name: true, code: true } },
      user: { select: { email: true, username: true, role: true, status: true } },
      documents: {
        where: { deletedAt: null },
        orderBy: { createdAt: 'desc' },
        include: { uploadedBy: { select: { fullName: true } } },
      },
    },
  });

  if (!employee) notFound();

  // ข้ามบริษัทตามขอบเขตของสิทธิ์ (ดู lib/session.canReachEmployee) ไม่ใช่ตำแหน่ง —
  // คนที่ดูได้อย่างเดียว (employee.view ทั้งบริษัท/ทุกบริษัท) ก็เปิดโปรไฟล์ได้ แต่แก้ไม่ได้
  // ผู้จัดการพนักงานของบริษัทนี้ (ไม่นับการเปิดโปรไฟล์ตัวเอง — ตัวเองห้ามเห็นช่องเงินเดือน/ช่องผู้ดูแล)
  const isAdmin = can(session, 'employee.manage') && ownsCompany(session, employee.companyId, 'employee.manage');
  const isSelf = session.employeeId === employee.id;
  const canView = isSelf || isAdmin || (['own', 'all'].includes(scopeOf(session, 'employee.view')) && ownsCompany(session, employee.companyId, 'employee.view'));
  if (!canView) notFound();

  // เลขอ่อนไหวถูกปิดบังก่อนส่งไปเบราว์เซอร์ — ค่าเต็มไม่เคยออกจากเซิร์ฟเวอร์
  const masked = { ...employee, photoUrl: photoUrl(employee.photoKey) };
  for (const key of ENCRYPTED) {
    masked[key] = employee[key] ? maskTail(decrypt(employee[key])) : null;
  }

  const departments = await prisma.department.findMany({
    where: { companyId: employee.companyId },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });

  return (
    <div className="max-w-5xl">
      <Link
        href="/employees"
        className="inline-flex items-center gap-1.5 text-sm text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-4"
      >
        <ArrowLeft size={15} /> กลับไปหน้าพนักงาน
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          {employee.photoKey ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={photoUrl(employee.photoKey)}
              alt={fullNameOf(employee)}
              className="w-12 h-12 rounded-xl object-cover shrink-0 border border-[var(--color-line)]"
            />
          ) : (
            <span className="w-12 h-12 rounded-xl bg-[var(--color-brand-soft)] text-[var(--color-brand)] grid place-items-center text-lg font-bold shrink-0">
              {(employee.nickname || employee.firstName || '?').charAt(0)}
            </span>
          )}
          <div className="min-w-0">
            <h2 className="text-xl font-bold tracking-tight">
              {fullNameOf(employee)}
              {employee.nickname ? (
                <span className="text-[var(--color-ink-muted)] font-normal"> ({employee.nickname})</span>
              ) : null}
            </h2>
            <p className="text-sm text-[var(--color-ink-soft)]">
              {employee.employeeCode} · {employee.position ?? 'ไม่ระบุตำแหน่ง'} ·{' '}
              {employee.department?.name ?? 'ไม่ระบุแผนก'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {employee.user ? (
            <>
              <span className="badge badge-brand">{employee.user.role}</span>
              <StatusBadge status={employee.user.status} />
            </>
          ) : (
            <span className="badge badge-neutral">ยังไม่มีบัญชีเข้าระบบ</span>
          )}
          <StatusBadge status={employee.isActive ? 'active' : 'suspended'} />
        </div>
      </div>

      <EmployeeProfile
        employee={serialise(masked)}
        departments={serialise(departments)}
        documents={serialise(employee.documents)}
        canEditAdminFields={isAdmin}
        canDeleteDocuments={can(session, 'employee.document.delete')}
        canSeeSalary={isAdmin}
        canSeeSensitive={can(session, 'employee.sensitive.view')}
      />
    </div>
  );
}
