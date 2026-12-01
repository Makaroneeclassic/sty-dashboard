/**
 * GET /api/pos/sales/:id — บิลพร้อมรายการ สำหรับพิมพ์สลิปซ้ำ
 */

import { prisma } from '@/lib/db';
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
        items: { orderBy: { sortOrder: 'asc' } },
        createdBy: { select: { fullName: true } },
      },
    });
    if (!doc) return notFound('ไม่พบบิลนี้');
    return ok({ doc });
  } catch (err) {
    return routeError('[api/pos/sales/:id GET]', err);
  }
}
