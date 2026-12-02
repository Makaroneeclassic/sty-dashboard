/**
 * GET /api/partners/:id/stats?year=2026 — ยอดซื้อ/ขายต่อปี และสินค้าที่ซื้อ/ขาย
 * ลูกค้า → ยอดที่ขายให้ · ผู้จำหน่าย → ยอดที่เราซื้อ (คู่ค้าแบบ both ส่งทั้งสองชุด)
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { partnerDetailStats } from '@/lib/partner-stats';
import { ok, notFound, routeError, isUuid } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'partner.view');
  if (response) return response;
  const { id } = await params;
  if (!isUuid(id)) return notFound('ไม่พบคู่ค้านี้');
  const y = Number(new URL(request.url).searchParams.get('year'));
  const year = Number.isInteger(y) && y > 2000 && y < 2200 ? y : null;
  try {
    const partner = await prisma.partner.findUnique({ where: { id }, select: { id: true, companyId: true, type: true } });
    if (!partner || !ownsCompany(session, partner.companyId, 'partner.view')) return notFound('ไม่พบคู่ค้านี้');
    const [sales, purchases] = await Promise.all([
      partner.type !== 'supplier' ? partnerDetailStats(partner.companyId, id, 'customer', year) : null,
      partner.type !== 'customer' ? partnerDetailStats(partner.companyId, id, 'supplier', year) : null,
    ]);
    return ok({ year, sales, purchases });
  } catch (err) {
    return routeError('[api/partners/:id/stats GET]', err);
  }
}
