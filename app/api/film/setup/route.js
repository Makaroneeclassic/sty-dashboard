/**
 * POST /api/film/setup { companyId } — เปิดใช้ธุรกิจฟิล์มให้บริษัท + ใส่ข้อมูลตั้งต้นจาก FilmCal
 *
 * รันซ้ำได้: สร้างเฉพาะสิ่งที่ยังไม่มี ไม่ทับต้นทุน/แพ็กเกจที่แก้ไว้แล้ว (ดู lib/film.setupFilm)
 */

import { authorize, ownsCompany } from '@/lib/session';
import { prisma } from '@/lib/db';
import { writeAudit } from '@/lib/audit';
import { setupFilm } from '@/lib/film';
import { ok, badRequest, forbidden, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'film.manage');
  if (response) return response;
  const body = await readJson(request);
  const companyId = body?.companyId ?? session.companyId;
  if (!ownsCompany(session, companyId, 'film.manage')) return forbidden();

  try {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
    if (!company) return badRequest('ไม่พบบริษัท');
    await setupFilm(companyId);
    await writeAudit({
      session,
      action: 'film.setup',
      entityType: 'company',
      entityId: companyId,
      after: { company: company.name },
      companyId,
      request,
    });
    return ok({ companyId });
  } catch (err) {
    return routeError('[api/film/setup POST]', err);
  }
}
