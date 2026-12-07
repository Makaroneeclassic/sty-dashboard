import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can, scopeOf } from '@/lib/rbac';
import { resolveDownloadUrl } from '@/lib/storage';
import { serialise } from '@/lib/json';
import { PageHeader } from '@/components/ui';
import ClaimBoard from './ClaimBoard';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'แจ้งเคลมสินค้า' };

/**
 * เรื่องเคลมที่ลูกค้าแจ้งผ่าน QR บนใบเสร็จ — ทุกเรื่องเข้ามาที่นี่เสมอ ไม่ว่าจะผูก LINE ไว้หรือไม่
 */
export default async function WarrantyClaimsPage({ searchParams }) {
  const session = await getSession();
  if (!can(session, 'sales.view') && !can(session, 'pos.sell')) notFound();
  const { open } = await searchParams;

  const allCompanies = scopeOf(session, 'sales.view') === 'all' || scopeOf(session, 'pos.sell') === 'all';
  const claims = await prisma.warrantyClaim.findMany({
    where: allCompanies ? {} : { companyId: session.companyId },
    include: {
      document: { select: { id: true, docNumber: true, issueDate: true, customerName: true, items: { select: { name: true }, orderBy: { sortOrder: 'asc' } } } },
    },
    orderBy: [{ createdAt: 'desc' }],
    take: 300,
  });

  const rows = claims.map((c) => ({
    ...c,
    photos: (Array.isArray(c.photos) ? c.photos : []).map((p) => ({ name: p.name, url: resolveDownloadUrl(p.key) })),
  }));

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="แจ้งเคลมสินค้า"
        description="เรื่องที่ลูกค้าแจ้งจากการสแกน QR บนใบเสร็จ — อัปเดตสถานะเพื่อให้ลูกค้าเห็นความคืบหน้าในหน้าใบรับประกัน"
      />
      <ClaimBoard initialClaims={serialise(rows)} openId={open ?? null} canOpenSales={can(session, 'sales.view')} />
    </div>
  );
}
