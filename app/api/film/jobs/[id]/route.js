/**
 * PATCH /api/film/jobs/:id — { action }
 *
 *   update    แก้รายละเอียดใบงาน (ลูกค้า สถานที่ ฟิล์ม วันนัด ช่าง) + เปลี่ยนชุดเอกสารที่ผูกได้
 *   start     เริ่มติดตั้ง
 *   complete  ติดตั้งเสร็จ — ตั้งวันหมดประกัน = วันเสร็จ + ระยะรับประกัน งานเข้าแท็บ Warranty
 *   cancel    ยกเลิกงาน (ต้องระบุเหตุผล) — ปลดเอกสารที่ผูกไว้ให้เปิดงานใหม่ได้
 *   reopen    เปิดงานที่ยกเลิก/ปิดไปแล้วกลับมาเป็นนัดติดตั้ง
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { findUsableDocuments, linkDocumentsToJob, pickableCompanyIds } from '@/lib/quotation-source';
import { FILM_SLUG, filmJobFields, parseThaiDateTime } from '@/lib/film';
import { warrantyUntilOf } from '@/lib/film-jobs';
import { ok, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'film.jobs');
  if (response) return response;
  const { id } = await params;
  const body = (await readJson(request)) ?? {};

  try {
    const job = await prisma.filmJob.findUnique({ where: { id } });
    if (!job) return notFound('ไม่พบใบงานนี้');
    if (!ownsCompany(session, job.companyId, 'film.jobs')) return forbidden();

    let data;
    let docs = null;
    switch (body.action) {
      case 'update': {
        if (job.status === 'cancelled') return badRequest('งานนี้ถูกยกเลิกแล้ว — เปิดงานกลับก่อนจึงจะแก้ได้');
        const fields = await filmJobFields(job.companyId, body);
        if (typeof fields === 'string') return badRequest(fields);
        data = fields;
        // เปลี่ยนระยะรับประกันของงานที่ปิดแล้ว — วันหมดประกันต้องเลื่อนตาม
        if (job.status === 'completed' && job.completedAt) data.warrantyUntil = new Date(warrantyUntilOf(job.completedAt, fields.warrantyYears));
        if (Array.isArray(body.documentIds)) {
          const res = await findUsableDocuments({
            ids: body.documentIds,
            companyIds: await pickableCompanyIds(session, 'film.jobs'),
            workLabel: 'งานติดตั้ง',
            businessLine: FILM_SLUG,
            jobType: 'film_job',
            excludeJobId: id,
          });
          if (res.error) return badRequest(res.error);
          if (!res.docs.length) return badRequest('งานติดตั้งต้องผูกเอกสารอย่างน้อย 1 ใบ');
          docs = res.docs;
          data.amount = Math.round(docs.reduce((s, d) => s + Number(d.grandTotal) - Number(d.vatAmount), 0) * 100) / 100;
        }
        break;
      }
      case 'start':
        if (job.status !== 'scheduled') return badRequest('เริ่มได้เฉพาะงานที่นัดไว้');
        data = { status: 'in_progress', startedAt: new Date() };
        break;
      case 'complete': {
        if (!['scheduled', 'in_progress'].includes(job.status)) return badRequest('ปิดงานได้เฉพาะงานที่ยังไม่เสร็จ');
        const completedAt = body.completedAt ? parseThaiDateTime(body.completedAt) : new Date();
        if (!completedAt) return badRequest('วันที่ติดตั้งเสร็จไม่ถูกต้อง');
        if (completedAt > new Date(Date.now() + 86_400_000)) return badRequest('วันที่ติดตั้งเสร็จต้องไม่เป็นวันในอนาคต');
        data = {
          status: 'completed',
          startedAt: job.startedAt ?? job.scheduledAt,
          completedAt,
          warrantyUntil: new Date(warrantyUntilOf(completedAt, job.warrantyYears)),
          completionNote: String(body.completionNote ?? '').trim().slice(0, 5000) || null,
        };
        break;
      }
      case 'cancel': {
        const reason = String(body.reason ?? '').trim();
        if (!reason) return badRequest('กรุณาระบุเหตุผลที่ยกเลิก');
        if (job.status === 'cancelled') return badRequest('งานนี้ถูกยกเลิกไปแล้ว');
        data = { status: 'cancelled', cancelReason: reason.slice(0, 2000) };
        docs = [];
        break;
      }
      case 'reopen':
        if (!['cancelled', 'completed'].includes(job.status)) return badRequest('งานนี้ยังเปิดอยู่');
        if (job.status === 'completed') {
          const claims = await prisma.filmWarrantyClaim.count({ where: { jobId: id } });
          if (claims > 0) return badRequest('งานนี้มีประวัติเคลมรับประกันแล้ว — เปิดงานกลับไม่ได้');
        }
        data = { status: 'scheduled', completedAt: null, warrantyUntil: null, cancelReason: null };
        break;
      default:
        return badRequest('การกระทำไม่ถูกต้อง');
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (docs) await linkDocumentsToJob(tx, { companyId: job.companyId, jobType: 'film_job', jobId: id, documents: docs });
      return tx.filmJob.update({ where: { id }, data });
    });

    await writeAudit({
      session,
      action: `film.job.${body.action}`,
      entityType: 'film_job',
      entityId: id,
      before: { status: job.status },
      after: { status: updated.status, ...(body.action === 'cancel' ? { reason: data.cancelReason } : {}) },
      companyId: job.companyId,
      request,
    });
    return ok({ job: updated });
  } catch (err) {
    return routeError('[api/film/jobs/:id PATCH]', err);
  }
}
