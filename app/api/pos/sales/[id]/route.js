/**
 * GET /api/pos/sales/:id — บิลพร้อมรายการ สำหรับพิมพ์สลิปซ้ำ
 */

import { prisma } from '@/lib/db';
import { warrantyQr } from '@/lib/warranty';
import { printCompanyOf } from '@/lib/pos';
import { authorize } from '@/lib/session';
import { ok, notFound, routeError, isUuid } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'pos.sell');
  if (response) return response;
  const { id } = await params;
  if (!isUuid(id)) return notFound('ไม่พบบิลนี้');
  try {
    const doc = await prisma.salesDocument.findFirst({
      where: { id, companyId: session.companyId },
      include: {
        items: { orderBy: { sortOrder: 'asc' }, include: { item: { select: { sku: true } } } },
        createdBy: { select: { fullName: true } },
      },
    });
    if (!doc) return notFound('ไม่พบบิลนี้');
    const company = await prisma.company.findUnique({ where: { id: doc.companyId }, select: { cashReceiptPlain: true, lineOfficialId: true } });
    // QR หน้ารับประกัน — เฉพาะบิลที่แนบรูปใบรับประกันแล้ว (ใบลดหนี้/บิลไม่มีประกันได้ null)
    const warrantyQrSvg = (await warrantyQr(doc, { onlyWithPhotos: true }))?.svg ?? null;
    return ok({ doc: { ...doc, warrantyQrSvg, printCompany: printCompanyOf(company) } });
  } catch (err) {
    return routeError('[api/pos/sales/:id GET]', err);
  }
}
