/**
 * GET /api/lookup/partners?q=&type=customer|supplier — ลูกค้า/ผู้จำหน่ายสำหรับช่องค้นหาแบบเลือกได้
 * คืนที่อยู่ออกบิลหลักมาด้วย — เลือกแล้วเติมฟอร์มได้ทันทีโดยไม่ต้องยิงซ้ำ
 */

import { authorize, companyScope } from '@/lib/session';
import { lookupPartners } from '@/lib/lookup';
import { ok, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'partner.view');
  if (response) return response;
  const { searchParams } = new URL(request.url);
  try {
    const partners = await lookupPartners(session, searchParams.get('q'), {
      type: searchParams.get('type') || undefined,
      limit: Number(searchParams.get('limit')) || 20,
      companyId: companyScope(session, 'partner.view').companyId ?? null,
    });
    return ok({ partners });
  } catch (err) {
    return routeError('[api/lookup/partners]', err);
  }
}
