import { redirect } from 'next/navigation';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { canUploadVideo } from '@/lib/rbac';
import { storageMode } from '@/lib/storage';
import { PageHeader } from '@/components/ui';
import { serialise } from '@/lib/json';
import UploadForm from './UploadForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'อัปโหลดวิดีโอ' };

export default async function UploadVideoPage() {
  const session = await getSession();
  if (!canUploadVideo(session)) redirect('/videos');

  const [projects, editors] = await Promise.all([
    prisma.marketingProject.findMany({
      where: { companyId: session.companyId, status: { in: ['active', 'draft'] } },
      select: { id: true, name: true, clientName: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.employee.findMany({
      where: { companyId: session.companyId, isActive: true, department: { isVideoTeam: true } },
      select: { id: true, firstName: true, lastName: true, nickname: true },
      orderBy: { employeeCode: 'asc' },
    }),
  ]);

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="อัปโหลดวิดีโอ"
        description="รองรับไฟล์ขนาดใหญ่ ระบบจะอ่านความยาวและความละเอียดจากไฟล์ให้อัตโนมัติ"
      />
      <UploadForm
        mode={storageMode()}
        projects={serialise(projects)}
        editors={serialise(editors)}
        defaultEditorId={session.employeeId ?? ''}
      />
    </div>
  );
}
