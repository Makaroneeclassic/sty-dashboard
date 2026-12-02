import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { PageHeader } from '@/components/ui';
import StockCountList from './StockCountList';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'นับสต็อก' };

export default async function StockCountPage() {
  const session = await getSession();
  const counts = await prisma.stockCount.findMany({
    where: { companyId: session.companyId },
    include: { _count: { select: { lines: true } } },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return (
    <div className="space-y-5">
      <PageHeader
        title="นับสต็อก"
        description="เปิดรอบนับ ช่วยกันยิงบาร์โค้ดได้หลายเครื่อง แล้วบันทึกยอดเข้าคลังครั้งเดียว — ใช้ทั้งนับยอดยกมาและนับตรวจประจำงวด"
      />
      <StockCountList counts={serialise(counts)} canManage={can(session, 'inventory.manage')} />
    </div>
  );
}
