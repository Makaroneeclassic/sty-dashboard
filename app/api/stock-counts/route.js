/**
 * GET  /api/stock-counts — รอบนับสต็อกทั้งหมด (ล่าสุดก่อน)
 * POST /api/stock-counts — เปิดรอบนับใหม่ { name, note? }
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'stock.count');
  if (response) return response;
  try {
    const counts = await prisma.stockCount.findMany({
      where: { companyId: session.companyId },
      include: { _count: { select: { lines: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return ok({ counts });
  } catch (err) {
    return routeError('[api/stock-counts GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'inventory.manage');
  if (response) return response;
  const body = await readJson(request);
  const name = String(body?.name ?? '').trim().slice(0, 120);
  if (!name) return badRequest('ตั้งชื่อรอบนับก่อน เช่น "นับยอดยกมา ธ.ค. 2569"');
  try {
    const count = await prisma.stockCount.create({
      data: {
        companyId: session.companyId,
        name,
        note: String(body?.note ?? '').trim().slice(0, 1000) || null,
        createdById: session.sub,
      },
    });
    await writeAudit({ session, action: 'stock.count.open', entityType: 'stock_count', entityId: count.id, after: { name }, request });
    return created({ count });
  } catch (err) {
    return routeError('[api/stock-counts POST]', err);
  }
}
