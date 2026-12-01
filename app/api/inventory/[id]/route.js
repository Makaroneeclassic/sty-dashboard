/**
 * PATCH  /api/inventory/:id — แก้ข้อมูลรายการในคลัง
 * DELETE /api/inventory/:id — เอารายการออกจากคลัง
 *
 * **แก้ยอดคงเหลือจากที่นี่ไม่ได้โดยตั้งใจ** — ยอดต้องมาจากการเคลื่อนไหวเสมอ
 * (ดูหลักการที่หัวไฟล์ lib/inventory.js) ถ้านับแล้วไม่ตรงให้ใช้ "ปรับยอดตามการนับจริง"
 * ที่ /api/inventory/:id/movements ซึ่งบังคับให้ระบุเหตุผลและทิ้งร่องรอยไว้
 *
 * ต้นทุนต่อหน่วยแก้ได้ เพราะบางครั้งราคาตั้งต้นที่กรอกไว้ผิดตั้งแต่แรก — แต่ถูกบันทึก
 * ลง audit log พร้อมค่าก่อน/หลัง เพราะมันเปลี่ยนมูลค่าคลังทั้งก้อนทันที
 *
 * ลบจริงเฉพาะรายการที่ไม่เคยมีการเคลื่อนไหว — ที่เคยมีของเข้าออกแล้วจะถูกปิดใช้งาน
 * แทน เพราะประวัติการเคลื่อนไหวและรายงานต้นทุนย้อนหลังอ้างถึงรายการนี้อยู่
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { ITEM_TYPES } from '@/lib/inventory';
import { isPhotoKey } from '@/lib/photos';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, conflict, notFound, forbidden, readJson, routeError } from '@/lib/json';

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'inventory.manage');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const item = await prisma.inventoryItem.findUnique({ where: { id } });
    if (!item) return notFound('ไม่พบรายการนี้ในคลัง');
    if (!ownsCompany(session, item.companyId, 'inventory.manage')) return forbidden();

    const data = {};

    if ('sku' in body) {
      const sku = String(body.sku ?? '').trim().toUpperCase();
      if (!sku) return badRequest('กรุณากรอกรหัสสินค้า (SKU)');
      data.sku = sku;
    }
    if ('name' in body) {
      const name = String(body.name ?? '').trim();
      if (!name) return badRequest('กรุณากรอกชื่อรายการ');
      data.name = name;
    }
    if ('unit' in body) data.unit = String(body.unit ?? '').trim() || 'ชิ้น';
    if ('itemType' in body) {
      if (!ITEM_TYPES[body.itemType]) return badRequest('ประเภทรายการไม่ถูกต้อง');
      data.itemType = body.itemType;
    }
    for (const key of ['category', 'location']) {
      if (key in body) data[key] = String(body[key] ?? '').trim() || null;
    }
    if ('reorderPoint' in body) {
      const n = Number(body.reorderPoint);
      if (!Number.isFinite(n) || n < 0) return badRequest('จุดสั่งซื้อซ้ำต้องเป็นตัวเลขไม่ติดลบ');
      data.reorderPoint = n;
    }
    if ('unitCost' in body) {
      if (body.unitCost === '' || body.unitCost == null) {
        data.unitCost = null;
      } else {
        const n = Number(body.unitCost);
        if (!Number.isFinite(n) || n < 0) return badRequest('ต้นทุนต่อหน่วยต้องเป็นตัวเลขไม่ติดลบ');
        data.unitCost = n;
      }
    }
    if ('imageKey' in body) {
      // รับเฉพาะ key ที่อยู่ใต้บริษัทของรายการนี้ — ค่านี้มาจากฝั่งหน้าเว็บ
      data.imageKey = body.imageKey && isPhotoKey(body.imageKey, item.companyId) ? body.imageKey : null;
    }
    if ('isActive' in body) data.isActive = Boolean(body.isActive);

    if (Object.keys(data).length === 0) return badRequest('ไม่มีอะไรเปลี่ยนแปลง');

    const updated = await prisma.inventoryItem.update({ where: { id }, data });

    await writeAudit({
      session,
      action: 'inventory.item.update',
      entityType: 'inventory_item',
      entityId: id,
      // เก็บเฉพาะช่องที่เปลี่ยนจริง เพื่อให้อ่าน audit แล้วเห็นว่าแก้อะไรไปทันที
      before: Object.fromEntries(Object.keys(data).map((k) => [k, serialisable(item[k])])),
      after: Object.fromEntries(Object.keys(data).map((k) => [k, serialisable(updated[k])])),
      companyId: item.companyId,
      request,
    });

    return ok({ item: updated });
  } catch (err) {
    if (err?.code === 'P2002') return conflict(`รหัสสินค้า ${body.sku} มีอยู่แล้วในบริษัทนี้`);
    return routeError('[api/inventory/:id PATCH]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'inventory.manage');
  if (response) return response;

  const { id } = await params;

  try {
    const item = await prisma.inventoryItem.findUnique({
      where: { id },
      include: { _count: { select: { movements: true } } },
    });
    if (!item) return notFound('ไม่พบรายการนี้ในคลัง');
    if (!ownsCompany(session, item.companyId, 'inventory.manage')) return forbidden();

    const used = item._count.movements > 0;

    if (used) {
      await prisma.inventoryItem.update({ where: { id }, data: { isActive: false } });
    } else {
      await prisma.inventoryItem.delete({ where: { id } });
    }

    await writeAudit({
      session,
      action: used ? 'inventory.item.disable' : 'inventory.item.delete',
      entityType: 'inventory_item',
      entityId: id,
      before: { sku: item.sku, name: item.name, quantity: Number(item.quantity), movements: item._count.movements },
      companyId: item.companyId,
      request,
    });

    return ok({
      deleted: !used,
      message: used
        ? `${item.name} เคยมีการเข้าออก ${item._count.movements} ครั้ง จึงถูกปิดใช้งานแทนการลบ — ประวัติและต้นทุนย้อนหลังยังอยู่ครบ`
        : `ลบ ${item.name} ออกจากคลังแล้ว`,
    });
  } catch (err) {
    return routeError('[api/inventory/:id DELETE]', err);
  }
}

/** Decimal ของ Prisma ต้องแปลงเป็นตัวเลขก่อนลง audit ไม่งั้นกลายเป็น object */
function serialisable(value) {
  if (value == null) return null;
  if (typeof value === 'object' && typeof value.toNumber === 'function') return value.toNumber();
  return value;
}
