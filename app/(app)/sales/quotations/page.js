import { getSession } from '@/lib/session';
import SalesList, { AWAITING_APPROVAL_TAB } from '../SalesList';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ใบเสนอราคา' };

const TABS = [
  { key: AWAITING_APPROVAL_TAB, label: 'รออนุมัติ' },
  { key: 'sent', label: 'ส่งแล้ว' },
  { key: 'accepted', label: 'ลูกค้ายืนยัน' },
  { key: 'converted', label: 'ออกใบแจ้งหนี้ / เปิดบิลแล้ว' },
  { key: 'rejected', label: 'ลูกค้าปฏิเสธ' },
  { key: 'draft', label: 'ร่าง' },
  { key: 'all', label: 'ทั้งหมด' },
];

export default async function QuotationsPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;

  return (
    <SalesList
      session={session}
      group="quotation"
      title="ใบเสนอราคา"
      description="ออกใบเสนอราคาในนามบริษัทใดก็ได้ · ส่งลิงก์ให้ลูกค้าเซ็นรับออนไลน์ · แปลงเป็นใบเสร็จได้ในคลิกเดียว"
      tabs={TABS}
      status={sp?.status ?? 'sent'}
      page={sp?.page}
    />
  );
}
