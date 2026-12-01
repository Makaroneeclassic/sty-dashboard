import { getSession } from '@/lib/session';
import SalesList from '../SalesList';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ใบเสร็จ / ใบกำกับภาษี' };

const TABS = [
  { key: 'sent', label: 'รอชำระ' },
  { key: 'partial', label: 'ชำระบางส่วน' },
  { key: 'paid', label: 'ชำระครบแล้ว' },
  { key: 'cancelled', label: 'ยกเลิก' },
  { key: 'all', label: 'ทั้งหมด' },
];

export default async function InvoicesPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;

  return (
    <SalesList
      session={session}
      group="billing"
      title="ใบเสร็จรับเงิน / ใบกำกับภาษี"
      description="บริษัทที่จดทะเบียน VAT ออกใบกำกับภาษีได้ · บริษัทที่ไม่ได้จดจะออกเป็นใบเสร็จรับเงินธรรมดา — ตั้งค่าได้ที่หน้าข้อมูลบริษัท"
      tabs={TABS}
      status={sp?.status ?? 'all'}
      page={sp?.page}
    />
  );
}
