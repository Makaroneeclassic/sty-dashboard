/**
 * POST /api/film/estimates — บันทึกใบประเมินจากเครื่องคำนวณ แล้วไปออกใบเสนอราคาต่อ
 *
 * คิดราคาซ้ำที่เซิร์ฟเวอร์ทุกครั้ง (lib/film.priceFilmJob) — ต้นทุนที่บันทึกคือต้นทุนจริง
 * ตามตั้งค่า ณ ตอนนี้ ไม่ใช่ตัวเลขที่หน้าจอส่งมา
 *
 * คืน `next` = ลิงก์ฟอร์มเอกสารขายที่เติมลูกค้า รายการ และเซลไว้ให้แล้ว
 * (ใบเสนอราคาออกผ่านฟอร์มเดิม เลขที่เอกสาร หัวบริษัท และ VAT จึงเป็นกติกาเดียวกับทุกใบ)
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { filmCompanyFor, priceFilmJob } from '@/lib/film';
import { PROJECT_TYPES } from '@/lib/film-pricing';
import { created, badRequest, forbidden, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'film.view');
  if (response) return response;
  const body = (await readJson(request)) ?? {};

  try {
    const companyId = await filmCompanyFor(session, body.companyId, 'film.view', ownsCompany);
    if (!companyId) return forbidden('บริษัทนี้ยังไม่ได้เปิดใช้ธุรกิจฟิล์ม หรือไม่มีสิทธิ์');

    const customerName = String(body.customerName ?? '').trim().slice(0, 255);
    if (!customerName) return badRequest('กรุณากรอกชื่อลูกค้า');

    const priced = await priceFilmJob(companyId, body);
    if (priced.error) return badRequest(priced.error);
    const { product, agent, result, inputs, settings } = priced;

    const estimate = await prisma.filmEstimate.create({
      data: {
        companyId,
        productId: product.id,
        productName: product.name,
        salesAgentId: agent?.id ?? null,
        customerName,
        projectType: PROJECT_TYPES[body.projectType] ? body.projectType : 'other',
        sqft: inputs.sqft,
        removalSqft: inputs.removalSqft,
        scaffoldSqft: inputs.scaffoldSqft,
        transport: inputs.transport,
        netCost: result.breakdown.netCost,
        suggestedPrice: result.suggested,
        offeredPrice: result.offered,
        commissionPercent: result.commissionPct,
        breakdown: { ...result, settings, product: { name: product.name, costPerRoll: Number(product.costPerRoll), rollSqft: Number(product.rollSqft) } },
        note: String(body.note ?? '').trim() || null,
        createdById: session.sub,
      },
    });

    await writeAudit({
      session,
      action: 'film.estimate.create',
      entityType: 'film_estimate',
      entityId: estimate.id,
      after: { customerName, product: product.name, sqft: inputs.sqft, offered: result.offered, netCost: result.breakdown.netCost },
      companyId,
      request,
    });

    return created({ estimate, next: `/sales/new?type=quotation&filmEstimate=${estimate.id}` });
  } catch (err) {
    return routeError('[api/film/estimates POST]', err);
  }
}
