/**
 * GET /api/lookup/partners?q=&type=customer|supplier — ลูกค้า/ผู้จำหน่ายสำหรับช่องค้นหาแบบเลือกได้
 * คืนที่อยู่ออกบิลหลักมาด้วย — เลือกแล้วเติมฟอร์มได้ทันทีโดยไม่ต้องยิงซ้ำ
 */

import { authorize, companyScope } from '@/lib/session';
import { lookupPartners } from '@/lib/lookup';
import { ok, routeError, isUuid } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'partner.view');
  if (response) return response;
  const { searchParams } = new URL(request.url);
  try {
    const partners = await lookupPartners(session, searchParams.get('q'), {
      type: searchParams.get('type') || undefined,
      limit: Number(searchParams.get('limit')) || 20,
      companyId: pickCompany(session, 'partner.view', searchParams.get('company')),
    });
    return ok({ partners });
  } catch (err) {
    return routeError('[api/lookup/partners]', err);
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
