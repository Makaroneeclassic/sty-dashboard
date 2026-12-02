import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import CountSheet from './CountSheet';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'นับสต็อก' };

export default async function StockCountDetail({ params }) {
  const session = await getSession();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const count = await prisma.stockCount.findFirst({
    where: { id, companyId: session.companyId },
    include: {
      lines: {
        include: { item: { select: { id: true, sku: true, name: true, unit: true, quantity: true } } },
        orderBy: { updatedAt: 'desc' },
      },
    },
  });
  if (!count) notFound();
  return <CountSheet initial={serialise(count)} canManage={can(session, 'inventory.manage')} />;
}
