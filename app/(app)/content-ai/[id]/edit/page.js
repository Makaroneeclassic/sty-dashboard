import { getSession } from '@/lib/session';
import { serialise } from '@/lib/json';
import { publicProfile } from '@/lib/content-ai-telegram';
import { PageHeader } from '@/components/ui';
import ProfileForm from '../../ProfileForm';
import { businessLineOptions, loadProfile } from '../../data';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ตั้งค่าหัวข้อคอนเทนต์' };

export default async function EditContentTopicPage({ params }) {
  const session = await getSession();
  const { id } = await params;
  const profile = await loadProfile(session, id);
  const lines = businessLineOptions();
  return (
    <div>
      <PageHeader title={`ตั้งค่า · ${profile.businessName}`} description="แก้ข้อมูลธุรกิจ กลุ่มเป้าหมาย และประเภทคอนเทนต์ — มีผลกับรายงานครั้งถัดไป" />
      <ProfileForm profile={serialise(publicProfile(profile))} lines={lines} />
    </div>
  );
}
