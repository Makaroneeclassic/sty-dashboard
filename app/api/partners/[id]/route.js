/**
 * GET   /api/partners/:id — รายละเอียดคู่ค้า + ที่อยู่ + สินค้าที่เคยซื้อ (ราคาล่าสุด)
 * PATCH /api/partners/:id — แก้ข้อมูลคู่ค้า
 *
 * คู่ค้าที่มาจาก ProMaxx จะถูกซิงค์ทับทุกคืนตราบที่ ProMaxx ยังเป็นระบบหลัก
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { PARTNER_TYPES } from '@/lib/shop';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError, isUuid } from '@/lib/json';
import { partnerInput } from '../input';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'partner.view');
  if (response) return response;
  const { id } = await params;
  if (!isUuid(id)) return notFound('ไม่พบคู่ค้านี้');

  try {
    const partner = await prisma.partner.findUnique({
      where: { id },
      include: { addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] } },
    });
    if (!partner || !ownsCompany(session, partner.companyId, 'partner.view')) return notFound('ไม่พบคู่ค้านี้');

    const lastPrices = await prisma.partnerLastPrice.findMany({
      where: { partnerId: partner.id },
      include: { item: { select: { id: true, sku: true, name: true, unit: true, salePrice: true } } },
      orderBy: { lastDate: 'desc' },
      take: 20,
    });
    return ok({ partner, lastPrices });
  } catch (err) {
    return routeError('[api/partners/:id GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'partner.manage');
  if (response) return response;
  const { id } = await params;
  if (!isUuid(id)) return notFound('ไม่พบคู่ค้านี้');

  const body = await readJson(request);
  const { data, error } = partnerInput(body);
  if (error) return badRequest(error);
  if (body && 'type' in body) {
    if (!PARTNER_TYPES[body.type]) return badRequest('ประเภทคู่ค้าไม่ถูกต้อง');
    data.type = body.type;
  }
  if (!Object.keys(data).length) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const partner = await prisma.partner.findUnique({ where: { id } });
    if (!partner) return notFound('ไม่พบคู่ค้านี้');
    if (!ownsCompany(session, partner.companyId, 'partner.manage')) return forbidden();

    const updated = await prisma.partner.update({ where: { id }, data });
    await writeAudit({
      session,
      action: 'partner.update',
      entityType: 'partner',
      entityId: id,
      before: Object.fromEntries(Object.keys(data).map((k) => [k, partner[k]])),
      after: data,
      companyId: partner.companyId,
      request,
    });
    return ok({ partner: updated });
  } catch (err) {
    if (err?.code === 'P2002') return badRequest('รหัสคู่ค้านี้ซ้ำกับรายอื่น');
    return routeError('[api/partners/:id PATCH]', err);
  }
}
