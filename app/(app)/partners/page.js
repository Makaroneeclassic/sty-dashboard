import { prisma } from '@/lib/db';
import { getSession, companyScope } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { PARTNER_TYPES, PAGE_SIZE, partnerSearchWhere } from '@/lib/shop';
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

  const base = { ...companyScope(session, 'partner.view'), isActive: true };
  const where = {
    ...base,
    ...(type ? { type: { in: [type, 'both'] } } : {}),
    ...partnerSearchWhere(q),
  };

  const [partners, total, byType] = await Promise.all([
    prisma.partner.findMany({
      where,
      include: { addresses: { where: { isDefault: true }, select: { addressLine: true, province: true }, take: 1 } },
      orderBy: { code: 'asc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.partner.count({ where }),
    prisma.partner.groupBy({ by: ['type'], where: base, _count: { _all: true } }),
  ]);
  const count = (t) => byType.find((r) => r.type === t)?._count._all ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader title="ลูกค้า / ผู้จำหน่าย" description="ทะเบียนคู่ค้าของร้าน — ข้อมูลซิงค์จาก ProMaxx" />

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
        canManage={can(session, 'partner.manage')}
      />
    </div>
  );
}
