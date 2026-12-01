import { PageHeader } from '@/components/ui';
import LabelStudio from './LabelStudio';

export const metadata = { title: 'พิมพ์ฉลากบาร์โค้ด' };

export default async function LabelsPage({ searchParams }) {
  const params = await searchParams;
  const add = typeof params.add === 'string' ? params.add : '';
  return (
    <div className="space-y-5">
      <PageHeader
        title="พิมพ์ฉลากบาร์โค้ด"
        description="ยิงหรือค้นสินค้าเข้าคิว กำหนดจำนวนดวง แล้วพิมพ์ออกเครื่อง TSC — ตั้งขนาดสติ๊กเกอร์ได้ตามม้วนที่ใช้"
      />
      <LabelStudio initialAddId={add} />
    </div>
  );
}
