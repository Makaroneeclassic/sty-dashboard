/**
 * GET /api/lookup/products?q= — สินค้าสำหรับช่องค้นหาแบบเลือกได้ (components/LookupInput.js)
 * รวมสินค้าที่ปิดใช้งาน (isActive=false) ไว้ด้วย — หน้าจอติดป้าย "ไม่ใช้งาน"
 */

import { authorize, companyScope } from '@/lib/session';
import { lookupProducts } from '@/lib/lookup';
import { ok, routeError, isUuid } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'product.view');
  if (response) return response;
  const { searchParams } = new URL(request.url);
  try {
    const items = await lookupProducts(session, searchParams.get('q'), {
      limit: Number(searchParams.get('limit')) || 20,
      companyId: pickCompany(session, 'product.view', searchParams.get('company')),
    });
    return ok({ items });
  } catch (err) {
    return routeError('[api/lookup/products]', err);
  }
}

/**
 * บริษัทที่จะค้น — ฟอร์มที่ทำในนามบริษัทอื่นในเครือ (เช่น ใบขอซื้อ) ส่ง ?company= มาได้
 * แต่ใช้ได้เฉพาะเมื่อสิทธิ์เห็นทุกบริษัท ไม่งั้นบังคับเป็นบริษัทของผู้ใช้เสมอ
 */
function pickCompany(session, permission, requested) {
  const own = companyScope(session, permission).companyId ?? null;
  if (own) return own;
  return isUuid(requested ?? '') ? requested : null;
}
