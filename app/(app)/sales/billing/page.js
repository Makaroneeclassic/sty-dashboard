import { getSession } from '@/lib/session';
import SalesList, { AWAITING_APPROVAL_TAB } from '../SalesList';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ใบแจ้งหนี้' };

const TABS = [
  { key: AWAITING_APPROVAL_TAB, label: 'รออนุมัติ' },
  { key: 'sent', label: 'รอชำระ' },
  { key: 'partial', label: 'ชำระบางส่วน' },
  { key: 'paid', label: 'ชำระครบแล้ว' },
  { key: 'converted', label: 'ออกใบเสร็จแล้ว' },
  { key: 'cancelled', label: 'ยกเลิก' },
  { key: 'all', label: 'ทั้งหมด' },
];

/**
 * ใบแจ้งหนี้ — ใบเสนอราคา → ใบแจ้งหนี้ → ใบเสร็จ (เปิดบิลที่ POS ตัดสต็อกตอนนั้น)
 * รวมบิลขายเชื่อที่ออกจาก POS ด้วย เพราะเป็นลูกหนี้ชุดเดียวกันที่ต้องตามเก็บ
 */
export default async function BillingNotesPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;

  return (
    <SalesList
      session={session}
      group="invoice"
      title="ใบแจ้งหนี้"
      description="ออกจากใบเสนอราคาที่ลูกค้ายืนยันแล้ว หรือสร้างใหม่ · ต้องอนุมัติก่อนส่งลูกค้า · รับเงินแล้วกด “เปิดบิลใน POS” เพื่อออกใบเสร็จและตัดสต็อก"
      tabs={TABS}
      status={sp?.status ?? 'all'}
      page={sp?.page}
    />
  );
}
