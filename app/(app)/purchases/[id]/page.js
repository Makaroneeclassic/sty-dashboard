import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import PurchaseDetail from './PurchaseDetail';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'เอกสารรับสินค้า' };

export default async function PurchaseDetailPage({ params }) {
  const session = await getSession();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const doc = await prisma.purchaseDocument.findFirst({
    where: { id, companyId: session.companyId },
    include: {
      items: { orderBy: { sortOrder: 'asc' }, include: { item: { select: { sku: true } } } },
      payments: { orderBy: { paidAt: 'asc' } },
    },
  });
  if (!doc) notFound();
  return <PurchaseDetail doc={serialise(doc)} canManage={can(session, 'receiving.manage')} canPay={can(session, 'payable.pay')} />;
}
