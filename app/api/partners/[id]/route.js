/**
 * GET   /api/partners/:id — รายละเอียดคู่ค้า + ที่อยู่ + สินค้าที่เคยซื้อ (ราคาล่าสุด)
 * PATCH /api/partners/:id — แก้ข้อมูลคู่ค้า
 *   address?: { addressLine, province, postalCode } — ที่อยู่ออกบิลหลัก (แก้ตัวที่เป็นค่าเริ่มต้น ไม่มีก็สร้าง)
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
  // ที่อยู่ออกบิลหลัก — หน้า POS แก้ได้ตอนลูกค้าขอใบกำกับภาษีแต่ในทะเบียนยังไม่มีที่อยู่
  const addr =
    body?.address && typeof body.address === 'object'
      ? {
          addressLine: String(body.address.addressLine ?? '').trim().slice(0, 1000) || null,
          province: String(body.address.province ?? '').trim().slice(0, 100) || null,
          postalCode: String(body.address.postalCode ?? '').replace(/\D/g, '').slice(0, 10) || null,
        }
      : null;
  if (!Object.keys(data).length && !addr) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const partner = await prisma.partner.findUnique({ where: { id } });
    if (!partner) return notFound('ไม่พบคู่ค้านี้');
    if (!ownsCompany(session, partner.companyId, 'partner.manage')) return forbidden();

    const updated = await prisma.$transaction(async (tx) => {
      if (addr) {
        const current = await tx.partnerAddress.findFirst({
          where: { partnerId: id },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        });
        if (current) await tx.partnerAddress.update({ where: { id: current.id }, data: { ...addr, isDefault: true } });
        else if (addr.addressLine || addr.province || addr.postalCode) {
          await tx.partnerAddress.create({ data: { partnerId: id, kind: 'billing', isDefault: true, ...addr } });
        }
      }
      return Object.keys(data).length ? tx.partner.update({ where: { id }, data }) : tx.partner.findUnique({ where: { id } });
    });
    await writeAudit({
      session,
      action: 'partner.update',
      entityType: 'partner',
      entityId: id,
      before: Object.fromEntries(Object.keys(data).map((k) => [k, partner[k]])),
      after: addr ? { ...data, address: addr } : data,
      companyId: partner.companyId,
      request,
    });
    return ok({ partner: updated });
  } catch (err) {
    if (err?.code === 'P2002') return badRequest('รหัสคู่ค้านี้ซ้ำกับรายอื่น');
    return routeError('[api/partners/:id PATCH]', err);
  }
}
