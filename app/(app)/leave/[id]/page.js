import Link from 'next/link';
import { notFound } from 'next/navigation';
import { isUuid } from '@/lib/json';
import { ArrowLeft } from 'lucide-react';
import { prisma } from '@/lib/db';
import { crossCompany, getSession, ownsEmployee } from '@/lib/session';
import { can } from '@/lib/rbac';
import { Card, StatusBadge, ColorTag } from '@/components/ui';
import { formatDateRangeTh, formatDays, formatDateTimeTh, formatDateTh } from '@/lib/thai';
import { leaveYearOf } from '@/lib/leave';
import LeaveActions from './LeaveActions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'รายละเอียดใบลา' };

export default async function LeaveDetailPage({ params }) {
  const { id } = await params;
  // id ที่ไม่ใช่รูปแบบ uuid แปลว่าไม่มีของชิ้นนี้ — ต้องเป็น 404 ไม่ใช่ 500 จาก PostgreSQL
  if (!isUuid(id)) notFound();
  const session = await getSession();

  const row = await prisma.leaveRequest.findUnique({
    where: { id },
    include: {
      leaveType: true,
      employee: {
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          nickname: true,
          position: true,
          department: { select: { name: true } },
        },
      },
      approvedBy: { select: { fullName: true } },
      createdBy: { select: { fullName: true } },
      attachments: { where: { deletedAt: null } },
    },
  });

  if (!row) notFound();
  // ข้ามบริษัทได้ตามขอบเขตของสิทธิ์ ไม่ใช่ตามตำแหน่ง — เดิมเช็คแค่ 'management'
  // ทำให้เจ้าของระบบซึ่งมีสิทธิ์สูงสุดเปิดของบริษัทอื่นไม่ได้ (ได้หน้า 404 เฉย ๆ)
  if (!crossCompany(session, 'leave.view') && row.companyId !== session.companyId) notFound();
  if (!ownsEmployee(session, row.employeeId, 'leave.view')) notFound();

  const balance = await prisma.leaveBalance.findUnique({
    where: {
      employeeId_leaveTypeId_year: {
        employeeId: row.employeeId,
        leaveTypeId: row.leaveTypeId,
        year: leaveYearOf(row.startDate),
      },
    },
  });

  const who = `${row.employee?.firstName ?? ''} ${row.employee?.lastName ?? ''}`.trim();
  const isOwner = session.employeeId === row.employeeId;
  const canApprove = can(session, 'leave.approve') && row.status === 'pending';
  const canCancel = row.status !== 'cancelled' && (isOwner || can(session, 'leave.approve'));

  return (
    <div className="max-w-4xl">
      <Link href="/leave" className="inline-flex items-center gap-1.5 text-sm text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-4">
        <ArrowLeft size={15} /> กลับไปหน้าวันลา
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div>
          <h2 className="text-xl font-bold tracking-tight flex items-center gap-2.5">
            <ColorTag color={row.leaveType?.colorHex}>{row.leaveType?.nameTh}</ColorTag>
            <StatusBadge status={row.status} />
          </h2>
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
            {formatDateRangeTh(row.startDate, row.endDate)} · {formatDays(row.totalDays)} วัน
            {row.isHalfDay ? ` (${row.halfDayPeriod === 'afternoon' ? 'ครึ่งวันบ่าย' : 'ครึ่งวันเช้า'})` : ''}
          </p>
        </div>

        <LeaveActions
          id={row.id}
          canApprove={canApprove}
          canCancel={canCancel}
          status={row.status}
        />
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        <Card title="ผู้ยื่น">
          <dl className="space-y-2.5 text-sm">
            <Row label="ชื่อ-นามสกุล" value={who} />
            <Row label="ชื่อเล่น" value={row.employee?.nickname ?? '-'} />
            <Row label="รหัสพนักงาน" value={row.employee?.employeeCode} />
            <Row label="ตำแหน่ง" value={row.employee?.position ?? '-'} />
            <Row label="แผนก" value={row.employee?.department?.name ?? '-'} />
          </dl>
        </Card>

        <Card title="รายละเอียดการลา">
          <dl className="space-y-2.5 text-sm">
            <Row label="ประเภท" value={row.leaveType?.nameTh} />
            <Row label="ช่วงวันที่" value={formatDateRangeTh(row.startDate, row.endDate)} />
            <Row label="จำนวนวันทำการ" value={`${formatDays(row.totalDays)} วัน`} />
            <Row
              label="ยอดคงเหลือ"
              value={
                row.leaveType?.deductsBalance
                  ? balance
                    ? `${formatDays(balance.remaining)} จาก ${formatDays(balance.totalQuota)} วัน`
                    : 'ยังไม่ตั้งโควต้า'
                  : 'ไม่หักโควต้า'
              }
            />
            <Row label="ยื่นเมื่อ" value={formatDateTimeTh(row.createdAt)} />
            <Row
              label="บันทึกโดย"
              value={
                row.isManualEntry
                  ? `${row.createdBy?.fullName ?? '-'} (กรอกย้อนหลัง)`
                  : (row.createdBy?.fullName ?? '-')
              }
            />
            {row.approvedAt ? (
              <Row
                label={row.status === 'rejected' ? 'ไม่อนุมัติเมื่อ' : 'อนุมัติเมื่อ'}
                value={`${formatDateTimeTh(row.approvedAt)} โดย ${row.approvedBy?.fullName ?? '-'}`}
              />
            ) : null}
          </dl>
        </Card>

        <Card title="เหตุผล" className="md:col-span-2">
          <p className="text-sm whitespace-pre-wrap text-[var(--color-ink-soft)]">
            {row.reason || 'ไม่ได้ระบุเหตุผล'}
          </p>
          {row.rejectReason ? (
            <div className="mt-4 rounded-lg bg-[var(--color-danger-soft)] px-3 py-2.5">
              <p className="text-xs font-semibold text-[var(--color-danger)] mb-1">เหตุผลที่ไม่อนุมัติ</p>
              <p className="text-sm text-[var(--color-danger)]">{row.rejectReason}</p>
            </div>
          ) : null}
        </Card>

        {row.attachments.length > 0 ? (
          <Card title="เอกสารแนบ" className="md:col-span-2">
            <ul className="space-y-2">
              {row.attachments.map((a) => (
                <li key={a.id} className="text-sm">
                  <a href={`/api/documents/${a.id}/download`} className="text-[var(--color-brand)] hover:underline">
                    {a.title}
                  </a>
                  {a.expiresAt ? (
                    <span className="ms-2 text-xs text-[var(--color-ink-muted)]">
                      หมดอายุ {formatDateTh(a.expiresAt)}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-[var(--color-ink-muted)] shrink-0">{label}</dt>
      <dd className="text-end">{value}</dd>
    </div>
  );
}
