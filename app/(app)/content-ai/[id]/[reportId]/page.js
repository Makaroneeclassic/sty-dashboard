import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import ContentReportBody from '@/components/ContentReportBody';
import { PrintReportButton, SaveImageButton, ShareLinkPanel } from '@/components/ContentReportTools';
import { currentShareUrl } from '@/lib/content-ai-share';
import { AutoRefresh, ResendButton } from '../../parts';
import { queuePosition } from '@/lib/content-queue';
import { LoaderCircle } from 'lucide-react';
import { fmtDateTime, loadProfile } from '../../data';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'คอนเทนต์ TikTok' };

/** เนื้อหาเต็มของคอนเทนต์หนึ่งรอบ — พิมพ์ · บันทึกเป็นภาพ · ลิงก์แชร์สาธารณะ · ส่งเข้า Telegram */
export default async function ContentReportPage({ params }) {
  const session = await getSession();
  const { id, reportId } = await params;
  const profile = await loadProfile(session, id);
  const r = /^[0-9a-f-]{36}$/i.test(reportId) ? await prisma.contentReport.findUnique({ where: { id: reportId } }) : null;
  if (!r || r.profileId !== profile.id) notFound();
  const custom = r.profileSnapshot?.customContentTypes ?? profile.customContentTypes;
  const done = r.status === 'done';
  const position = await queuePosition(r);
  // เปิดดูแล้ว — เลขแจ้งเตือนคอนเทนต์ใหม่ที่หน้ารวมหัวข้อลดลง
  if (done && !r.seenAt) await prisma.contentReport.updateMany({ where: { id: r.id, seenAt: null }, data: { seenAt: new Date() } });

  return (
    <div className="space-y-4 max-w-4xl">
      <Link href={`/content-ai/${profile.id}`} className="no-print inline-flex items-center gap-1 text-sm text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]">
        <ChevronLeft size={14} /> {profile.businessName}
      </Link>

      {done ? (
        <div className="no-print flex flex-wrap items-center gap-2">
          <PrintReportButton />
          <SaveImageButton targetId="content-report" filename={`content-${String(r.createdAt.toISOString()).slice(0, 10)}.png`} />
          {profile.telegramBotToken && profile.telegramChatId ? <ResendButton reportId={r.id} /> : null}
          <ShareLinkPanel reportId={r.id} initialUrl={currentShareUrl(r)} />
        </div>
      ) : null}

      <div id="content-report" className="space-y-4 bg-[var(--color-page)]">
        <header>
          <p className="text-xs font-medium text-[#fe2c55]">🎬 คอนเทนต์ TikTok · {profile.businessName}</p>
          <h1 className="text-xl font-bold">{fmtDateTime(r.createdAt)}</h1>
          <p className="text-sm text-[var(--color-ink-muted)] no-capture">
            {[r.trigger === 'cron' ? 'สร้างอัตโนมัติ' : 'สร้างเอง', r.sentAt ? 'ส่งเข้า Telegram แล้ว' : null, r.model].filter(Boolean).join(' · ')}
          </p>
        </header>

        {r.sendError && !r.sentAt ? (
          <p className="no-print no-capture rounded-lg bg-[var(--color-danger-soft)] px-3 py-2 text-sm text-[var(--color-danger)]">ส่งเข้า Telegram ไม่สำเร็จ: {r.sendError}</p>
        ) : null}

        {r.status === 'queued' || r.status === 'running' ? (
          <div className="card card-body flex items-center gap-3 text-sm">
            <AutoRefresh />
            <LoaderCircle size={18} className="animate-spin text-[#fe2c55]" />
            <div>
              <p className="font-medium">
                {r.status === 'running' ? 'AI กำลังกวาดเทรนด์และวางแผนคอนเทนต์…' : `รอคิว · ลำดับที่ ${position}`}
              </p>
              <p className="text-xs text-[var(--color-ink-muted)]">
                {r.status === 'running' ? 'ประมาณ 1 นาที — หน้านี้อัปเดตเองเมื่อเสร็จ' : 'ระบบทำทีละงานตามลำดับ งานละประมาณ 1 นาที — หน้านี้อัปเดตเองเมื่อถึงคิว'}
              </p>
            </div>
          </div>
        ) : !done ? (
          <p className="rounded-lg bg-[var(--color-danger-soft)] px-3 py-2 text-sm text-[var(--color-danger)]">รอบนี้ผิดพลาด: {r.error}</p>
        ) : (
          <ContentReportBody report={r} customTypes={custom} imageBase={`/api/content-ai/reports/${r.id}/scenes/`} canGenerate />
        )}
      </div>
    </div>
  );
}
