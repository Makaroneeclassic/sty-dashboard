import { prisma } from '@/lib/db';
import { getSession, companyScope } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { PARTNER_TYPES, PAGE_SIZE, partnerSearchWhere } from '@/lib/shop';
import { partnerTotals } from '@/lib/partner-stats';
import { PageHeader, Stat } from '@/components/ui';
import PartnerBrowser from './PartnerBrowser';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ลูกค้า / ผู้จำหน่าย' };

export default async function PartnersPage({ searchParams }) {
  const session = await getSession();
  const params = await searchParams;
  const q = typeof params.q === 'string' ? params.q : '';
  const type = PARTNER_TYPES[params.type] ? params.type : '';
  const page = Math.max(1, Number(params.page) || 1);
  // ปี ค.ศ. ของยอดซื้อ/ขาย (ว่าง = ทั้งหมด) และการเรียง (total = ยอดมากไปน้อย)
  const y = Number(params.year);
  const year = Number.isInteger(y) && y > 2000 && y < 2200 ? y : null;
  const sort = params.sort === 'total' ? 'total' : 'code';

  const base = { ...companyScope(session, 'partner.view'), isActive: true };
  const where = {
    ...base,
    ...(type ? { type: { in: [type, 'both'] } } : {}),
    ...partnerSearchWhere(q),
  };

  const companyId = session.companyId;
  const [total, byType, salesTotals, purchaseTotals] = await Promise.all([
    prisma.partner.count({ where }),
    prisma.partner.groupBy({ by: ['type'], where: base, _count: { _all: true } }),
    partnerTotals(companyId, 'customer', year),
    partnerTotals(companyId, 'supplier', year),
  ]);
  const count = (t) => byType.find((r) => r.type === t)?._count._all ?? 0;
  const amountOf = (p) => {
    const s = p.type !== 'supplier' ? salesTotals.get(p.id) : null;
    const b = p.type !== 'customer' ? purchaseTotals.get(p.id) : null;
    return { sales: s ?? null, purchases: b ?? null, sortKey: (s?.total ?? 0) + (b?.total ?? 0) };
  };

  // เรียงตามยอด: ต้องจัดอันดับทั้งชุดก่อนแบ่งหน้า (คู่ค้าหลักพันราย อ่าน id ทั้งหมดได้สบาย)
  let pageIds = null;
  if (sort === 'total') {
    const all = await prisma.partner.findMany({ where, select: { id: true, type: true, code: true } });
    all.sort((a, b) => amountOf(b).sortKey - amountOf(a).sortKey || a.code.localeCompare(b.code));
    pageIds = all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((p) => p.id);
  }
  const rows = await prisma.partner.findMany({
    where: pageIds ? { id: { in: pageIds } } : where,
    include: { addresses: { where: { isDefault: true }, select: { addressLine: true, province: true }, take: 1 } },
    orderBy: { code: 'asc' },
    ...(pageIds ? {} : { skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
  });
  const ordered = pageIds ? pageIds.map((id) => rows.find((r) => r.id === id)).filter(Boolean) : rows;
  const partners = ordered.map((p) => ({ ...p, stats: amountOf(p) }));

  // ปีที่มีเอกสาร — ตัวเลือกบนหน้าจอ
  const yearsRows = await prisma.$queryRaw`
    SELECT DISTINCT EXTRACT(YEAR FROM "issueDate")::int AS y FROM sales_documents WHERE "companyId" = ${companyId}::uuid
    UNION SELECT DISTINCT EXTRACT(YEAR FROM "issueDate")::int FROM purchase_documents WHERE "companyId" = ${companyId}::uuid
    ORDER BY 1 DESC`;
  const years = yearsRows.map((r) => r.y);

  return (
    <div className="space-y-5">
      <PageHeader title="ลูกค้า / ผู้จำหน่าย" description="ทะเบียนลูกค้าและผู้จำหน่ายของร้าน" />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-3">
        <Stat label="ลูกค้า" value={(count('customer') + count('both')).toLocaleString('th-TH')} icon="Users" />
        <Stat label="ผู้จำหน่าย" value={(count('supplier') + count('both')).toLocaleString('th-TH')} icon="Truck" tone="violet" />
      </div>

      <PartnerBrowser
        partners={serialise(partners)}
        total={total}
        page={page}
        pageSize={PAGE_SIZE}
        q={q}
        type={type}
        year={year}
        years={years}
        sort={sort}
        canManage={can(session, 'partner.manage')}
      />
    </div>
  );
}
