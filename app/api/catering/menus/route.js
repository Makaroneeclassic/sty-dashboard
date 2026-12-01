/**
 * GET  /api/catering/menus — ทะเบียนเมนู/เซตอาหาร พร้อมหมวดหมู่
 * POST /api/catering/menus — เพิ่มเมนูใหม่
 *
 * เมนูคือ "ตัวตั้ง" ของรายงานยอดขาย — ออเดอร์ผูก menuId ไว้ตอนเปิดงาน ยอดขาย
 * รายเมนูจึงรวมได้ถูกต้องแม้ชื่อที่พิมพ์บนใบเสนอราคาจะสะกดต่างกันไปในแต่ละใบ
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { menuFieldsOf, validateMenu, marginOf, nextMenuCode } from '@/lib/catering-menu';
import { writeAudit } from '@/lib/audit';
import { cateringCompanyId } from '@/lib/catering-company';
import { ok, created, badRequest, conflict, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'catering.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const query = searchParams.get('q')?.trim();
  const includeInactive = searchParams.get('all') === '1';
  const scope = await viewScope(session, 'catering.view');

  try {
    const [menus, categories] = await Promise.all([
      prisma.ctrMenu.findMany({
        where: {
          ...scope,
          deletedAt: null,
          ...(includeInactive ? {} : { isActive: true }),
          ...(query
            ? {
                OR: [
                  { name: { contains: query, mode: 'insensitive' } },
                  { menuCode: { contains: query, mode: 'insensitive' } },
                  { description: { contains: query, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        include: {
          category: { select: { id: true, name: true } },
          _count: { select: { orderItems: true } },
        },
        orderBy: [{ isActive: 'desc' }, { menuCode: 'asc' }],
        take: 400,
      }),
      prisma.ctrMenuCategory.findMany({
        where: { ...scope, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
    ]);

    return ok({ menus, categories });
  } catch (err) {
    return routeError('[api/catering/menus GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const body = await readJson(request);
  const fields = menuFieldsOf(body);
  const problem = validateMenu(fields);
  if (problem) return badRequest(problem);

  try {
    // เมนูอยู่บริษัทเดียวกับหมวดที่เลือก — หมวดเป็นตัวบอกว่ากำลังทำงานให้บริษัทไหน
    const picked = fields.categoryId
      ? await prisma.ctrMenuCategory.findFirst({
          where: { id: fields.categoryId },
          select: { id: true, companyId: true },
        })
      : null;
    const companyId = await cateringCompanyId(session, { hint: picked?.companyId });
    if (fields.categoryId && picked?.companyId !== companyId) return badRequest('ไม่พบหมวดเมนูที่เลือก');

    const twin = await prisma.ctrMenu.findFirst({
      where: { companyId, deletedAt: null, name: fields.name },
      select: { menuCode: true },
    });
    if (twin) return conflict(`มีเมนูชื่อนี้อยู่แล้ว (${twin.menuCode}) — แก้ไขรายการเดิมแทน`);

    const existing = await prisma.ctrMenu.findMany({
      where: { companyId },
      select: { menuCode: true },
    });

    const menu = await prisma.ctrMenu.create({
      data: {
        companyId,
        menuCode: body.menuCode?.trim() || nextMenuCode(existing.map((m) => m.menuCode)),
        ...fields,
        estimatedMargin: marginOf(fields),
      },
      include: { category: { select: { id: true, name: true } } },
    });

    await writeAudit({
      session,
      action: 'catering.menu.create',
      entityType: 'ctr_menu',
      entityId: String(menu.id),
      companyId,
      after: { menuCode: menu.menuCode, name: menu.name, unitPrice: Number(menu.unitPrice) },
      request,
    });

    return created({ menu });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('รหัสเมนูนี้ถูกใช้ไปแล้ว');
    return routeError('[api/catering/menus POST]', err);
  }
}
