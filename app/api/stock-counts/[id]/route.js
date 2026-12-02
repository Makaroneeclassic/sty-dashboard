/**
 * GET   /api/stock-counts/:id — รอบนับพร้อมทุกบรรทัด
 * PATCH /api/stock-counts/:id — { status: 'cancelled' } ยกเลิกรอบที่ยังไม่ได้บันทึก
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, readJson, routeError, isUuid } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'stock.count');
  if (response) return response;
  const { id } = await params;
  if (!isUuid(id)) return notFound('ไม่พบรอบนับนี้');
  try {
    const count = await prisma.stockCount.findFirst({
      where: { id, companyId: session.companyId },
      include: {
        lines: {
          include: { item: { select: { id: true, sku: true, name: true, unit: true, quantity: true } } },
          orderBy: { updatedAt: 'desc' },
        },
      },
    });
    if (!count) return notFound('ไม่พบรอบนับนี้');
    return ok({ count });
  } catch (err) {
    return routeError('[api/stock-counts/:id GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'inventory.manage');
  if (response) return response;
  const { id } = await params;
  const body = await readJson(request);
  if (body?.status !== 'cancelled') return badRequest('แก้ได้เฉพาะการยกเลิกรอบนับ');
  try {
    const updated = await prisma.stockCount.updateMany({
      where: { id, companyId: session.companyId, status: 'open' },
      data: { status: 'cancelled' },
    });
    if (!updated.count) return badRequest('ยกเลิกได้เฉพาะรอบที่ยังไม่ได้บันทึกยอด');
    await writeAudit({ session, action: 'stock.count.cancel', entityType: 'stock_count', entityId: id, request });
    return ok({ status: 'cancelled' });
  } catch (err) {
    return routeError('[api/stock-counts/:id PATCH]', err);
  }
}
