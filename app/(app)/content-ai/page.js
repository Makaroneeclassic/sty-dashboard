import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Plus } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { viewingCompanyId } from '@/lib/company-filter';
import { scopeOf } from '@/lib/rbac';
import { isUuid } from '@/lib/json';
import { PageHeader, Card, EmptyState } from '@/components/ui';
import { apiKeyFor } from '@/lib/ai/providers';
import { AutoRefresh, AutoSwitch, RunNowButton } from './parts';
import { TopicCard, WorkerAvatar } from './Worker';
import { queuePosition } from '@/lib/content-queue';
import { fmtDateTime } from './data';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'AI คอนเทนต์ TikTok' };

/**
 * AI คอนเทนต์ TikTok — หัวข้อคอนเทนต์อัตโนมัติ (หนึ่งแถวต่อธุรกิจ/แบรนด์)
 * กดแถว → รายการคอนเทนต์ที่ AI สร้างไว้ → กดแต่ละรายการดูเนื้อหาเต็ม
 */
export default async function ContentAiPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;

  // ลิงก์เดิมจาก LINE/Telegram (?report=) → หน้ารายงานใหม่
  if (isUuid(sp?.report ?? '')) {
    const r = await prisma.contentReport.findUnique({ where: { id: sp.report }, select: { id: true, profileId: true } });
    if (r) redirect(`/content-ai/${r.profileId}/${r.id}`);
  }

  const scope = scopeOf(session, 'content.ai');
  const viewing = await viewingCompanyId(session, 'content.ai');
  const companyWhere = scope === 'all' ? (viewing ? { companyId: viewing } : {}) : { companyId: session.companyId };

  const [profiles, hasKey] = await Promise.all([
    prisma.contentProfile.findMany({
      where: { ...companyWhere, isActive: true },
      include: { company: { select: { code: true } }, _count: { select: { reports: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    apiKeyFor('gemini').then(Boolean),
  ]);
  const ids = profiles.map((p) => p.id);
  const [latest, open, unseenRows] = ids.length
    ? await Promise.all([
        prisma.contentReport.findMany({
          where: { profileId: { in: ids } },
          distinct: ['profileId'],
          orderBy: { createdAt: 'desc' },
          select: { profileId: true, createdAt: true, status: true },
        }),
        // งานที่รอ/กำลังทำ — trendsRaw มีแล้ว = กวาดเทรนด์เสร็จ อยู่ขั้นคิดไอเดีย
        prisma.contentReport.findMany({
          where: { profileId: { in: ids }, status: { in: ['queued', 'running'] } },
          select: { id: true, profileId: true, status: true, priority: true, createdAt: true, trendsRaw: true },
        }),
        prisma.contentReport.groupBy({ by: ['profileId'], where: { profileId: { in: ids }, status: 'done', seenAt: null }, _count: true }),
      ])
    : [[], [], []];
  const lastBy = Object.fromEntries(latest.map((r) => [r.profileId, r]));
  const openBy = Object.fromEntries(
    await Promise.all(open.map(async (r) => [r.profileId, { ...r, trendsRaw: Boolean(r.trendsRaw), position: await queuePosition(r) }]))
  );
  const unseenBy = Object.fromEntries(unseenRows.map((r) => [r.profileId, r._count]));
  const stateOf = (p) => {
    const job = openBy[p.id];
    if (job?.status === 'running') return job.trendsRaw ? 'plan' : 'search';
    if (job) return 'queued';
    if (unseenBy[p.id]) return 'ready';
    if (lastBy[p.id]?.status === 'error') return 'error';
    return p.autoDaily ? 'idle' : 'sleep';
  };
  const multiCompany = new Set(profiles.map((p) => p.companyId)).size > 1;

  return (
    <div className="space-y-4">
      <PageHeader
        title="AI คอนเทนต์ TikTok"
        description="AI กวาดเทรนด์ TikTok ไทยล่าสุดจาก Google Search แล้ววางแผนคลิปพร้อมถ่ายให้แต่ละหัวข้อ · รอบอัตโนมัติทุกวัน 10:00 น. ส่งเข้า Telegram ของแต่ละหัวข้อได้"
      />
      {!hasKey ? (
        <p className="rounded-lg bg-[var(--color-warn-soft)] px-3 py-2 text-sm text-[var(--color-warn)]">
          ยังไม่ได้ตั้ง API key ของ Google Gemini — ตั้งได้ที่หน้า ตั้งค่าระบบ (ตัวเดียวกับผู้ช่วย AI)
        </p>
      ) : null}

      <Card
        title="หัวข้อคอนเทนต์อัตโนมัติ"
        bodyClass=""
        action={
          <Link href="/content-ai/new" className="btn btn-primary btn-sm px-2" aria-label="เพิ่มหัวข้อคอนเทนต์อัตโนมัติ" title="เพิ่มหัวข้อคอนเทนต์อัตโนมัติ">
            <Plus size={16} />
          </Link>
        }
      >
        {profiles.length ? (
          <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {open.length ? <AutoRefresh /> : null}
            {profiles.map((p) => {
              const last = lastBy[p.id];
              const state = stateOf(p);
              return (
                <TopicCard key={p.id} href={`/content-ai/${p.id}`}>
                  <WorkerAvatar state={state} unseen={unseenBy[p.id] ?? 0} position={openBy[p.id]?.position ?? 0} />
                  <div className="card-body space-y-3">
                    <div>
                      <p className="font-semibold">{p.businessName}</p>
                      <p className="text-xs text-[var(--color-ink-muted)]">
                        {[p.businessLineName, p.businessType, multiCompany ? p.company?.code : null].filter(Boolean).join(' · ') || '—'}
                      </p>
                    </div>
                    <p className="flex flex-wrap justify-between gap-x-3 text-xs text-[var(--color-ink-muted)]">
                      <span>ล่าสุด {last ? fmtDateTime(last.createdAt) : 'ยังไม่มี'}</span>
                      <span className="tnum">{p._count.reports} รายงาน</span>
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-line)] pt-3">
                      <AutoSwitch profileId={p.id} initial={p.autoDaily} />
                      <RunNowButton profileId={p.id} disabled={!hasKey} />
                    </div>
                  </div>
                </TopicCard>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon="Sparkles"
            title="ยังไม่มีหัวข้อ"
            description="กด + ขวาบนเพื่อเพิ่มหัวข้อคอนเทนต์อัตโนมัติ กรอกข้อมูลธุรกิจครั้งเดียว AI จะสร้างไอเดียคลิปให้ทุกวัน"
            action={
              <Link href="/content-ai/new" className="btn btn-primary btn-sm">
                <Plus size={14} /> เพิ่มหัวข้อ
              </Link>
            }
          />
        )}
      </Card>
    </div>
  );
}
