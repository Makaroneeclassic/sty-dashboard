import Link from 'next/link';
import { ChevronLeft, Settings } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { PageHeader, Card, EmptyState } from '@/components/ui';
import { apiKeyFor } from '@/lib/ai/providers';
import { AutoRefresh, AutoSwitch, DeleteTopicButton, LinkRow, RunNowButton, StatusBadge, TelegramPanel } from '../parts';
import { typeLabel } from '@/lib/content-ai-shared';
import { decrypt } from '@/lib/crypto';
import { maskToken } from '@/lib/telegram';
import { fmtDateTime, loadProfile } from '../data';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'คอนเทนต์ที่ AI สร้าง' };

/** รายการคอนเทนต์ที่ AI สร้างไว้ของหัวข้อนี้ — หนึ่งแถวต่อหนึ่งรอบ */
export default async function ContentTopicPage({ params }) {
  const session = await getSession();
  const { id } = await params;
  const profile = await loadProfile(session, id);
  const [reports, hasKey] = await Promise.all([
    prisma.contentReport.findMany({
      where: { profileId: id },
      select: { id: true, status: true, trigger: true, createdAt: true, sentAt: true, sendError: true, error: true, plan: true, seenAt: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
    apiKeyFor('gemini').then(Boolean),
  ]);

  return (
    <div className="space-y-4">
      <Link href="/content-ai" className="inline-flex items-center gap-1 text-sm text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]">
        <ChevronLeft size={14} /> หัวข้อทั้งหมด
      </Link>
      <PageHeader
        title={profile.businessName}
        description={[profile.businessLineName, profile.businessType, `${profile.ideasPerDay} ไอเดียต่อครั้ง`].filter(Boolean).join(' · ')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <RunNowButton profileId={profile.id} disabled={!hasKey} />
            <Link href={`/content-ai/${profile.id}/edit`} className="btn btn-secondary btn-sm">
              <Settings size={14} /> ตั้งค่า
            </Link>
            <DeleteTopicButton profileId={profile.id} name={profile.businessName} />
          </div>
        }
      />
      <div className="card card-body flex flex-wrap items-center justify-between gap-2 py-3">
        <AutoSwitch profileId={profile.id} initial={profile.autoDaily} />
        <span className="text-xs text-[var(--color-ink-muted)]">รอบอัตโนมัติทุกวัน 10:00 น.{profile.telegramEnabled ? ' · ส่งเข้า Telegram ของหัวข้อนี้' : ''}</span>
      </div>

      <TelegramPanel
        profileId={profile.id}
        initial={{
          enabled: profile.telegramEnabled,
          chatId: profile.telegramChatId,
          tokenMasked: profile.telegramBotToken ? maskToken(decrypt(profile.telegramBotToken)) : null,
        }}
      />

      {reports.some((r) => r.status === 'queued' || r.status === 'running') ? <AutoRefresh /> : null}
      <Card title="คอนเทนต์ที่ AI สร้างไว้" bodyClass="">
        {reports.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>สร้างเมื่อ</th>
                  <th>ไอเดียเด่น</th>
                  <th className="text-end">ไอเดีย</th>
                  <th>ที่มา</th>
                  <th>สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => {
                  const top = r.plan?.ideas?.[0];
                  return (
                    <LinkRow key={r.id} href={`/content-ai/${profile.id}/${r.id}`}>
                      <td className="whitespace-nowrap">
                        {fmtDateTime(r.createdAt)}
                        {r.status === 'done' && !r.seenAt ? <span className="badge badge-danger ms-1.5">ใหม่</span> : null}
                      </td>
                      <td className="min-w-64">
                        {r.status === 'done' && top ? (
                          <>
                            <span className="badge badge-info me-1.5">{typeLabel(top.content_type, profile.customContentTypes)}</span>
                            <span className="font-medium">{top.title}</span>
                            <p className="text-xs text-[var(--color-ink-muted)] line-clamp-1">{r.plan.trend_summary}</p>
                          </>
                        ) : r.status === 'error' ? (
                          <span className="text-xs text-[var(--color-danger)] line-clamp-2">{r.error}</span>
                        ) : (
                          <span className="text-[var(--color-ink-muted)]">—</span>
                        )}
                      </td>
                      <td className="text-end tnum">{r.plan?.ideas?.length ?? 0}</td>
                      <td className="whitespace-nowrap">{r.trigger === 'cron' ? 'อัตโนมัติ' : 'สร้างเอง'}</td>
                      <td className="whitespace-nowrap">
                        <StatusBadge status={r.status} sent={Boolean(r.sentAt)} sendError={r.sendError} />
                      </td>
                    </LinkRow>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState icon="Sparkles" title="ยังไม่มีคอนเทนต์" description='กด "สร้างคอนเทนต์ทันที" หรือรอรอบอัตโนมัติ 10:00 น.' />
        )}
      </Card>
    </div>
  );
}
