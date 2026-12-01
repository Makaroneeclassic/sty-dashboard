/**
 * PATCH  /api/film/:resource/:id — แก้รุ่นฟิล์ม / แบรนด์คู่แข่ง (รวมแพ็กเกจทั้งชุด) / แพ็กเกจของเรา
 * DELETE /api/film/:resource/:id — ลบ (รุ่นฟิล์มที่มีใบประเมินอ้างอยู่แล้วให้ปิดใช้งานแทน)
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { filmCompanyFor } from '@/lib/film';
import { FILM_RESOURCES } from '@/lib/film-resources';
import { ok, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

async function load(session, resource, id) {
  const def = FILM_RESOURCES[resource];
  if (!def) return { error: notFound() };
  const row = await prisma[def.model].findUnique({ where: { id } });
  if (!row) return { error: notFound(`ไม่พบ${def.label}นี้`) };
  const companyId = await filmCompanyFor(session, row.companyId, 'film.manage', ownsCompany);
  if (!companyId) return { error: forbidden() };
  return { def, row };
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'film.manage');
  if (response) return response;
  const { resource, id } = await params;
  const body = (await readJson(request)) ?? {};

  try {
    const { def, row, error } = await load(session, resource, id);
    if (error) return error;
    const data = def.parse(body, false);
    if (typeof data === 'string') return badRequest(data);
    if (resource === 'packages' && data.productId) {
      const found = await prisma.filmProduct.findFirst({ where: { id: data.productId, companyId: row.companyId }, select: { id: true } });
      if (!found) return badRequest('ไม่พบรุ่นฟิล์มที่เลือก');
    }

    const { packages, ...rest } = data;
    const updated = await prisma.$transaction(async (tx) => {
      if (packages) {
        await tx.filmBrandPackage.deleteMany({ where: { brandId: id } });
        if (packages.length) await tx.filmBrandPackage.createMany({ data: packages.map((p) => ({ ...p, brandId: id })) });
      }
      return tx[def.model].update({ where: { id }, data: rest });
    });

    await writeAudit({
      session,
      action: `film.${resource}.update`,
      entityType: `film_${resource}`,
      entityId: id,
      after: { ...rest, ...(packages ? { packages: packages.length } : {}) },
      companyId: row.companyId,
      request,
    });
    return ok({ row: updated });
  } catch (err) {
    if (err?.code === 'P2002') return badRequest('ชื่อนี้ซ้ำกับที่มีอยู่แล้ว');
    return routeError(`[api/film/${resource}/:id PATCH]`, err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'film.manage');
  if (response) return response;
  const { resource, id } = await params;

  try {
    const { def, row, error } = await load(session, resource, id);
    if (error) return error;
    if (resource === 'products') {
      const used = await prisma.filmEstimate.count({ where: { productId: id } });
      if (used > 0) return badRequest('รุ่นนี้มีใบประเมินอ้างอยู่แล้ว — ปิดใช้งานแทนการลบ');
    }
    await prisma[def.model].delete({ where: { id } });
    await writeAudit({
      session,
      action: `film.${resource}.delete`,
      entityType: `film_${resource}`,
      entityId: id,
      before: { name: row.name },
      companyId: row.companyId,
      request,
    });
    return ok({ deleted: true });
  } catch (err) {
    return routeError(`[api/film/${resource}/:id DELETE]`, err);
  }
}
