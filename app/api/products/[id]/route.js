/**
 * GET   /api/products/:id — รายละเอียดสินค้า + บาร์โค้ด + ราคาล่าสุดที่ขายให้ลูกค้าแต่ละราย
 * PATCH /api/products/:id — แก้ข้อมูลสินค้า
 *
 * แก้ยอดคงเหลือที่นี่ไม่ได้ — ยอดมาจากการเคลื่อนไหวเสมอ (ดู lib/inventory.js)
 *
 * สินค้าที่มาจาก ProMaxx: ชื่อ หน่วย ราคา ต้นทุน กลุ่ม และประเภทภาษี จะถูกซิงค์ทับทุกคืน
 * ตราบที่ ProMaxx ยังเป็นระบบหลัก — แก้ได้ แต่หน้าจอเตือนไว้ ส่วนจุดสั่งซื้อซ้ำเป็นค่าของ
 * ระบบนี้ ไม่ถูกทับ
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { PRODUCT_TYPE, TAX_TYPES, productForViewer, canSeeCost, parseMoney } from '@/lib/shop';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError, isUuid } from '@/lib/json';

async function findProduct(id) {
  if (!isUuid(id)) return null;
  return prisma.inventoryItem.findFirst({
    where: { id, itemType: PRODUCT_TYPE },
    include: {
      group: { select: { id: true, name: true, parentId: true, parent: { select: { name: true } } } },
      barcodes: { select: { id: true, barcode: true, unitLabel: true, qtyPerScan: true }, orderBy: { createdAt: 'asc' } },
    },
  });
}

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'product.view');
  if (response) return response;
  const { id } = await params;

  try {
    const item = await findProduct(id);
    if (!item || !ownsCompany(session, item.companyId, 'product.view')) return notFound('ไม่พบสินค้านี้');

    const lastPrices = await prisma.partnerLastPrice.findMany({
      where: { itemId: item.id },
      include: { partner: { select: { id: true, code: true, name: true } } },
      orderBy: { lastDate: 'desc' },
      take: 10,
    });

    return ok({ item: productForViewer(item, session), lastPrices });
  } catch (err) {
    return routeError('[api/products/:id GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'product.manage');
  if (response) return response;
  const { id } = await params;
  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const item = await findProduct(id);
    if (!item) return notFound('ไม่พบสินค้านี้');
    if (!ownsCompany(session, item.companyId, 'product.manage')) return forbidden();

    const data = {};
    if ('name' in body) {
      const name = String(body.name ?? '').trim();
      if (!name) return badRequest('กรุณากรอกชื่อสินค้า');
      data.name = name.slice(0, 255);
    }
    if ('unit' in body) data.unit = String(body.unit ?? '').trim().slice(0, 20) || 'ชิ้น';
    if ('shortName' in body) data.shortName = String(body.shortName ?? '').trim().slice(0, 255) || null;
    for (const key of ['salePrice', 'legalPrice']) {
      if (key in body) {
        const v = parseMoney(body[key]);
        if (v === undefined) return badRequest('ราคาต้องเป็นตัวเลขไม่ติดลบ');
        data[key] = v;
      }
    }
    if ('unitCost' in body) {
      // แก้ต้นทุนได้เฉพาะคนที่เห็นต้นทุน — ไม่งั้นจะเขียนทับค่าที่ตัวเองมองไม่เห็น
      if (!canSeeCost(session)) return forbidden('ไม่มีสิทธิ์แก้ต้นทุนสินค้า');
      const v = parseMoney(body.unitCost);
      if (v === undefined) return badRequest('ต้นทุนต้องเป็นตัวเลขไม่ติดลบ');
      data.unitCost = v;
    }
    if ('reorderPoint' in body) {
      const v = Number(body.reorderPoint ?? 0);
      if (!Number.isFinite(v) || v < 0) return badRequest('จุดสั่งซื้อซ้ำต้องเป็นตัวเลขไม่ติดลบ');
      data.reorderPoint = v;
    }
    if ('taxType' in body) {
      if (!TAX_TYPES[body.taxType]) return badRequest('ประเภทภาษีไม่ถูกต้อง');
      data.taxType = body.taxType;
    }
    if ('isActive' in body) data.isActive = Boolean(body.isActive);
    if ('groupId' in body) {
      if (body.groupId) {
        const group = await prisma.itemGroup.findFirst({ where: { id: String(body.groupId), companyId: item.companyId } });
        if (!group) return badRequest('ไม่พบกลุ่มสินค้าที่เลือก');
        data.groupId = group.id;
        // ช่อง category เก็บชื่อกลุ่มไว้ให้หน้าคลังเดิมและไฟล์ส่งออกใช้
        data.category = group.name.slice(0, 80);
      } else {
        data.groupId = null;
      }
    }

    if (!Object.keys(data).length) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

    const updated = await prisma.inventoryItem.update({ where: { id: item.id }, data });
    const before = Object.fromEntries(Object.keys(data).map((k) => [k, item[k]]));
    await writeAudit({
      session,
      action: 'product.update',
      entityType: 'inventory_item',
      entityId: item.id,
      before,
      after: data,
      companyId: item.companyId,
      request,
    });

    return ok({ item: productForViewer({ ...item, ...updated }, session) });
  } catch (err) {
    return routeError('[api/products/:id PATCH]', err);
  }
}
