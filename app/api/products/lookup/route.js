/**
 * GET /api/products/lookup?code=…[&partnerId=…] — หาสินค้าจากการยิงบาร์โค้ด
 *
 * ตรรกะการหาอยู่ที่ lib/product-lookup.js (ใช้ร่วมกับหน้านับสต็อก)
 * หน้า POS ส่งลูกค้าที่เลือกมาด้วย — คืนราคาล่าสุดที่เคยขายให้รายนี้
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { productForViewer, normaliseBarcode } from '@/lib/shop';
import { lookupProduct } from '@/lib/product-lookup';
import { ok, badRequest, notFound, routeError, isUuid } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'product.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const code = normaliseBarcode(searchParams.get('code'));
  if (!code) return badRequest('ไม่มีรหัสที่ยิงมา');

  try {
    const hit = await lookupProduct(companyScope(session, 'product.view'), code);
    if (!hit) return notFound(`ไม่พบสินค้ารหัส ${code}`);

    const partnerId = searchParams.get('partnerId');
    const last = isUuid(partnerId)
      ? await prisma.partnerLastPrice.findUnique({
          where: { partnerId_itemId: { partnerId, itemId: hit.item.id } },
          select: { lastPrice: true, lastDate: true },
        })
      : null;
    return ok({ ...hit, item: productForViewer(hit.item, session), lastPrice: last });
  } catch (err) {
    return routeError('[api/products/lookup GET]', err);
  }
}
