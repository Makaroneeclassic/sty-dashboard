import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { scopeOf } from '@/lib/rbac';
import { viewingCompanyId } from '@/lib/company-filter';
import { PageHeader } from '@/components/ui';
import ProfileForm from '../ProfileForm';
import { businessLineOptions } from '../data';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'เพิ่มหัวข้อคอนเทนต์อัตโนมัติ' };

export default async function NewContentTopicPage() {
  const session = await getSession();
  const lines = businessLineOptions();
  // ไม่ต้องเลือกบริษัท — หัวข้อใหม่อยู่ในบริษัทที่กำลังดูอยู่ (หรือบริษัทของผู้ใช้)
  const companyId = (scopeOf(session, 'content.ai') === 'all' ? await viewingCompanyId(session, 'content.ai') : null) ?? session.companyId;
  const count = await prisma.contentProfile.count({
    where: { isActive: true, ...(scopeOf(session, 'content.ai') === 'all' ? {} : { companyId: session.companyId }) },
  });
  return (
    <div>
      <PageHeader title="เพิ่มหัวข้อคอนเทนต์อัตโนมัติ" description="กรอกข้อมูลธุรกิจครั้งเดียว — AI ใช้ข้อมูลนี้เลือกเทรนด์และเขียนไอเดียคลิปทุกครั้ง" />
      <ProfileForm profile={null} companyId={companyId} lines={lines} defaultName={`หัวข้อ ${count + 1}`} />
    </div>
  );
}
