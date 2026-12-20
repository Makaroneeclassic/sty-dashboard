import Link from 'next/link';
import { listBusinessLines } from '@/lib/business/registry';
import { prisma } from '@/lib/db';
import { getSession, ownerScope } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { PageHeader, Stat, StatusBadge, EmptyState, Card } from '@/components/ui';
import { formatBaht, formatDateTh, timeAgoTh } from '@/lib/thai';
import { PURCHASE_STATUS_LABEL, PURCHASE_STATUS_TONE, PRIORITY_LABEL, PRIORITY_TONE, withOwnRequests, hideOthersDrafts, purchaseCategoryLabel, paymentDueState } from '@/lib/purchase';
import { resolveRequesterId } from '@/lib/purchase-input';
import { resolveCompanyFilter, viewingCompanyId } from '@/lib/company-filter';
import CompanyFilter from '@/components/CompanyFilter';
import ExportButton from '@/components/ExportButton';
import PurchaseCreate from './PurchaseCreate';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ใบขอซื้อ (PR)' };

const TABS = [
  // ร่างเห็นเฉพาะของตัวเอง (hideOthersDrafts) — แท็บนี้จึงเป็น "ร่างของฉัน" เสมอ
  { key: 'draft', label: 'ร่างของฉัน' },
  { key: 'pending', label: 'รออนุมัติ' },
  { key: 'approved', label: 'อนุมัติแล้ว' },
  { key: 'ordered', label: 'สั่งซื้อแล้ว' },
  { key: 'rejected', label: 'ไม่อนุมัติ' },
  { key: 'all', label: 'ทั้งหมด' },
];

export default async function PurchasePage({ searchParams }) {
  const session = await getSession();
  // สายธุรกิจที่เปิดใช้งาน — ตัวเลือก "เป็นต้นทุนของธุรกิจ" ในฟอร์ม (บวกออฟฟิศเสมอ)
  const costLines = (await listBusinessLines().catch(() => [])).map((l) => l.slug);
  const sp = await searchParams;
  const status = sp?.status ?? 'pending';

  const filter = await resolveCompanyFilter(session, 'purchase.view', sp);
  // อ่านรหัสพนักงานซ้ำจากฐานข้อมูล — บัญชีที่เพิ่งผูกกับพนักงานหลังล็อกอินจะได้เห็นร่างของตัวเอง
  const viewer = { ...session, employeeId: await resolveRequesterId(session) };
  // ซ้อนด้วย AND เพราะทั้งขอบเขตสิทธิ์และตัวกรองร่างต่างก็ใช้ OR ของตัวเอง
  const scope = {
    AND: [withOwnRequests(ownerScope(session, 'purchase.view', 'requesterId'), viewer), hideOthersDrafts(viewer)],
    ...filter.where,
    deletedAt: null,
  };
  const isApprover = can(session, 'purchase.approve');

  const [requests, counts, companies] = await Promise.all([
    prisma.purchaseRequest.findMany({
      where: { ...scope, ...(status !== 'all' ? { status } : {}) },
      include: {
        requester: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
        department: { select: { name: true } },
        approvedBy: { select: { fullName: true } },
        items: { select: { id: true } },
        company: { select: { id: true, code: true, colorHex: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
    }),
    prisma.purchaseRequest.groupBy({
      by: ['status'],
      where: scope,
      _count: { _all: true },
      _sum: { totalAmount: true },
    }),
    // บริษัทในเครือที่ขอซื้อในนามได้ — ฟอร์มใช้ VAT ของบริษัทที่เลือก
    prisma.company.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true, colorHex: true, vatRegistered: true, vatRate: true },
      orderBy: { code: 'asc' },
    }),
  ]);
  // ตั้งต้นเป็นบริษัทที่เลือกไว้บนแถบบนสุด ถ้าไม่ได้เลือก = บริษัทของผู้ขอ
  const viewing = await viewingCompanyId(session, 'purchase.view');
  const defaultCompanyId = companies.some((c) => c.id === viewing) ? viewing : session.companyId;

  const countBy = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
  const sumOf = (s) => Number(counts.find((c) => c.status === s)?._sum.totalAmount ?? 0);
  const total = counts.reduce((s, c) => s + c._count._all, 0);

  return (
    <div>
      <PageHeader
        title="ใบขอซื้อ (Purchase Requisition)"
        description={
          isApprover
            ? 'อนุมัติ ปฏิเสธ หรือยกเลิกการอนุมัติได้ — ทุกครั้งต้องระบุเหตุผลและถูกบันทึกในประวัติ'
            : 'ยื่นขอซื้อของที่จำเป็นต่องาน แล้วติดตามสถานะการอนุมัติ'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <CompanyFilter companies={serialise(filter.companies)} value={filter.companyId} />
            <ExportButton type="purchase" />
          </div>
        }
      />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4 mb-5">
        <Stat
          label="รออนุมัติ"
          value={countBy.pending ?? 0}
          sub={formatBaht(sumOf('pending'), { decimals: 0 })}
          icon="Clock"
          tone={(countBy.pending ?? 0) > 0 ? 'warn' : 'ok'}
        />
        <Stat label="อนุมัติแล้ว" value={countBy.approved ?? 0} sub={formatBaht(sumOf('approved'), { decimals: 0 })} icon="CircleCheck" tone="ok" />
        <Stat label="สั่งซื้อแล้ว" value={countBy.ordered ?? 0} sub={formatBaht(sumOf('ordered'), { decimals: 0 })} icon="Truck" tone="brand" />
        <Stat label="ไม่อนุมัติ" value={countBy.rejected ?? 0} sub={formatBaht(sumOf('rejected'), { decimals: 0 })} icon="CircleX" tone="danger" />
      </div>

      <PurchaseCreate
        companies={serialise(companies)}
        defaultCompanyId={defaultCompanyId}
        costLines={costLines}
        canApprove={isApprover}
      />

      <Card bodyClass="" className="mt-4">
        <div className="flex items-center gap-1 px-3 pt-3 border-b border-[var(--color-line)] overflow-x-auto">
          {TABS.map((tab) => {
            const active = status === tab.key;
            const n = tab.key === 'all' ? total : (countBy[tab.key] ?? 0);
            return (
              <Link
                key={tab.key}
                // พาบริษัทที่เลือกไว้ไปกับแท็บด้วย ไม่งั้นสลับแท็บทีเดียวหลุดกลับไปทุกบริษัท
                href={`/purchase?status=${tab.key}${filter.companyId ? `&company=${filter.companyId}` : ''}`}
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
            icon="ShoppingCart"
            title="ยังไม่มีใบขอซื้อในสถานะนี้"
            description="กดปุ่ม “สร้างใบขอซื้อ” ด้านบนเพื่อยื่นใบแรก"
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>เลขที่</th>
                  {isApprover ? <th>ผู้ขอ</th> : null}
                  <th>รายการ</th>
                  <th>ความเร่งด่วน</th>
                  <th className="num">รายการ</th>
                  <th className="num">มูลค่ารวม</th>
                  <th>ต้องการภายใน</th>
                  <th>สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => {
                  const who =
                    r.requester?.nickname ||
                    `${r.requester?.firstName ?? ''} ${r.requester?.lastName ?? ''}`.trim();
                  return (
                    <tr key={r.id}>
                      <td className="tnum">
                        <Link href={`/purchase/${r.id}`} className="text-[var(--color-brand)] font-medium">
                          {r.prNumber}
                        </Link>
                        <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">
                          {timeAgoTh(r.createdAt)}
                          {/* ขอในนามบริษัทไหน — ในเครือมีหลายบริษัท ใบที่ขอข้ามบริษัทต้องดูออกจากรายการ */}
                          {r.company ? (
                            <span className="ms-1.5 inline-flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full" style={{ background: r.company.colorHex ?? '#94A3B8' }} />
                              {r.company.code}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      {isApprover ? (
                        <td>
                          <span>{who}</span>
                          <span className="block text-xs text-[var(--color-ink-muted)]">
                            {r.department?.name ?? r.requester?.employeeCode}
                          </span>
                        </td>
                      ) : null}
                      <td className="max-w-72">
                        <Link href={`/purchase/${r.id}`} className="block truncate font-medium">
                          {r.title}
                        </Link>
                        <span className="block truncate text-xs text-[var(--color-ink-muted)]">
                          {[r.category ? purchaseCategoryLabel(r.category) : null, r.justification || null]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                        {(() => {
                          const due = paymentDueState(r);
                          return due && due.days <= 3 ? (
                            <span className={`badge ${due.tone} text-[0.625rem] py-0 mt-0.5`}>{due.label}</span>
                          ) : null;
                        })()}
                      </td>
                      <td>
                        <span className={`badge ${PRIORITY_TONE[r.priority]}`}>{PRIORITY_LABEL[r.priority]}</span>
                      </td>
                      <td className="num tnum">{r.items.length}</td>
                      <td className="num tnum font-medium">{formatBaht(r.totalAmount)}</td>
                      <td className="whitespace-nowrap">{r.neededBy ? formatDateTh(r.neededBy) : '-'}</td>
                      <td>
                        <StatusBadge status={PURCHASE_STATUS_TONE[r.status]} label={PURCHASE_STATUS_LABEL[r.status]} />
                        {r.approvedBy ? (
                          <span className="block text-[0.6875rem] text-[var(--color-ink-muted)] mt-0.5">
                            โดย {r.approvedBy.fullName}
                          </span>
                        ) : null}
                      </td>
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
