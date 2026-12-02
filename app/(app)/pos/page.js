import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { canSeeCost } from '@/lib/shop';
import PosTerminal from './PosTerminal';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ขายหน้าร้าน' };

export default async function PosPage() {
  const session = await getSession();
  const company = await prisma.company.findUnique({
    where: { id: session.companyId },
    select: { name: true, vatRegistered: true, vatRate: true, receiptChargesVat: true },
  });

  return (
    <PosTerminal
      company={{
        name: company?.name ?? '',
        vatRegistered: Boolean(company?.vatRegistered),
        vatRate: Number(company?.vatRate ?? 7),
        receiptChargesVat: company?.receiptChargesVat !== false,
      }}
      cashierName={session.name ?? session.email ?? ''}
      canCreatePartner={can(session, 'partner.manage')}
      canRefund={can(session, 'pos.refund')}
      canVoid={can(session, 'sales.void')}
      showCost={canSeeCost(session)}
    />
  );
}
