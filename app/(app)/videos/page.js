import Link from 'next/link';
import { Upload } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession, ownerScope } from '@/lib/session';
import { applyCompanyView } from '@/lib/company-filter';
import { canUploadVideo, can } from '@/lib/rbac';
import { PageHeader, Card, Stat, StatusBadge, EmptyState } from '@/components/ui';
import { formatCompact, formatDuration, formatFileSize, formatDateTh } from '@/lib/thai';
import AnalysisPanel from './AnalysisPanel';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ฝ่ายตัดต่อ' };

const PLATFORM_LABEL = {
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
  youtube: 'YouTube',
  lemon8: 'Lemon8',
  other: 'อื่นๆ',
};

export default async function VideosPage() {
  const session = await getSession();
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  // An employee sees their own clips; admin/management see the whole company.
  const scope = await applyCompanyView(
    session,
    'video.view',
    ownerScope(session, 'video.view', 'editorId')
  );
  const where = { ...scope, deletedAt: null };

  const [videos, monthAgg, topEditors] = await Promise.all([
    prisma.video.findMany({
      where,
      include: {
        editor: { select: { firstName: true, lastName: true, nickname: true } },
        project: { select: { name: true } },
        performances: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 60,
    }),
    prisma.videoPerformance.aggregate({
      where: { video: where, postedAt: { gte: monthStart } },
      _sum: { views: true, likes: true, shares: true },
      _avg: { score: true },
      _count: { _all: true },
    }),
    prisma.video.groupBy({
      by: ['editorId'],
      where,
      _count: { _all: true },
    }),
  ]);

  const editorNames = new Map(
    videos.map((v) => [
      v.editorId,
      v.editor?.nickname || `${v.editor?.firstName ?? ''} ${v.editor?.lastName ?? ''}`.trim(),
    ])
  );

  return (
    <div>
      <PageHeader
        title="ฝ่ายตัดต่อ"
        description="อัปโหลดวิดีโอ บันทึกผลงานบนแต่ละแพลตฟอร์ม และให้คะแนนผลงาน"
        actions={
          canUploadVideo(session) ? (
            <Link href="/videos/upload" className="btn btn-primary btn-sm">
              <Upload size={15} /> อัปโหลดวิดีโอ
            </Link>
          ) : null
        }
      />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4 mb-5">
        <Stat
          label="ยอดวิวเดือนนี้"
          value={formatCompact(Number(monthAgg._sum.views ?? 0))}
          sub={`${monthAgg._count._all} โพสต์`}
          icon="Eye"
          tone="violet"
        />
        <Stat
          label="ถูกใจเดือนนี้"
          value={formatCompact(Number(monthAgg._sum.likes ?? 0))}
          icon="Heart"
          tone="danger"
        />
        <Stat
          label="แชร์เดือนนี้"
          value={formatCompact(Number(monthAgg._sum.shares ?? 0))}
          icon="Share2"
          tone="info"
        />
        <Stat
          label="คะแนนเฉลี่ย"
          value={monthAgg._avg.score ? Number(monthAgg._avg.score).toFixed(1) : '-'}
          sub="เต็ม 10 คะแนน"
          icon="Star"
          tone="warn"
        />
      </div>

      {can(session, 'video.manage') ? <AnalysisPanel /> : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)] items-start">
        <Card title={`คลิปทั้งหมด (${videos.length})`} bodyClass="">
          {videos.length === 0 ? (
            <EmptyState
              icon="Clapperboard"
              title="ยังไม่มีวิดีโอในระบบ"
              description="อัปโหลดคลิปแรกเพื่อเริ่มติดตามผลงานบนแต่ละแพลตฟอร์ม"
              action={
                canUploadVideo(session) ? (
                  <Link href="/videos/upload" className="btn btn-primary btn-sm mt-2">
                    <Upload size={15} /> อัปโหลดวิดีโอ
                  </Link>
                ) : null
              }
            />
          ) : (
            <ul className="divide-y divide-[var(--color-line)]">
              {videos.map((v) => {
                const views = v.performances.reduce((sum, p) => sum + Number(p.views), 0);
                const scores = v.performances.filter((p) => p.score != null);
                const avgScore = scores.length
                  ? (scores.reduce((s, p) => s + Number(p.score), 0) / scores.length).toFixed(1)
                  : null;
                return (
                  <li key={v.id}>
                    <Link
                      href={`/videos/${v.id}`}
                      className="flex items-start gap-3.5 px-4 py-3.5 hover:bg-[var(--color-surface-muted)]"
                    >
                      <span className="w-20 h-12 rounded-md bg-[var(--color-surface-muted)] border border-[var(--color-line)] grid place-items-center shrink-0 text-[0.625rem] text-[var(--color-ink-muted)] overflow-hidden">
                        {v.thumbnailKey ? 'ภาพปก' : formatDuration(v.durationSeconds)}
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className="block font-medium truncate">{v.title}</span>
                        <span className="block text-xs text-[var(--color-ink-muted)] mt-0.5">
                          {editorNames.get(v.editorId) || 'ไม่ระบุผู้ตัดต่อ'}
                          {v.project?.name ? ` · ${v.project.name}` : ''} · {v.resolution ?? '-'} ·{' '}
                          {formatFileSize(Number(v.fileSize ?? 0))} · {formatDateTh(v.createdAt)}
                        </span>
                        <span className="flex flex-wrap gap-1 mt-1.5">
                          {v.performances.length === 0 ? (
                            <span className="badge badge-neutral">ยังไม่ได้บันทึกผลงาน</span>
                          ) : (
                            v.performances.map((p) => (
                              <span key={p.id} className="badge badge-violet">
                                {PLATFORM_LABEL[p.platform] ?? p.platform} · {formatCompact(Number(p.views))}
                              </span>
                            ))
                          )}
                        </span>
                      </span>

                      <span className="text-end shrink-0">
                        <span className="block text-sm font-semibold tnum">{formatCompact(views)}</span>
                        <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">วิวรวม</span>
                        {avgScore ? (
                          <span className="badge badge-warn mt-1.5">★ {avgScore}</span>
                        ) : (
                          <StatusBadge status={v.status} />
                        )}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {can(session, 'video.manage') ? (
          <Card title="ผลงานรายผู้ตัดต่อ">
            {topEditors.length === 0 ? (
              <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่มีข้อมูล</p>
            ) : (
              <ul className="space-y-2.5">
                {topEditors.map((e) => (
                  <li key={e.editorId ?? 'none'} className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate">{editorNames.get(e.editorId) || 'ไม่ระบุ'}</span>
                    <span className="tnum text-[var(--color-ink-muted)]">{e._count._all} คลิป</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ) : null}
      </div>
    </div>
  );
}
