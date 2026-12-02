/**
 * GET /api/products/next-code?prefix=PRT — รหัสสินค้าถัดไปของตัวย่อนี้ (แสดงตัวอย่างในฟอร์ม ไม่จองเลข)
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { nextSku, SKU_PREFIX_RE } from '@/lib/shop';
import { ok, badRequest, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'product.manage');
  if (response) return response;
  const prefix = String(new URL(request.url).searchParams.get('prefix') ?? '').trim().toUpperCase();
  if (!SKU_PREFIX_RE.test(prefix)) return badRequest('ตัวย่อต้องเป็นตัวอักษรอังกฤษ 2–4 ตัว');
  try {
    const rows = await prisma.inventoryItem.findMany({
      where: { companyId: session.companyId, sku: { startsWith: `${prefix}SP` }, deletedAt: undefined },
      select: { sku: true },
    });
    return ok({ sku: nextSku(rows.map((r) => r.sku), prefix) });
  } catch (err) {
    return routeError('[api/products/next-code GET]', err);
  }
}
