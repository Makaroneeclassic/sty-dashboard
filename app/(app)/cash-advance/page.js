import Link from 'next/link';
import { listBusinessLines } from '@/lib/business/registry';
import { TriangleAlert } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession, ownerScope } from '@/lib/session';
import { can } from '@/lib/rbac';
import { PageHeader, Card, Stat, StatusBadge, EmptyState } from '@/components/ui';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import { canDeleteRecords } from '@/lib/record-delete';
import { formatBaht, formatDateTh } from '@/lib/thai';
import { ADVANCE_STATUS, clearingStatus, reconcile } from '@/lib/advance';
import { resolveCompanyFilter, withOwnRecords, viewingCompanyId } from '@/lib/company-filter';
import { serialise } from '@/lib/json';
import CompanyFilter from '@/components/CompanyFilter';
import ExportButton from '@/components/ExportButton';
import AdvanceCreate from './AdvanceCreate';
import ReminderButton from './ReminderButton';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'เงินทดรองจ่าย' };

export default async function CashAdvancePage({ searchParams }) {
  const session = await getSession();
  // สายธุรกิจที่เปิดใช้งาน — ตัวเลือก "เป็นต้นทุนของธุรกิจ" ในฟอร์ม (บวกออฟฟิศเสมอ)
  const costLines = (await listBusinessLines().catch(() => [])).map((l) => l.slug);
  const canDelete = await canDeleteRecords(session);
  const filter = await resolveCompanyFilter(session, 'advance.view', await searchParams);
  const scope = { ...withOwnRecords(ownerScope(session, 'advance.view', 'requesterId'), session, 'requesterId'), ...filter.where };
  // บริษัทในเครือที่ขอในนามได้ — ตั้งต้นเป็นบริษัทที่เลือกไว้บนแถบบนสุด ไม่ได้เลือก = บริษัทของผู้ขอ
  const pickable = await prisma.company.findMany({
    where: { isActive: true },
    select: { id: true, code: true, name: true, vatRegistered: true },
    orderBy: { code: 'asc' },
  });
  const viewing = await viewingCompanyId(session, 'advance.view');
  const defaultCompanyId = pickable.some((c) => c.id === viewing) ? viewing : session.companyId;

  const isApprover = can(session, 'advance.approve');

  const [rows, groups, company] = await Promise.all([
    prisma.cashAdvance.findMany({
      where: scope,
      include: {
        requester: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
        _count: { select: { items: true } },
        company: { select: { code: true, colorHex: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    prisma.cashAdvance.groupBy({
      by: ['status'],
      where: scope,
      _sum: { requestedAmount: true },
      _count: { _all: true },
    }),
    prisma.company.findUnique({
      where: { id: session.companyId },
      select: { advanceClearingDays: true },
    }),
  ]);

  const advances = rows.map((a) => ({ ...a, clearing: clearingStatus(a) }));
  const overdue = advances.filter((a) => a.clearing?.overdue);

  const sumOf = (...statuses) =>
    groups
      .filter((g) => statuses.includes(g.status))
      .reduce((s, g) => s + Number(g._sum.requestedAmount ?? 0), 0);
  const countOf = (...statuses) =>
    groups.filter((g) => statuses.includes(g.status)).reduce((s, g) => s + g._count._all, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title="เงินทดรองจ่าย"
        description="ขอเบิกเงินไปใช้ก่อน แล้วนำบิลมาเคลียร์ยอด — ไม่ต้องเปิดใบขอซื้อ"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <CompanyFilter companies={serialise(filter.companies)} value={filter.companyId} />
            <ExportButton type="advances" />
            {isApprover ? <ReminderButton /> : null}
            <AdvanceCreate clearingDays={company?.advanceClearingDays ?? 7} costLines={costLines} companies={serialise(pickable)} defaultCompanyId={defaultCompanyId} />
          </div>
        }
      />

      {overdue.length > 0 ? (
        <div className="flex items-start gap-3 rounded-lg border border-[var(--color-danger)] bg-[var(--color-danger-soft,transparent)] px-4 py-3">
          <TriangleAlert size={18} className="text-[var(--color-danger)] shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-semibold">
              มี {overdue.length} รายการที่เลยกำหนดเคลียร์บิลแล้ว
            </p>
            <p className="text-[var(--color-ink-soft)]">
              {overdue
                .slice(0, 3)
                .map((a) => `${a.requestNo} (${a.clearing.label})`)
                .join(' · ')}
              {overdue.length > 3 ? ` และอีก ${overdue.length - 3} รายการ` : ''}
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat
          label="รออนุมัติ / รอโอนเงิน"
          value={formatBaht(sumOf('pending_advance_approval', 'pending_payment'), { decimals: 0 })}
          sub={`${countOf('pending_advance_approval', 'pending_payment')} รายการ`}
          icon="Clock"
          tone="warn"
        />
        <Stat
          label="รอเคลียร์บิล"
          value={formatBaht(sumOf('advance_paid'), { decimals: 0 })}
          sub={`${countOf('advance_paid')} รายการ`}
          icon="HandCoins"
          tone="brand"
        />
        {/* นับสถานะฝั่งใช้เกินวงเงินเข้ามาด้วย — ไม่งั้นใบที่รออนุมัติส่วนเกินและ
            รอโอนคืนพนักงานจะหายไปจากการ์ดสรุปทั้งที่ยังค้างอยู่ */}
        <Stat
          label="รอตรวจ / รอส่วนต่าง"
          value={formatBaht(
            sumOf(
              'pending_clearing_approval',
              'pending_excess_approval',
              'pending_reconcile',
              'pending_refund_verify',
              'pending_reimbursement'
            ),
            { decimals: 0 }
          )}
          sub={`${countOf(
            'pending_clearing_approval',
            'pending_excess_approval',
            'pending_reconcile',
            'pending_refund_verify',
            'pending_reimbursement'
          )} รายการ`}
          icon="Scale"
          tone="warn"
        />
        <Stat
          label="เลยกำหนดเคลียร์"
          value={overdue.length}
          sub={overdue.length > 0 ? 'ต้องติดตาม' : 'ไม่มีค้าง'}
          icon="TriangleAlert"
          tone={overdue.length > 0 ? 'danger' : 'ok'}
        />
      </div>

      <Card title={`รายการเงินทดรองจ่าย (${advances.length})`} bodyClass="">
        {advances.length === 0 ? (
          <EmptyState
            icon="HandCoins"
            title="ยังไม่มีรายการเงินทดรองจ่าย"
            description="กดปุ่ม ขอเบิกเงินทดรอง ด้านบนเพื่อเริ่มรายการแรก"
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>เลขที่</th>
                  <th>ผู้เบิก</th>
                  <th>วัตถุประสงค์</th>
                  <th className="num">ยอดที่เบิก</th>
                  <th className="num">ใช้จริง</th>
                  <th className="num">ส่วนต่าง</th>
                  <th>กำหนดเคลียร์</th>
                  <th>สถานะ</th>
                  {canDelete ? <th style={{ width: '2.5rem' }} /> : null}
                </tr>
              </thead>
              <tbody>
                {advances.map((a) => {
                  const r = reconcile(a);
                  const cleared = a.status !== 'draft' && Number(a.spentAmount) > 0;
                  return (
                    <tr key={a.id}>
                      <td className="tnum">
                        <Link
                          href={`/cash-advance/${a.id}`}
                          className="text-[var(--color-brand)] font-medium"
                        >
                          {a.requestNo}
                        </Link>
                        {a.company ? (
                          <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">
                            <span className="inline-block w-1.5 h-1.5 rounded-full me-1" style={{ background: a.company.colorHex ?? '#94A3B8' }} />
                            {a.company.code}
                          </span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap">
                        {a.requester?.nickname || `${a.requester?.firstName} ${a.requester?.lastName}`}
                      </td>
                      <td className="max-w-64">
                        <span className="block truncate">{a.purpose}</span>
                        {a._count.items > 0 ? (
                          <span className="text-xs text-[var(--color-ink-muted)]">
                            {a._count.items} บิล
                          </span>
                        ) : null}
                      </td>
                      <td className="num tnum font-medium">{formatBaht(a.requestedAmount)}</td>
                      <td className="num tnum">{cleared ? formatBaht(a.spentAmount) : '-'}</td>
                      <td className="num tnum">
                        {cleared && r.kind !== 'match' ? (
                          <span
                            className={
                              r.kind === 'refund'
                                ? 'text-[var(--color-warn)]'
                                : 'text-[var(--color-danger)]'
                            }
                          >
                            {r.kind === 'refund' ? '+' : '-'}
                            {formatBaht(Math.abs(r.difference), { symbol: false })}
                          </span>
                        ) : cleared ? (
                          <span className="text-[var(--color-ok)]">ตรงพอดี</span>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="whitespace-nowrap text-xs">
                        {a.clearingDueAt ? (
                          <>
                            {formatDateTh(a.clearingDueAt)}
                            {a.clearing ? (
                              <span
                                className={`block ${
                                  a.clearing.overdue
                                    ? 'text-[var(--color-danger)] font-semibold'
                                    : 'text-[var(--color-ink-muted)]'
                                }`}
                              >
                                {a.clearing.label}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td>
                        <StatusBadge
                          status={ADVANCE_STATUS[a.status]?.tone ?? 'draft'}
                          label={ADVANCE_STATUS[a.status]?.short ?? a.status}
                        />
                      </td>
                      {canDelete ? (
                        <td className="text-end">
                          <DeleteRecordButton type="cash_advance" id={a.id} name="รายการนี้" />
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
    </div>
  );
}
