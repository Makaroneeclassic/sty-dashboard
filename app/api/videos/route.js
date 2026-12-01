/**
 * GET  /api/videos              — list (scoped)
 * POST /api/videos              — register an uploaded clip
 * POST /api/videos?target=1     — issue an upload target (presigned URL / local endpoint)
 *
 * The upload is two steps on purpose (§5.1, ไฟล์ขนาดใหญ่):
 *   1. ask for a target  -> the browser gets a URL and a storage key
 *   2. upload the bytes  -> straight to R2 in production, never through Node
 *   3. register the clip -> this route, with the key from step 1
 * so a failed upload leaves no orphan row, and a 2 GB file never occupies a
 * request handler.
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewOwnerScope } from '@/lib/company-filter';
import { canUploadVideo } from '@/lib/rbac';
import { createUploadTarget } from '@/lib/storage';
import { writeAudit } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { videoUploadedFlex } from '@/lib/flex';
import { ok, created, badRequest, forbidden, readJson, serverError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'video.view');
  if (response) return response;

  try {
    const videos = await prisma.video.findMany({
      where: { ...await viewOwnerScope(session, 'video.view', 'editorId'), deletedAt: null },
      include: {
        editor: { select: { firstName: true, lastName: true, nickname: true } },
        performances: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return ok({ videos });
  } catch (err) {
    console.error('[api/videos GET]', err);
    return serverError();
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'video.upload');
  if (response) return response;

  // §3.2: a plain employee may upload only if they are on the video team.
  if (!canUploadVideo(session)) {
    return forbidden('อัปโหลดวิดีโอได้เฉพาะพนักงานฝ่ายตัดต่อ');
  }

  const body = await readJson(request);
  const wantsTarget = new URL(request.url).searchParams.get('target') === '1';

  if (wantsTarget) {
    if (!body?.filename) return badRequest('ไม่พบชื่อไฟล์');
    return ok(
      createUploadTarget({
        companyId: session.companyId,
        category: 'videos',
        filename: body.filename,
        contentType: body.contentType,
      })
    );
  }

  if (!body?.title?.trim() || !body?.storageKey) {
    return badRequest('กรุณากรอกชื่อวิดีโอและอัปโหลดไฟล์ให้เสร็จก่อน');
  }

  try {
    const video = await prisma.video.create({
      data: {
        companyId: session.companyId,
        title: body.title.trim(),
        description: body.description?.trim() || null,
        editorId: body.editorId ?? session.employeeId ?? null,
        projectId: body.projectId || null,
        durationSeconds: body.durationSeconds ? Math.round(Number(body.durationSeconds)) : null,
        resolution: body.resolution || null,
        fileSize: body.fileSize ? BigInt(Math.round(Number(body.fileSize))) : null,
        storageKey: body.storageKey,
        thumbnailKey: body.thumbnailKey || null,
        status: 'ready',
      },
      include: {
        editor: { select: { firstName: true, lastName: true, nickname: true } },
        project: { select: { name: true } },
      },
    });

    await writeAudit({
      session,
      action: 'video.upload',
      entityType: 'video',
      entityId: video.id,
      after: { title: video.title, storageKey: video.storageKey },
      request,
    });

    const editorName =
      video.editor?.nickname || `${video.editor?.firstName ?? ''} ${video.editor?.lastName ?? ''}`.trim();

    notify(
      'video_uploaded',
      session.companyId,
      videoUploadedFlex({
        title: video.title,
        editorName: editorName || session.name,
        projectName: video.project?.name,
        videoId: video.id,
      }),
      { referenceType: 'video', referenceId: video.id }
    );

    return created({ video });
  } catch (err) {
    console.error('[api/videos POST]', err);
    return serverError();
  }
}
