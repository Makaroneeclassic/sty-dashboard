/**
 * POST /api/film/:resource — เพิ่มรุ่นฟิล์ม / แบรนด์คู่แข่ง / แพ็กเกจของเรา
 *   resource = products | brands | packages · body ต้องมี companyId
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { filmCompanyFor } from '@/lib/film';
import { FILM_RESOURCES } from '@/lib/film-resources';
import { created, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'film.manage');
  if (response) return response;
  const { resource } = await params;
  const def = FILM_RESOURCES[resource];
  if (!def) return notFound();
  const body = (await readJson(request)) ?? {};

  try {
    const companyId = await filmCompanyFor(session, body.companyId, 'film.manage', ownsCompany);
    if (!companyId) return forbidden('บริษัทนี้ยังไม่ได้เปิดใช้ธุรกิจฟิล์ม หรือไม่มีสิทธิ์');

    const data = def.parse(body, true);
    if (typeof data === 'string') return badRequest(data);
    if (resource === 'packages' && data.productId) {
      const ok = await prisma.filmProduct.findFirst({ where: { id: data.productId, companyId }, select: { id: true } });
      if (!ok) return badRequest('ไม่พบรุ่นฟิล์มที่เลือก');
    }

    const { packages, ...rest } = data;
    const row = await prisma[def.model].create({
      data: { ...rest, companyId, ...(packages ? { packages: { create: packages } } : {}) },
    });
    await writeAudit({
      session,
      action: `film.${resource}.create`,
      entityType: `film_${resource}`,
      entityId: row.id,
      after: { name: row.name },
      companyId,
      request,
    });
    return created({ row });
  } catch (err) {
    if (err?.code === 'P2002') return badRequest(`มี${def.label}ชื่อนี้อยู่แล้ว`);
    return routeError(`[api/film/${resource} POST]`, err);
  }
}
