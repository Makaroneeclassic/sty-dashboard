/**
 * POST /api/film/jobs/:id/contracts { kind } — ออกสัญญา/ใบส่งมอบฉบับใหม่ให้งานนี้
 *   kind = film_installer (ช่างเซ็นก่อนเริ่มงาน) | film_handover (ลูกค้าเซ็นตรวจรับงาน)
 *
 * คืนลิงก์ให้เซ็น **ครั้งเดียว** (ฐานข้อมูลเก็บแค่ hash) — ขอลิงก์ใหม่ได้ที่ PATCH action=link
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { contractUrl, issueFilmContract } from '@/lib/contracts';
import { created, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'film.jobs');
  if (response) return response;
  const { id } = await params;
  const body = (await readJson(request)) ?? {};

  try {
    const job = await prisma.filmJob.findUnique({ where: { id } });
    if (!job) return notFound('ไม่พบใบงานนี้');
    if (!ownsCompany(session, job.companyId, 'film.jobs')) return forbidden();

    const res = await issueFilmContract({ job, kind: body.kind, userId: session.sub });
    if (res.error) return badRequest(res.error);

    await writeAudit({
      session,
      action: 'contract.issue',
      entityType: 'job_contract',
      entityId: res.contract.id,
      after: { kind: body.kind, jobNumber: job.jobNumber },
      companyId: job.companyId,
      request,
    });
    const { tokenHash, ...contract } = res.contract;
    return created({ contract, url: contractUrl(request, res.token) });
  } catch (err) {
    return routeError('[api/film/jobs/:id/contracts POST]', err);
  }
}
