import Link from 'next/link';
import { notFound } from 'next/navigation';
import { isUuid } from '@/lib/json';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession, ownsEmployee, crossCompany } from '@/lib/session';
import { can } from '@/lib/rbac';
import { Card, StatusBadge, EmptyState, Stat } from '@/components/ui';
import { formatCompact, formatDuration, formatFileSize, formatDateTh, formatDateTimeTh } from '@/lib/thai';
import PerformanceForm from './PerformanceForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'รายละเอียดวิดีโอ' };

const PLATFORM_LABEL = {
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
  youtube: 'YouTube',
  lemon8: 'Lemon8',
  other: 'อื่นๆ',
};

export default async function VideoDetailPage({ params }) {
  const { id } = await params;
  // id ที่ไม่ใช่รูปแบบ uuid แปลว่าไม่มีของชิ้นนี้ — ต้องเป็น 404 ไม่ใช่ 500 จาก PostgreSQL
  if (!isUuid(id)) notFound();
  const session = await getSession();

  const video = await prisma.video.findUnique({
    where: { id },
    include: {
      editor: { select: { id: true, firstName: true, lastName: true, nickname: true } },
      project: { select: { id: true, name: true, clientName: true } },
      performances: {
        include: { scoredBy: { select: { fullName: true } } },
        orderBy: { postedAt: 'desc' },
      },
    },
  });

  if (!video || video.deletedAt) notFound();
  if (!crossCompany(session, 'video.view') && video.companyId !== session.companyId) notFound();
  if (!ownsEmployee(session, video.editorId, 'video.view')) notFound();

  const canRecord = ownsEmployee(session, video.editorId, 'video.view');
  const canScore = can(session, 'video.score');

  const totalViews = video.performances.reduce((s, p) => s + Number(p.views), 0);
  const totalLikes = video.performances.reduce((s, p) => s + p.likes, 0);
  const totalShares = video.performances.reduce((s, p) => s + p.shares, 0);
  const scored = video.performances.filter((p) => p.score != null);
  const avgScore = scored.length
    ? (scored.reduce((s, p) => s + Number(p.score), 0) / scored.length).toFixed(1)
    : null;

  const editorName =
    video.editor?.nickname || `${video.editor?.firstName ?? ''} ${video.editor?.lastName ?? ''}`.trim();

  return (
    <div className="max-w-5xl">
      <Link
        href="/videos"
        className="inline-flex items-center gap-1.5 text-sm text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-4"
      >
        <ArrowLeft size={15} /> กลับไปหน้าฝ่ายตัดต่อ
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div className="min-w-0">
          <h2 className="text-xl font-bold tracking-tight">{video.title}</h2>
          <p className="mt-0.5 text-sm text-[var(--color-ink-soft)]">
            ผู้ตัดต่อ: {editorName || '-'}
            {video.project ? ` · โครงการ ${video.project.name}` : ''} · อัปโหลด{' '}
            {formatDateTh(video.createdAt)}
          </p>
        </div>
        <StatusBadge status={video.status} />
      </div>

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4 mb-5">
        <Stat label="ยอดวิวรวม" value={formatCompact(totalViews)} icon="Eye" tone="violet" />
        <Stat label="ถูกใจรวม" value={formatCompact(totalLikes)} icon="Heart" tone="danger" />
        <Stat label="แชร์รวม" value={formatCompact(totalShares)} icon="Share2" tone="info" />
        <Stat
          label="คะแนนเฉลี่ย"
          value={avgScore ?? '-'}
          sub={scored.length ? `จาก ${scored.length} แพลตฟอร์ม` : 'ยังไม่ได้ให้คะแนน'}
          icon="Star"
          tone="warn"
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-start">
        <div className="space-y-5">
          <Card title={`ผลงานบนแพลตฟอร์ม (${video.performances.length})`} bodyClass="">
            {video.performances.length === 0 ? (
              <EmptyState
                icon="ChartNoAxesColumn"
                title="ยังไม่ได้บันทึกผลงาน"
                description="เมื่อนำคลิปไปลงแพลตฟอร์มแล้ว บันทึกยอดวิวและลิงก์โพสต์ได้ที่แบบฟอร์มด้านขวา"
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>แพลตฟอร์ม</th>
                      <th>วันที่ลง</th>
                      <th className="num">วิว</th>
                      <th className="num">ถูกใจ</th>
                      <th className="num">คอมเมนต์</th>
                      <th className="num">แชร์</th>
                      <th className="num">คะแนน</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {video.performances.map((p) => (
                      <tr key={p.id}>
                        <td className="font-medium">{PLATFORM_LABEL[p.platform] ?? p.platform}</td>
                        <td className="whitespace-nowrap">{formatDateTh(p.postedAt)}</td>
                        <td className="num tnum">{formatCompact(Number(p.views))}</td>
                        <td className="num tnum">{formatCompact(p.likes)}</td>
                        <td className="num tnum">{formatCompact(p.comments)}</td>
                        <td className="num tnum">{formatCompact(p.shares)}</td>
                        <td className="num">
                          {p.score != null ? (
                            <span className="badge badge-warn" title={`ให้คะแนนโดย ${p.scoredBy?.fullName ?? '-'}`}>
                              ★ {Number(p.score).toFixed(1)}
                            </span>
                          ) : (
                            <span className="text-[var(--color-ink-muted)]">-</span>
                          )}
                        </td>
                        <td>
                          {p.postUrl ? (
                            <a
                              href={p.postUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[var(--color-brand)] inline-flex items-center gap-1 text-xs"
                            >
                              เปิดโพสต์ <ExternalLink size={12} />
                            </a>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="ข้อมูลไฟล์">
            <dl className="grid gap-3 sm:grid-cols-2 text-sm">
              <Row label="ความยาว" value={formatDuration(video.durationSeconds)} />
              <Row label="ความละเอียด" value={video.resolution ?? '-'} />
              <Row label="ขนาดไฟล์" value={formatFileSize(Number(video.fileSize ?? 0))} />
              <Row label="สถานะ" value={<StatusBadge status={video.status} />} />
              <Row label="อัปเดตล่าสุด" value={formatDateTimeTh(video.updatedAt)} />
              <Row
                label="ลูกค้า"
                value={video.project?.clientName ?? '-'}
              />
            </dl>
            {video.description ? (
              <p className="mt-4 text-sm text-[var(--color-ink-soft)] whitespace-pre-wrap">
                {video.description}
              </p>
            ) : null}
            <p className="mt-3 text-xs text-[var(--color-ink-muted)] break-all">
              storage key: {video.storageKey}
            </p>
          </Card>
        </div>

        {canRecord ? (
          <PerformanceForm videoId={video.id} canScore={canScore} />
        ) : null}
      </div>
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div>
      <dt className="text-xs text-[var(--color-ink-muted)]">{label}</dt>
      <dd className="mt-0.5">{value}</dd>
    </div>
  );
}
