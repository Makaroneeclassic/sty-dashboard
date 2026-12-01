/**
 * POST   /api/catering/menu-categories      — เพิ่มหมวดเมนู
 * DELETE /api/catering/menu-categories?id=  — ลบหมวด (เมนูในหมวดจะกลายเป็นไม่มีหมวด)
 *
 * หมวดมีไว้จัดกลุ่มรายงานเท่านั้น (ชุดปิ่นโต · อาหารว่าง · เครื่องดื่ม) จึงไม่มีฟิลด์
 * อะไรนอกจากชื่อกับลำดับ — รายละเอียดทั้งหมดอยู่ที่ตัวเมนู
 *
 * รายการหมวดอ่านได้จาก GET /api/catering/menus ซึ่งส่งมาคู่กับเมนูอยู่แล้ว
 * จึงไม่มี GET ซ้ำที่นี่ให้ต้องคอยดูแลให้ตรงกันสองที่
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { cateringCompanyId } from '@/lib/catering-company';
import { ok, created, badRequest, conflict, notFound, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const body = await readJson(request);
  const name = String(body?.name ?? '').trim().slice(0, 64);
  if (!name) return badRequest('กรุณากรอกชื่อหมวด');

  try {
    const code =
      String(body?.code ?? '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 32) || `CAT${Date.now().toString().slice(-6)}`;

    const companyId = await cateringCompanyId(session);
    const category = await prisma.ctrMenuCategory.create({
      data: {
        companyId,
        code,
        name,
        sortOrder: Number(body?.sortOrder) || 0,
      },
    });

    await writeAudit({
      session,
      action: 'catering.menuCategory.create',
      entityType: 'ctr_menu_category',
      entityId: String(category.id),
      companyId,
      after: { code: category.code, name: category.name },
      request,
    });

    return created({ category });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('มีหมวดรหัสนี้อยู่แล้ว');
    return routeError('[api/catering/menu-categories POST]', err);
  }
}

export async function DELETE(request) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const id = Number(new URL(request.url).searchParams.get('id'));
  if (!Number.isInteger(id)) return badRequest('ไม่พบหมวดที่จะลบ');

  try {
    const category = await prisma.ctrMenuCategory.findFirst({
      where: { id, ...companyScope(session, 'catering.view') },
    });
    if (!category) return notFound('ไม่พบหมวดนี้');

    // เมนูในหมวดไม่ถูกลบตาม แค่หลุดหมวด — ลบหมวดแล้วเมนูหายไปด้วยคือความประหลาดใจที่ไม่มีใครอยากเจอ
    const moved = await prisma.ctrMenu.updateMany({
      where: { categoryId: id },
      data: { categoryId: null },
    });
    await prisma.ctrMenuCategory.delete({ where: { id } });

    await writeAudit({
      session,
      action: 'catering.menuCategory.delete',
      entityType: 'ctr_menu_category',
      entityId: String(id),
      before: { name: category.name },
      after: { movedMenus: moved.count },
      request,
    });

    return ok({
      success: true,
      message:
        moved.count > 0
          ? `ลบหมวด "${category.name}" แล้ว — เมนู ${moved.count} รายการย้ายไปเป็นไม่มีหมวด`
          : `ลบหมวด "${category.name}" แล้ว`,
    });
  } catch (err) {
    return routeError('[api/catering/menu-categories DELETE]', err);
  }
}
