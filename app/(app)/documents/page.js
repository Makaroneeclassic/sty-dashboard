import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { storageMode } from '@/lib/storage';
import { PageHeader } from '@/components/ui';
import DriveWorkspace from './DriveWorkspace';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'เอกสาร' };

export default async function DocumentsPage() {
  const session = await getSession();
  const isAdmin = can(session, 'document.manage');

  return (
    <div className="space-y-5">
      <PageHeader
        title="เอกสาร"
        description={
          isAdmin
            ? 'ไดรฟ์ส่วนตัวของคุณ — ไฟล์เป็นส่วนตัวจนกว่าจะกดแชร์ · คุณเปิดดูไดรฟ์ของทุกคนได้ที่มุมมอง “ไดรฟ์ทุกคน”'
            : 'ไดรฟ์ส่วนตัวของคุณ — ไฟล์ที่อัปโหลดเห็นได้คนเดียว จนกว่าจะแชร์ให้เพื่อนร่วมงานหรือสร้างลิงก์'
        }
      />

      <DriveWorkspace isAdmin={isAdmin} />

      <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
        ไฟล์เก็บบน{' '}
        {storageMode() === 'r2' ? 'Cloudflare R2 ผ่าน Presigned URL' : 'ดิสก์ในเครื่อง (โหมดพัฒนา)'} ·
        ลิงก์สาธารณะเก็บเฉพาะค่าที่เข้ารหัสไว้ในฐานข้อมูล ลิงก์ตัวจริงแสดงครั้งเดียวตอนสร้าง ·
        การลบเป็นการซ่อนไฟล์ ไม่ได้ลบออกจากที่เก็บทันที
      </p>
    </div>
  );
}
