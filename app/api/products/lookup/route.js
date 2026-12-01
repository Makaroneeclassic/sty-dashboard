/**
 * GET /api/products/lookup?code=… — หาสินค้าจากการยิงบาร์โค้ด
 *
 * เครื่องยิงแบบคีย์บอร์ดพิมพ์รหัสแล้วกด Enter ให้เอง หน้าเว็บจึงส่งสิ่งที่ยิงได้มาที่นี่
 * ลำดับการหา: บาร์โค้ดตรงทุกตัว → รหัสสินค้าตรงทุกตัว (ไม่สนตัวพิมพ์เล็กใหญ่)
 * ไม่ค้นแบบบางส่วน — ยิงแล้วต้องได้สินค้าตัวเดียวที่แน่นอน ถ้าไม่เจอให้ไปค้นด้วยชื่อ
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { PRODUCT_TYPE, productForViewer, normaliseBarcode } from '@/lib/shop';
import { ok, badRequest, notFound, routeError } from '@/lib/json';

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
    const byBarcode = await prisma.itemBarcode.findFirst({
      where: { ...scope, barcode: code, item: { itemType: PRODUCT_TYPE, deletedAt: null } },
      select: { qtyPerScan: true, unitLabel: true, item: { include } },
    });
    if (byBarcode) {
      return ok({
        item: productForViewer(byBarcode.item, session),
        matchedBy: 'barcode',
        qtyPerScan: byBarcode.qtyPerScan,
        unitLabel: byBarcode.unitLabel,
      });
    }

    const bySku = await prisma.inventoryItem.findFirst({
      where: { ...scope, itemType: PRODUCT_TYPE, sku: { equals: code, mode: 'insensitive' } },
      include,
    });
    if (bySku) return ok({ item: productForViewer(bySku, session), matchedBy: 'sku', qtyPerScan: 1, unitLabel: null });

    return notFound(`ไม่พบสินค้ารหัส ${code}`);
  } catch (err) {
    return routeError('[api/products/lookup GET]', err);
  }
}
