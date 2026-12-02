/**
 * GET  /api/products?q=&group=&page= — รายการสินค้าขายหน้าร้าน (ค้นด้วยชื่อ · รหัส · บาร์โค้ด)
 * POST /api/products — เพิ่มสินค้าใหม่ ออกรหัสแบบ PRTSP69274 ให้เอง (หรือระบุ sku เอง)
 *
 * แบ่งหน้าที่เซิร์ฟเวอร์ — สินค้าจาก ProMaxx มีหลักพันรายการ โหลดทั้งหมดมาที่เบราว์เซอร์
 * ทุกครั้งจะช้าบนมือถือและเครื่องหน้าร้าน
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { PRODUCT_TYPE, PAGE_SIZE, productSearchWhere, productForViewer, nextSku, SKU_PREFIX_RE, TAX_TYPES, parseMoney, normaliseBarcode, canSeeCost } from '@/lib/shop';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, conflict, readJson, routeError, isUuid } from '@/lib/json';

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

export async function POST(request) {
  const { session, response } = await authorize(request, 'product.manage');
  if (response) return response;
  const body = await readJson(request);
  const name = String(body?.name ?? '').trim().slice(0, 255);
  if (!name) return badRequest('กรอกชื่อสินค้า');
  const prefix = String(body?.prefix ?? '').trim().toUpperCase();
  const manualSku = String(body?.sku ?? '').trim().slice(0, 50);
  if (!manualSku && !SKU_PREFIX_RE.test(prefix)) return badRequest('ตัวย่อผู้จำหน่ายต้องเป็นตัวอักษรอังกฤษ 2–4 ตัว เช่น PRT');
  const salePrice = parseMoney(body?.salePrice);
  const unitCost = parseMoney(body?.unitCost);
  if (salePrice === undefined || unitCost === undefined) return badRequest('ราคา/ต้นทุนต้องเป็นตัวเลขไม่ติดลบ');
  if (unitCost != null && !canSeeCost(session)) return badRequest('ไม่มีสิทธิ์กำหนดต้นทุน');
  const companyId = session.companyId;

  try {
    let group = null;
    if (body?.groupId) {
      group = await prisma.itemGroup.findFirst({ where: { id: String(body.groupId), companyId } });
      if (!group) return badRequest('ไม่พบกลุ่มสินค้าที่เลือก');
    }
    const barcodeInput = normaliseBarcode(body?.barcode);

    // ออกรหัสในทรานแซกชัน — สองคนเพิ่มสินค้าตัวย่อเดียวกันพร้อมกัน ตัวหลังจะชน unique แล้วลองใหม่
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const item = await prisma.$transaction(async (tx) => {
          let sku = manualSku;
          if (!sku) {
            const rows = await tx.inventoryItem.findMany({
              where: { companyId, sku: { startsWith: `${prefix}SP` }, deletedAt: undefined },
              select: { sku: true },
            });
            sku = nextSku(rows.map((r) => r.sku), prefix);
          }
          const barcode = barcodeInput || sku;
          const taken = await tx.itemBarcode.findUnique({ where: { companyId_barcode: { companyId, barcode } }, include: { item: { select: { sku: true } } } });
          if (taken) throw Object.assign(new Error('x'), { userMessage: `บาร์โค้ด ${barcode} เป็นของสินค้า ${taken.item.sku} อยู่แล้ว` });
          return tx.inventoryItem.create({
            data: {
              companyId,
              itemType: PRODUCT_TYPE,
              sku,
              name,
              unit: String(body?.unit ?? '').trim().slice(0, 20) || 'ชิ้น',
              category: group?.name?.slice(0, 80) ?? null,
              groupId: group?.id ?? null,
              salePrice,
              unitCost,
              taxType: TAX_TYPES[body?.taxType] ? body.taxType : 'V',
              tracksStock: body?.tracksStock !== false,
              quantity: 0,
              barcodes: { create: { companyId, barcode } },
            },
            include: { barcodes: true },
          });
        });
        await writeAudit({ session, action: 'product.create', entityType: 'inventory_item', entityId: item.id, after: { sku: item.sku, name }, companyId, request });
        return created({ item: productForViewer(item, session) });
      } catch (err) {
        if (err?.userMessage) return badRequest(err.userMessage);
        if (err?.code === 'P2002' && !manualSku && attempt < 2) continue;
        if (err?.code === 'P2002') return conflict(`รหัสสินค้า ${manualSku || prefix} ซ้ำกับที่มีอยู่`);
        throw err;
      }
    }
    return conflict('ออกรหัสสินค้าไม่สำเร็จ ลองใหม่อีกครั้ง');
  } catch (err) {
    return routeError('[api/products POST]', err);
  }
}
