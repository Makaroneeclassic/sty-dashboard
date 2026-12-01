/**
 * GET /api/products?q=&group=&page= — รายการสินค้าขายหน้าร้าน (ค้นด้วยชื่อ · รหัส · บาร์โค้ด)
 *
 * แบ่งหน้าที่เซิร์ฟเวอร์ — สินค้าจาก ProMaxx มีหลักพันรายการ โหลดทั้งหมดมาที่เบราว์เซอร์
 * ทุกครั้งจะช้าบนมือถือและเครื่องหน้าร้าน
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { PRODUCT_TYPE, PAGE_SIZE, productSearchWhere, productForViewer } from '@/lib/shop';
import { ok, routeError, isUuid } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'product.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const group = searchParams.get('group');

  const where = {
    ...companyScope(session, 'product.view'),
    itemType: PRODUCT_TYPE,
    isActive: true,
    ...productSearchWhere(searchParams.get('q')),
    ...(isUuid(group) ? { group: { OR: [{ id: group }, { parentId: group }] } } : {}),
  };

  try {
    const [items, total] = await Promise.all([
      prisma.inventoryItem.findMany({
        where,
        include: {
          group: { select: { id: true, name: true, parent: { select: { name: true } } } },
          barcodes: { select: { barcode: true }, take: 3 },
        },
        orderBy: { sku: 'asc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      prisma.inventoryItem.count({ where }),
    ]);
    return ok({ items: items.map((i) => productForViewer(i, session)), total, page, pageSize: PAGE_SIZE });
  } catch (err) {
    return routeError('[api/products GET]', err);
  }
}
