/**
 * GET /api/film/quotations?jobId= — เอกสารขายที่ใช้เปิดใบงานติดตั้งฟิล์มได้
 *
 * กติกาเดียวกับหม้อโปรด/รถตู้ (lib/quotation-source.js): ใบเสนอราคาที่ยืนยันแล้ว หรือ
 * ใบแจ้งหนี้ที่ส่งแล้ว ของสายฟิล์มหรือยังไม่ระบุสาย · ใบที่เปิดงานไปแล้วติดธง used
 *
 * ส่งใบประเมินจากเครื่องคำนวณที่ผูกกับใบนั้นมาด้วย ฟอร์มจะได้เติมรุ่นฟิล์มและพื้นที่ให้
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { ok, routeError } from '@/lib/json';
import { sourceDocFilter, jobLinksByDocument, pickableCompanyIds } from '@/lib/quotation-source';

export async function GET(request) {
  const { session, response } = await authorize(request, 'film.jobs');
  if (response) return response;
  const jobId = new URL(request.url).searchParams.get('jobId');

  try {
    const companyIds = await pickableCompanyIds(session, 'film.jobs');
    const [documents, linked] = await Promise.all([
      prisma.salesDocument.findMany({
        where: {
          companyId: { in: companyIds },
          deletedAt: null,
          AND: [sourceDocFilter(), { OR: [{ businessLine: 'film' }, { businessLine: null }] }],
        },
        include: {
          items: { orderBy: { sortOrder: 'asc' } },
          company: { select: { id: true, code: true, name: true } },
          filmEstimates: {
            select: { id: true, productId: true, productName: true, sqft: true, removalSqft: true, scaffoldSqft: true, projectType: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        orderBy: { issueDate: 'desc' },
        take: 150,
      }),
      jobLinksByDocument(companyIds, 'film_job'),
    ]);
    const jobNumbers = new Map(
      (
        await prisma.filmJob.findMany({ where: { id: { in: [...linked.values()] } }, select: { id: true, jobNumber: true } })
      ).map((j) => [j.id, j.jobNumber])
    );

    return ok({
      quotations: documents.map((d) => ({
        id: d.id,
        docNumber: d.docNumber,
        docType: d.docType,
        status: d.status,
        issueDate: d.issueDate,
        companyId: d.companyId,
        company: d.company,
        customerName: d.customerName,
        customerPhone: d.customerPhone,
        customerEmail: d.customerEmail,
        contactPerson: d.contactPerson,
        customerAddress: d.customerAddress,
        notes: d.notes,
        // มูลค่างานก่อน VAT — ฐานเดียวกับรายได้และค่าคอม
        amount: Math.round((Number(d.grandTotal) - Number(d.vatAmount)) * 100) / 100,
        grandTotal: Number(d.grandTotal),
        items: d.items.map((i) => ({ name: i.name, description: i.description, quantity: Number(i.quantity), unitLabel: i.unitLabel })),
        estimate: d.filmEstimates[0]
          ? { ...d.filmEstimates[0], sqft: Number(d.filmEstimates[0].sqft), removalSqft: Number(d.filmEstimates[0].removalSqft), scaffoldSqft: Number(d.filmEstimates[0].scaffoldSqft) }
          : null,
        used: linked.has(d.id) && linked.get(d.id) !== jobId,
        usedBy: jobNumbers.get(linked.get(d.id)) ?? null,
      })),
      companyCount: companyIds.length,
    });
  } catch (err) {
    return routeError('[api/film/quotations GET]', err);
  }
}
