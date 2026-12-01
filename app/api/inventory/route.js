/**
 * GET  /api/inventory        — รายการในคลัง (?filter=low เฉพาะที่ถึงจุดสั่งซื้อ)
 * POST /api/inventory        — เพิ่มรายการใหม่
 *
 * การเคลื่อนไหวของสต๊อกอยู่ที่ /api/inventory/:id/movements — แยกออกมาเพราะเป็นคนละ
 * เรื่องกัน: ที่นี่คือ "มีของอะไรในคลังบ้าง" ที่โน่นคือ "ของเข้าออกเมื่อไหร่เท่าไหร่"
 */

import { prisma } from '@/lib/db';
import { authorize, crossCompany } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { isLowStock, stockValue, ITEM_TYPES, DEFAULT_ITEM_TYPE } from '@/lib/inventory';
import { isPhotoKey, photoUrl } from '@/lib/photos';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, conflict, forbidden, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'inventory.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const filter = searchParams.get('filter');
  const query = searchParams.get('q')?.trim();

  try {
    const items = await prisma.inventoryItem.findMany({
      where: {
        ...await viewScope(session, 'inventory.view'),
        isActive: true,
        ...(query
          ? {
              OR: [
                { name: { contains: query, mode: 'insensitive' } },
                { sku: { contains: query, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { sku: 'asc' },
      take: 500,
    });

    // จุดสั่งซื้อเทียบกันในโค้ด ไม่ใช่ใน SQL เพราะ Prisma เทียบคอลัมน์กับคอลัมน์
    // ในเงื่อนไข where ไม่ได้ จำนวนรายการในคลังอยู่ระดับหลักร้อย จึงไม่คุ้มที่จะ
    // เขียน raw query เพื่อประหยัดตรงนี้
    const filtered = filter === 'low' ? items.filter(isLowStock) : items;

    return ok({
      items: filtered.map((i) => ({ ...i, imageUrl: photoUrl(i.imageKey) })),
      summary: {
        total: items.length,
        lowStock: items.filter(isLowStock).length,
        value: stockValue(items),
      },
    });
  } catch (err) {
    return routeError('[api/inventory GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'inventory.manage');
  if (response) return response;

  const body = await readJson(request);
  if (!body?.sku?.trim()) return badRequest('กรุณากรอกรหัสสินค้า (SKU)');
  if (!body?.name?.trim()) return badRequest('กรุณากรอกชื่อรายการ');

  const reorderPoint = Number(body.reorderPoint ?? 0);
  if (!Number.isFinite(reorderPoint) || reorderPoint < 0) {
    return badRequest('จุดสั่งซื้อซ้ำต้องเป็นตัวเลขไม่ติดลบ');
  }

  /**
   * เลือกได้ว่าเป็นทรัพย์สินของบริษัทไหน
   *
   * ของหลายอย่างในเครือถูกซื้อในนามบริษัทหนึ่งแต่ไปใช้อีกที่ ทะเบียนทรัพย์สินจึงต้อง
   * ระบุเจ้าของได้ตอนบันทึก ไม่ใช่ผูกกับบริษัทที่คนกรอกสังกัดเสมอ — ไม่งั้นแอดมิน
   * ส่วนกลางบันทึกของให้บริษัทอื่นไม่ได้เลย ต้องไปสลับบัญชีหรือปล่อยให้ลงผิดบริษัท
   *
   * เลือกข้ามบริษัทได้เฉพาะคนที่สิทธิ์ inventory.manage เป็นระดับ "ทุกบริษัท"
   * คนอื่นส่งอะไรมาก็ลงบริษัทตัวเองเสมอ
   */
  let companyId = session.companyId;
  if (body.companyId && body.companyId !== session.companyId) {
    if (!crossCompany(session, 'inventory.manage')) {
      return forbidden('ไม่มีสิทธิ์บันทึกทรัพย์สินให้บริษัทอื่น');
    }
    const target = await prisma.company.findFirst({
      where: { id: body.companyId, isActive: true },
      select: { id: true },
    });
    if (!target) return badRequest('ไม่พบบริษัทที่เลือก');
    companyId = target.id;
  }

  try {
    const item = await prisma.inventoryItem.create({
      data: {
        companyId,
        sku: body.sku.trim().toUpperCase(),
        name: body.name.trim(),
        unit: body.unit?.trim() || 'ชิ้น',
        category: body.category?.trim() || null,
        itemType: ITEM_TYPES[body.itemType] ? body.itemType : DEFAULT_ITEM_TYPE,
        // ยอดตั้งต้นเป็น 0 เสมอ — ของที่มีอยู่แล้วให้บันทึกผ่าน "รับเข้า"
        // เพื่อให้ทุกชิ้นในคลังมีที่มาที่ตรวจย้อนได้
        quantity: 0,
        reorderPoint,
        unitCost: body.unitCost != null && body.unitCost !== '' ? Number(body.unitCost) : null,
        location: body.location?.trim() || null,
        // รับเฉพาะ key ที่อยู่ใต้บริษัทของผู้เรียก — ค่านี้มาจากฝั่งหน้าเว็บ
        // รูปต้องอยู่ใต้บริษัทของคนอัปโหลด (คนละบริษัทกับเจ้าของทรัพย์สินได้)
        imageKey: isPhotoKey(body.imageKey, session.companyId) ? body.imageKey : null,
      },
    });

    await writeAudit({
      session,
      action: 'inventory.item.create',
      entityType: 'inventory_item',
      entityId: item.id,
      after: { sku: item.sku, name: item.name },
      companyId: item.companyId,
      request,
    });

    return created({ item });
  } catch (err) {
    if (err?.code === 'P2002') return conflict(`รหัสสินค้า ${body.sku} มีอยู่แล้วในบริษัทนี้`);
    return routeError('[api/inventory POST]', err);
  }
}
