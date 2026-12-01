/**
 * POST /api/videos/:id/performances — record how a clip did on one platform
 *
 * §5.2: one clip can be posted to several platforms, so this is a list, not a
 * set of columns on `videos`. The score is separate from the metrics: an editor
 * records views/likes/shares for their own clip, but only an approver may set
 * `score` (§5.3), so the field is dropped from the payload when the caller
 * lacks video.score rather than failing the whole request.
 */

import { prisma } from '@/lib/db';
import { authorize, can, ownsEmployee, crossCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { videoPerformanceFlex } from '@/lib/flex';
import { created, badRequest, notFound, forbidden, conflict, readJson, routeError } from '@/lib/json';

const PLATFORMS = ['tiktok', 'facebook', 'instagram', 'youtube', 'lemon8', 'other'];

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'video.performance.record');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  if (!body?.platform || !PLATFORMS.includes(body.platform)) {
    return badRequest('กรุณาเลือกแพลตฟอร์มที่ถูกต้อง');
  }

  try {
    const video = await prisma.video.findUnique({
      where: { id },
      include: { editor: { select: { id: true, firstName: true, lastName: true, nickname: true } } },
    });
    if (!video || video.deletedAt) return notFound('ไม่พบวิดีโอนี้');
    if (!crossCompany(session, 'video.view') && video.companyId !== session.companyId) return forbidden();
    if (!ownsEmployee(session, video.editorId, 'video.view')) {
      return forbidden('บันทึกผลงานได้เฉพาะคลิปของตนเอง');
    }

    // The DB cannot enforce this (VarChar(1000) exceeds MySQL's index limit),
    // so the duplicate check lives here.
    if (body.postUrl) {
      const duplicate = await prisma.videoPerformance.findFirst({
        where: { videoId: id, platform: body.platform, postUrl: body.postUrl.trim() },
      });
      if (duplicate) return conflict('บันทึกลิงก์นี้บนแพลตฟอร์มนี้ไว้แล้ว');
    }

    const mayScore = can(session, 'video.score');

    const performance = await prisma.videoPerformance.create({
      data: {
        videoId: id,
        platform: body.platform,
        postUrl: body.postUrl?.trim() || null,
        postedAt: body.postedAt ? new Date(body.postedAt) : new Date(),
        views: BigInt(Math.max(0, Number(body.views) || 0)),
        likes: Math.max(0, Number(body.likes) || 0),
        comments: Math.max(0, Number(body.comments) || 0),
        shares: Math.max(0, Number(body.shares) || 0),
        saves: Math.max(0, Number(body.saves) || 0),
        note: body.note?.trim() || null,
        ...(mayScore && body.score != null
          ? { score: clampScore(body.score), scoredById: session.sub, scoredAt: new Date() }
          : {}),
      },
    });

    await writeAudit({
      session,
      action: 'video.performance.create',
      entityType: 'video_performance',
      entityId: performance.id,
      after: { platform: performance.platform, views: Number(performance.views) },
      companyId: video.companyId,
      request,
    });

    const editorName =
      video.editor?.nickname || `${video.editor?.firstName ?? ''} ${video.editor?.lastName ?? ''}`.trim();

    notify(
      'video_performance',
      video.companyId,
      videoPerformanceFlex({
        title: video.title,
        editorName,
        platform: performance.platform,
        views: Number(performance.views),
        likes: performance.likes,
        shares: performance.shares,
        score: performance.score ? Number(performance.score) : null,
        videoId: video.id,
      }),
      { referenceType: 'video', referenceId: video.id }
    );

    return created({ performance });
  } catch (err) {
    return routeError('[api/videos/:id/performances POST]', err);
  }
}

function clampScore(value) {
  const n = Number(value);
  if (Number.isNaN(n)) return null;
  return Math.min(10, Math.max(0, Math.round(n * 10) / 10));
}
