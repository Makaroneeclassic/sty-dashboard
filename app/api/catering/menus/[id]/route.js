/**
 * PATCH  /api/catering/menus/:id — แก้ไขเมนู
 * DELETE /api/catering/menus/:id — เลิกใช้เมนู
 *
 * ลบแบบ soft เสมอ — ออเดอร์เก่าอ้าง menuId แถวนี้อยู่ ลบจริงแล้วรายงานยอดขาย
 * ย้อนหลังจะหาชื่อเมนูไม่เจอ ซึ่งเป็นสิ่งเดียวที่ทะเบียนเมนูนี้มีไว้เพื่อ
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { menuFieldsOf, validateMenu, marginOf } from '@/lib/catering-menu';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, conflict, readJson, routeError } from '@/lib/json';

async function load(session, id) {
  return prisma.ctrMenu.findFirst({
    where: { id, ...companyScope(session, 'catering.view'), deletedAt: null },
  });
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const id = Number((await params).id);
  if (!Number.isInteger(id)) return notFound('ไม่พบเมนูนี้');

  const body = await readJson(request);
  const fields = menuFieldsOf(body);
  const problem = validateMenu(fields);
  if (problem) return badRequest(problem);

  try {
    const existing = await load(session, id);
    if (!existing) return notFound('ไม่พบเมนูนี้');

    if (fields.categoryId) {
      const category = await prisma.ctrMenuCategory.findFirst({
        where: { id: fields.categoryId, companyId: existing.companyId },
        select: { id: true },
      });
      if (!category) return badRequest('ไม่พบหมวดเมนูที่เลือก');
    }

    const twin = await prisma.ctrMenu.findFirst({
      where: { companyId: existing.companyId, deletedAt: null, name: fields.name, id: { not: id } },
      select: { menuCode: true },
    });
    if (twin) return conflict(`มีเมนูชื่อนี้อยู่แล้ว (${twin.menuCode})`);

    const menu = await prisma.ctrMenu.update({
      where: { id },
      data: { ...fields, estimatedMargin: marginOf(fields) },
      include: { category: { select: { id: true, name: true } } },
    });

    await writeAudit({
      session,
      action: 'catering.menu.update',
      entityType: 'ctr_menu',
      entityId: String(id),
      before: { name: existing.name, unitPrice: Number(existing.unitPrice) },
      after: { name: menu.name, unitPrice: Number(menu.unitPrice) },
      request,
    });

    return ok({ menu });
  } catch (err) {
    return routeError('[api/catering/menus/:id PATCH]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const id = Number((await params).id);
  if (!Number.isInteger(id)) return notFound('ไม่พบเมนูนี้');

  try {
    const existing = await load(session, id);
    if (!existing) return notFound('ไม่พบเมนูนี้');

    // เคยขายไปแล้ว = ปิดการใช้งานเฉย ๆ (ยังอยู่ในรายงาน) · ไม่เคยขายเลย = ลบทิ้งได้จริง
    const used = await prisma.ctrOrderItem.count({ where: { menuId: id } });

    if (used > 0) {
      await prisma.ctrMenu.update({ where: { id }, data: { isActive: false, deletedAt: new Date() } });
    } else {
      await prisma.ctrRecipe.deleteMany({ where: { menuId: id } }).catch(() => {});
      await prisma.ctrMenu.delete({ where: { id } });
    }

    await writeAudit({
      session,
      action: 'catering.menu.delete',
      entityType: 'ctr_menu',
      entityId: String(id),
      before: { menuCode: existing.menuCode, name: existing.name },
      after: { soft: used > 0, soldLines: used },
      request,
    });

    return ok({
      success: true,
      soft: used > 0,
      message:
        used > 0
          ? `เลิกใช้เมนู "${existing.name}" แล้ว — ยอดขายเดิม ${used} รายการยังอยู่ในรายงาน`
          : `ลบเมนู "${existing.name}" แล้ว`,
    });
  } catch (err) {
    if (err?.code === 'P2003') {
      return conflict('เมนูนี้ถูกอ้างถึงในข้อมูลอื่นอยู่ — ปิดการใช้งานแทนการลบ');
    }
    return routeError('[api/catering/menus/:id DELETE]', err);
  }
}
