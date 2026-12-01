/**
 * GET /api/products/lookup?code=… — หาสินค้าจากการยิงบาร์โค้ด
 *
 * เครื่องยิงแบบคีย์บอร์ดพิมพ์รหัสแล้วกด Enter ให้เอง หน้าเว็บจึงส่งสิ่งที่ยิงได้มาที่นี่
 * ลำดับการหา: บาร์โค้ดตรงทุกตัว → รหัสสินค้าตรงทุกตัว (ไม่สนตัวพิมพ์เล็กใหญ่)
 * ไม่ค้นแบบบางส่วน — ยิงแล้วต้องได้สินค้าตัวเดียวที่แน่นอน ถ้าไม่เจอให้ไปค้นด้วยชื่อ
 *
 * ถ้าข้อความมีอักษรไทยและหาไม่เจอ ลองแปลงจากแป้นเกษมณีกลับเป็นปุ่มอังกฤษอีกรอบ
 * (ยิงตอนแป้นค้างภาษาไทย — ดู lib/barcode-keyboard.js)
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { PRODUCT_TYPE, productForViewer, normaliseBarcode } from '@/lib/shop';
import { fromThaiLayout, hasThai } from '@/lib/barcode-keyboard';
import { ok, badRequest, notFound, routeError, isUuid } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'product.view');
  if (response) return response;

  const code = normaliseBarcode(new URL(request.url).searchParams.get('code'));
  if (!code) return badRequest('ไม่มีรหัสที่ยิงมา');

  const scope = companyScope(session, 'product.view');
  const include = {
    group: { select: { id: true, name: true, parent: { select: { name: true } } } },
    barcodes: { select: { id: true, barcode: true, unitLabel: true, qtyPerScan: true } },
  };

  try {
    const candidates = hasThai(code) ? [code, fromThaiLayout(code)] : [code];
    for (const candidate of candidates) {
      const hit = await findByCode(candidate);
      if (hit) {
        // หน้า POS ส่งลูกค้าที่เลือกมาด้วย — คืนราคาล่าสุดที่เคยขายให้รายนี้
        const partnerId = new URL(request.url).searchParams.get('partnerId');
        const last = isUuid(partnerId)
          ? await prisma.partnerLastPrice.findUnique({
              where: { partnerId_itemId: { partnerId, itemId: hit.item.id } },
              select: { lastPrice: true, lastDate: true },
            })
          : null;
        return ok({ ...hit, item: productForViewer(hit.item, session), scanned: candidate, lastPrice: last });
      }
    }
    return notFound(`ไม่พบสินค้ารหัส ${code}`);
  } catch (err) {
    return routeError('[api/products/lookup GET]', err);
  }

  async function findByCode(code) {
    const byBarcode = await prisma.itemBarcode.findFirst({
      where: { ...scope, barcode: { equals: code, mode: 'insensitive' }, item: { itemType: PRODUCT_TYPE, deletedAt: null } },
      select: { qtyPerScan: true, unitLabel: true, item: { include } },
    });
    if (byBarcode) {
      return { item: byBarcode.item, matchedBy: 'barcode', qtyPerScan: byBarcode.qtyPerScan, unitLabel: byBarcode.unitLabel };
    }

    const bySku = await prisma.inventoryItem.findFirst({
      where: { ...scope, itemType: PRODUCT_TYPE, sku: { equals: code, mode: 'insensitive' } },
      include,
    });
    return bySku ? { item: bySku, matchedBy: 'sku', qtyPerScan: 1, unitLabel: null } : null;
  }
}
