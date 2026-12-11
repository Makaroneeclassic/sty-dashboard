/**
 * POST   /api/stock-counts/:id/lines — ยิงนับ / แก้จำนวน
 *   { code, qty? }            ยิงบาร์โค้ด: บวกเพิ่ม qty (ค่าเริ่มต้น = จำนวนต่อการยิงของบาร์โค้ดนั้น)
 *   { code, peek: true }      ยิงบาร์โค้ด: แค่หาสินค้า + ยอดที่นับไว้แล้ว ยังไม่บวก (โหมด "สแกนแล้วกรอกจำนวน")
 *   { itemId, add }           บวก/ลบจำนวน (ติดลบ = ลด · ไม่ต่ำกว่า 0)
 *   { itemId, set }           กรอกจำนวนที่นับได้ทับเลย
 * DELETE /api/stock-counts/:id/lines?itemId= — เอาบรรทัดออก
 *
 * หลายคนยิงพร้อมกันได้: การบวกเพิ่มใช้ increment ในฐานข้อมูล ไม่ใช่อ่าน–บวก–เขียนในแอป
 * จึงไม่มีการยิงหายเมื่อสองเครื่องยิงสินค้าเดียวกันพร้อมกัน
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { lookupProduct } from '@/lib/product-lookup';
import { PRODUCT_TYPE } from '@/lib/shop';
import { ok, badRequest, notFound, readJson, routeError, isUuid } from '@/lib/json';

const MAX_QTY = 1_000_000;

async function openCount(session, id) {
  if (!isUuid(id)) return null;
  return prisma.stockCount.findFirst({ where: { id, companyId: session.companyId, status: 'open' } });
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'stock.count');
  if (response) return response;
  const { id } = await params;
  const body = await readJson(request);

  try {
    const count = await openCount(session, id);
    if (!count) return badRequest('รอบนับนี้ปิดแล้วหรือไม่มีอยู่');

    let item;
    let add = null;
    let set = null;
    if (body?.code) {
      const hit = await lookupProduct(companyScope(session, 'product.view'), body.code);
      if (!hit) return notFound(`ไม่พบสินค้ารหัส ${String(body.code).trim()}`);
      item = hit.item;
      if (body.peek) {
        const existing = await prisma.stockCountLine.findUnique({
          where: { countId_itemId: { countId: count.id, itemId: item.id } },
          select: { countedQty: true },
        });
        return ok({
          item: { id: item.id, sku: item.sku, name: item.name, unit: item.unit, quantity: item.quantity },
          countedQty: existing ? Number(existing.countedQty) : null,
          qtyPerScan: hit.qtyPerScan,
        });
      }
      add = body.qty != null && body.qty !== '' ? Number(body.qty) : hit.qtyPerScan;
      if (!Number.isFinite(add) || add <= 0 || add > MAX_QTY) return badRequest('จำนวนต่อการยิงไม่ถูกต้อง');
    } else if (isUuid(body?.itemId)) {
      item = await prisma.inventoryItem.findFirst({ where: { id: body.itemId, companyId: count.companyId, itemType: PRODUCT_TYPE } });
      if (!item) return notFound('ไม่พบสินค้านี้');
      if (body.add != null && body.add !== '') {
        add = Number(body.add);
        if (!Number.isFinite(add) || add === 0 || Math.abs(add) > MAX_QTY) return badRequest('จำนวนที่เพิ่ม/ลดไม่ถูกต้อง');
      } else {
        set = Number(body.set);
        if (!Number.isFinite(set) || set < 0 || set > MAX_QTY) return badRequest('จำนวนที่นับได้ต้องเป็นตัวเลข 0 ขึ้นไป');
      }
    } else {
      return badRequest('ยิงบาร์โค้ดหรือเลือกสินค้าก่อน');
    }

    const include = { item: { select: { id: true, sku: true, name: true, unit: true, quantity: true } } };
    let line = await prisma.stockCountLine.upsert({
      where: { countId_itemId: { countId: count.id, itemId: item.id } },
      // ลดของที่ยังไม่เคยนับ = 0 (นับติดลบไม่ได้)
      create: { countId: count.id, itemId: item.id, countedQty: add != null ? Math.max(0, add) : set, updatedById: session.sub },
      update: { countedQty: add != null ? { increment: add } : set, updatedById: session.sub },
      include,
    });
    // ลดเกินที่นับไว้ — ปัดเป็น 0 (increment ในฐานข้อมูลก่อน แล้วค่อยปัด กันสองเครื่องยิงพร้อมกันแล้วยอดหาย)
    if (Number(line.countedQty) < 0) {
      line = await prisma.stockCountLine.update({ where: { id: line.id }, data: { countedQty: 0 }, include });
    }
    return ok({ line, added: add });
  } catch (err) {
    return routeError('[api/stock-counts/:id/lines POST]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'stock.count');
  if (response) return response;
  const { id } = await params;
  const itemId = new URL(request.url).searchParams.get('itemId');
  if (!isUuid(itemId)) return badRequest('ไม่ได้ระบุสินค้า');
  try {
    const count = await openCount(session, id);
    if (!count) return badRequest('รอบนับนี้ปิดแล้วหรือไม่มีอยู่');
    await prisma.stockCountLine.deleteMany({ where: { countId: count.id, itemId } });
    return ok({ removed: itemId });
  } catch (err) {
    return routeError('[api/stock-counts/:id/lines DELETE]', err);
  }
}
