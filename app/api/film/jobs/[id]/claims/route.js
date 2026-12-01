/**
 * POST  /api/film/jobs/:id/claims             — รับแจ้งเคลมรับประกัน
 * PATCH /api/film/jobs/:id/claims?claimId=…   — นัดเข้าแก้ / ปิดเคลม
 *
 * รับแจ้งได้เฉพาะงานที่ติดตั้งเสร็จแล้ว · งานที่หมดประกันยังรับเรื่องได้ (คิดเงินลูกค้า)
 * จึงตั้ง isCovered ตามวันหมดประกันเป็นค่าตั้งต้น ผู้รับเรื่องเปลี่ยนเองได้
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { parseThaiDateTime } from '@/lib/film';
import { CLAIM_STATUS, warrantyState } from '@/lib/film-jobs';
import { ok, created, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

const text = (v, max) => String(v ?? '').trim().slice(0, max) || null;

async function loadJob(session, id) {
  const job = await prisma.filmJob.findUnique({ where: { id } });
  if (!job) return { error: notFound('ไม่พบใบงานนี้') };
  if (!ownsCompany(session, job.companyId, 'film.jobs')) return { error: forbidden() };
  return { job };
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'film.jobs');
  if (response) return response;
  const { id } = await params;
  const body = (await readJson(request)) ?? {};

  try {
    const { job, error } = await loadJob(session, id);
    if (error) return error;
    if (job.status !== 'completed') return badRequest('รับแจ้งเคลมได้เฉพาะงานที่ติดตั้งเสร็จแล้ว');
    const issue = text(body.issue, 5000);
    if (!issue) return badRequest('กรุณาระบุอาการ/ปัญหาที่ลูกค้าแจ้ง');
    const scheduledAt = body.scheduledAt ? parseThaiDateTime(body.scheduledAt) : null;
    if (body.scheduledAt && !scheduledAt) return badRequest('วันนัดเข้าแก้ไม่ถูกต้อง');

    const claim = await prisma.filmWarrantyClaim.create({
      data: {
        jobId: id,
        companyId: job.companyId,
        issue,
        isCovered: body.isCovered == null ? warrantyState(job).key !== 'expired' : Boolean(body.isCovered),
        status: scheduledAt ? 'scheduled' : 'open',
        scheduledAt,
        technicianName: text(body.technicianName, 150),
        technicianPhone: text(body.technicianPhone, 50),
        createdById: session.sub,
      },
    });
    await writeAudit({
      session,
      action: 'film.claim.create',
      entityType: 'film_job',
      entityId: id,
      after: { jobNumber: job.jobNumber, issue, isCovered: claim.isCovered },
      companyId: job.companyId,
      request,
    });
    return created({ claim });
  } catch (err) {
    return routeError('[api/film/jobs/:id/claims POST]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'film.jobs');
  if (response) return response;
  const { id } = await params;
  const claimId = new URL(request.url).searchParams.get('claimId');
  const body = (await readJson(request)) ?? {};

  try {
    const { job, error } = await loadJob(session, id);
    if (error) return error;
    const claim = claimId ? await prisma.filmWarrantyClaim.findFirst({ where: { id: claimId, jobId: id } }) : null;
    if (!claim) return notFound('ไม่พบรายการเคลมนี้');

    const data = {};
    if ('issue' in body) {
      data.issue = text(body.issue, 5000);
      if (!data.issue) return badRequest('กรุณาระบุอาการ/ปัญหา');
    }
    if ('isCovered' in body) data.isCovered = Boolean(body.isCovered);
    if ('scheduledAt' in body) {
      data.scheduledAt = body.scheduledAt ? parseThaiDateTime(body.scheduledAt) : null;
      if (body.scheduledAt && !data.scheduledAt) return badRequest('วันนัดเข้าแก้ไม่ถูกต้อง');
    }
    if ('technicianName' in body) data.technicianName = text(body.technicianName, 150);
    if ('technicianPhone' in body) data.technicianPhone = text(body.technicianPhone, 50);
    if ('resolution' in body) data.resolution = text(body.resolution, 5000);
    if ('status' in body) {
      if (!CLAIM_STATUS[body.status]) return badRequest('สถานะไม่ถูกต้อง');
      data.status = body.status;
      if (['resolved', 'rejected'].includes(body.status)) {
        if (!(data.resolution ?? claim.resolution)) return badRequest('กรุณาบันทึกผลการแก้ไข/เหตุผลก่อนปิดเคลม');
        data.resolvedAt = claim.resolvedAt ?? new Date();
      } else {
        data.resolvedAt = null;
      }
    } else if (data.scheduledAt && claim.status === 'open') {
      data.status = 'scheduled';
    }

    const updated = await prisma.filmWarrantyClaim.update({ where: { id: claim.id }, data });
    await writeAudit({
      session,
      action: 'film.claim.update',
      entityType: 'film_job',
      entityId: id,
      before: { status: claim.status },
      after: { status: updated.status },
      companyId: job.companyId,
      request,
    });
    return ok({ claim: updated });
  } catch (err) {
    return routeError('[api/film/jobs/:id/claims PATCH]', err);
  }
}
