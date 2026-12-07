/**
 * GET /api/lookup/products?q= — สินค้าสำหรับช่องค้นหาแบบเลือกได้ (components/LookupInput.js)
 * รวมสินค้าที่ปิดใช้งาน (isActive=false) ไว้ด้วย — หน้าจอติดป้าย "ไม่ใช้งาน"
 */

import { authorize, companyScope } from '@/lib/session';
import { lookupProducts } from '@/lib/lookup';
import { ok, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'product.view');
  if (response) return response;
  const { searchParams } = new URL(request.url);
  try {
    const items = await lookupProducts(session, searchParams.get('q'), {
      limit: Number(searchParams.get('limit')) || 20,
      companyId: companyScope(session, 'product.view').companyId ?? null,
    });
    return ok({ items });
  } catch (err) {
    return routeError('[api/lookup/products]', err);
  }
}
