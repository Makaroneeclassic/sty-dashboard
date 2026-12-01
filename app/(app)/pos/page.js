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
    select: { name: true, posLive: true, vatRegistered: true, vatRate: true, docNumberStyle: true },
  });

  return (
    <PosTerminal
      company={{
        name: company?.name ?? '',
        posLive: Boolean(company?.posLive),
        vatRegistered: Boolean(company?.vatRegistered),
        vatRate: Number(company?.vatRate ?? 7),
        promaxxNumbers: company?.docNumberStyle === 'promaxx',
      }}
      cashierName={session.name ?? session.email ?? ''}
      canToggleLive={can(session, 'company.profile.edit')}
      canCreatePartner={can(session, 'partner.manage')}
      showCost={canSeeCost(session)}
    />
  );
}
