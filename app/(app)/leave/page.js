import Link from 'next/link';
import { Plus, UserPlus } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { ownerScope } from '@/lib/session';
import { applyCompanyView } from '@/lib/company-filter';
import { can } from '@/lib/rbac';
import { PageHeader, Card, StatusBadge, EmptyState, ColorTag } from '@/components/ui';
import ExportButton from '@/components/ExportButton';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import { canDeleteRecords } from '@/lib/record-delete';
import { formatDateRangeTh, formatDays, formatDateTh, timeAgoTh } from '@/lib/thai';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'วันลา' };

const TABS = [
  { key: 'pending', label: 'รออนุมัติ' },
  { key: 'approved', label: 'อนุมัติแล้ว' },
  { key: 'rejected', label: 'ไม่อนุมัติ' },
  { key: 'all', label: 'ทั้งหมด' },
];

export default async function LeavePage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  const status = sp?.status ?? 'pending';
  const year = new Date().getFullYear();

  // ซ้อนบริษัทที่เลือกบนแถบบน — ไม่กระทบขอบเขต 'own'/'self' เพราะ applyCompanyView
  // เติม companyId ให้เฉพาะคนที่สิทธิ์เป็นระดับ all อยู่แล้ว
  const scope = await applyCompanyView(session, 'leave.view', ownerScope(session, 'leave.view'));
  const isApprover = can(session, 'leave.approve');
  const canDelete = await canDeleteRecords(session);

  const [requests, counts, balances] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: { ...scope, ...(status !== 'all' ? { status } : {}) },
      include: {
        leaveType: { select: { nameTh: true, colorHex: true } },
        employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
        approvedBy: { select: { fullName: true } },
      },
      orderBy: [{ startDate: 'desc' }],
      take: 100,
    }),
    prisma.leaveRequest.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
    session.employeeId
      ? prisma.leaveBalance.findMany({
          where: { employeeId: session.employeeId, year },
          include: { leaveType: true },
          orderBy: { leaveType: { sortOrder: 'asc' } },
        })
      : [],
  ]);

  const countBy = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
  const total = counts.reduce((sum, c) => sum + c._count._all, 0);

  return (
    <div>
      <PageHeader
        title="วันลา"
        description={
          isApprover
            ? 'คิวอนุมัติและประวัติการลาของพนักงานในบริษัท'
            : 'ใบลาของคุณและวันคงเหลือประจำปี'
        }
        actions={
          <>
            <ExportButton type="leave" />
            {can(session, 'leave.manualEntry') ? (
              <Link href="/leave/new?mode=manual" className="btn btn-secondary btn-sm">
                <UserPlus size={15} /> กรอกให้พนักงาน
              </Link>
            ) : null}
            <Link href="/leave/new" className="btn btn-primary btn-sm">
              <Plus size={15} /> ยื่นใบลา
            </Link>
          </>
        }
      />

      {/* วันคงเหลือของฉัน */}
      {balances.length > 0 ? (
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 mb-5">
          {balances.map((b) => (
            <div key={b.id} className="stat">
              <span className="stat-label">
                <ColorTag color={b.leaveType.colorHex}>{b.leaveType.nameTh}</ColorTag>
              </span>
              <span className="stat-value text-xl">
                {b.leaveType.deductsBalance ? formatDays(b.remaining) : '—'}
                {b.leaveType.deductsBalance ? (
                  <span className="text-xs font-medium text-[var(--color-ink-muted)] ms-1">วัน</span>
                ) : null}
              </span>
              <span className="stat-sub">
                {b.leaveType.deductsBalance
                  ? `ใช้ไป ${formatDays(b.used)}/${formatDays(b.totalQuota)}`
                  : 'ไม่หักโควต้า'}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      <Card bodyClass="">
        <div className="flex items-center gap-1 px-3 pt-3 border-b border-[var(--color-line)] overflow-x-auto">
          {TABS.map((tab) => {
            const active = status === tab.key;
            const n = tab.key === 'all' ? total : (countBy[tab.key] ?? 0);
            return (
              <Link
                key={tab.key}
                href={`/leave?status=${tab.key}`}
                className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px whitespace-nowrap transition-colors ${
                  active
                    ? 'border-[var(--color-brand)] text-[var(--color-brand)]'
                    : 'border-transparent text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'
                }`}
              >
                {tab.label}
                <span className="ms-1.5 text-xs text-[var(--color-ink-muted)] tnum">{n}</span>
              </Link>
            );
          })}
        </div>

        {requests.length === 0 ? (
          <EmptyState
            icon="CalendarOff"
            title="ยังไม่มีรายการในสถานะนี้"
            description="เมื่อมีการยื่นใบลา รายการจะแสดงที่นี่พร้อมปุ่มอนุมัติ"
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {isApprover ? <th>พนักงาน</th> : null}
                  <th>ประเภท</th>
                  <th>ช่วงวันที่</th>
                  <th className="num">จำนวน</th>
                  <th>เหตุผล</th>
                  <th>สถานะ</th>
                  <th>ยื่นเมื่อ</th>
                  {canDelete ? <th style={{ width: '2.5rem' }} /> : null}
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => {
                  const who =
                    r.employee?.nickname ||
                    `${r.employee?.firstName ?? ''} ${r.employee?.lastName ?? ''}`.trim();
                  return (
                    <tr key={r.id} className="cursor-pointer">
                      {isApprover ? (
                        <td>
                          <Link href={`/leave/${r.id}`} className="block">
                            <span className="font-medium">{who}</span>
                            <span className="block text-xs text-[var(--color-ink-muted)]">
                              {r.employee?.employeeCode}
                            </span>
                          </Link>
                        </td>
                      ) : null}
                      <td>
                        <Link href={`/leave/${r.id}`} className="block">
                          <ColorTag color={r.leaveType?.colorHex}>{r.leaveType?.nameTh}</ColorTag>
                          {r.isManualEntry ? (
                            <span className="ms-1 badge badge-neutral">กรอกย้อนหลัง</span>
                          ) : null}
                        </Link>
                      </td>
                      <td>
                        <Link href={`/leave/${r.id}`} className="block whitespace-nowrap">
                          {formatDateRangeTh(r.startDate, r.endDate)}
                        </Link>
                      </td>
                      <td className="num tnum">{formatDays(r.totalDays)} วัน</td>
                      <td className="max-w-64">
                        <span className="block truncate text-[var(--color-ink-soft)]">
                          {r.reason || '-'}
                        </span>
                      </td>
                      <td>
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="text-xs text-[var(--color-ink-muted)] whitespace-nowrap">
                        {timeAgoTh(r.createdAt)}
                        {r.approvedBy ? (
                          <span className="block">โดย {r.approvedBy.fullName}</span>
                        ) : null}
                      </td>
                      {canDelete ? (
                        <td className="text-end">
                          <DeleteRecordButton type="leave_request" id={r.id} name="ใบลานี้" />
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="mt-3 text-xs text-[var(--color-ink-muted)]">
        จำนวนวันลาคำนวณเฉพาะวันทำการ ไม่นับเสาร์-อาทิตย์และวันหยุดบริษัทตามที่ตั้งไว้ในหน้า
        <Link href="/holidays" className="text-[var(--color-brand)] mx-1">
          วันหยุดประจำปี
        </Link>
        (ข้อมูล ณ ปี {formatDateTh(new Date())})
      </p>
    </div>
  );
}
