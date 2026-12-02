import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { PageHeader } from '@/components/ui';
import ReceiveForm from './ReceiveForm';

export const metadata = { title: 'รับสินค้า' };

export default async function NewPurchasePage() {
  const session = await getSession();
  const company = await prisma.company.findUnique({ where: { id: session.companyId }, select: { vatRegistered: true, vatRate: true } });
  return (
    <div className="space-y-5">
      <PageHeader title="รับสินค้าจากผู้จำหน่าย" description="ยิงบาร์โค้ดหรือค้นสินค้าตามบิลผู้จำหน่าย — บันทึกแล้วสต็อกเข้าและต้นทุนเฉลี่ยคิดใหม่ทันที" />
      <ReceiveForm vatRegistered={Boolean(company?.vatRegistered)} vatRate={Number(company?.vatRate ?? 7)} />
    </div>
  );
}
