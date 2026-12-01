/**
 * POST /api/film/jobs — เปิดใบงานติดตั้งฟิล์มจากใบเสนอราคา/ใบแจ้งหนี้
 *
 * ต้องเลือกเอกสารอย่างน้อยหนึ่งใบ (เหมือนหม้อโปรด) — งานติดตั้งที่ไม่มีเอกสารขายคืองานที่
 * ไม่มีใครเก็บเงิน · ใบหนึ่งเปิดงานได้ครั้งเดียว (lib/quotation-source.findUsableDocuments)
 * งานถูกเปิดในนามบริษัทของเอกสารใบแรก
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { findUsableDocuments, linkDocumentsToJob, pickableCompanyIds } from '@/lib/quotation-source';
import { FILM_SLUG, filmJobFields, nextFilmJobNumber } from '@/lib/film';
import { created, badRequest, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'film.jobs');
  if (response) return response;
  const body = (await readJson(request)) ?? {};

  try {
    const companyIds = await pickableCompanyIds(session, 'film.jobs');
    const { docs, error } = await findUsableDocuments({
      ids: body.documentIds,
      companyIds,
      workLabel: 'งานติดตั้ง',
      businessLine: FILM_SLUG,
      jobType: 'film_job',
    });
    if (error) return badRequest(error);
    if (!docs.length) return badRequest('กรุณาเลือกใบเสนอราคาหรือใบแจ้งหนี้ก่อนเปิดงาน');
    const companyId = docs[0].companyId;

    const fields = await filmJobFields(companyId, body);
    if (typeof fields === 'string') return badRequest(fields);

    const amount = docs.reduce((s, d) => s + Number(d.grandTotal) - Number(d.vatAmount), 0);
    const estimate = await prisma.filmEstimate.findFirst({
      where: { documentId: { in: docs.map((d) => d.id) } },
      select: { id: true },
    });

    const job = await prisma.$transaction(async (tx) => {
      const jobNumber = await nextFilmJobNumber(tx, companyId, fields.scheduledAt);
      const row = await tx.filmJob.create({
        data: {
          ...fields,
          companyId,
          jobNumber,
          amount: Math.round(amount * 100) / 100,
          estimateId: estimate?.id ?? null,
          createdById: session.sub,
        },
      });
      await linkDocumentsToJob(tx, { companyId, jobType: 'film_job', jobId: row.id, documents: docs });
      // ใบที่ยังไม่ระบุสายธุรกิจ = ตอนนี้รู้แล้วว่าเป็นงานฟิล์ม
      await tx.salesDocument.updateMany({
        where: { id: { in: docs.map((d) => d.id) }, businessLine: null },
        data: { businessLine: FILM_SLUG },
      });
      return row;
    });

    await writeAudit({
      session,
      action: 'film.job.create',
      entityType: 'film_job',
      entityId: job.id,
      after: { jobNumber: job.jobNumber, customerName: job.customerName, docs: docs.map((d) => d.docNumber) },
      companyId,
      request,
    });
    return created({ job });
  } catch (err) {
    return routeError('[api/film/jobs POST]', err);
  }
}
