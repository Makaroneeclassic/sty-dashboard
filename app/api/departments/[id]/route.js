/**
 * PATCH  /api/departments/:id — แก้ชื่อ / รหัส / สถานะทีมตัดต่อ
 * DELETE /api/departments/:id — ลบแผนก
 *
 * ลบได้เฉพาะแผนกที่ไม่มีพนักงานและไม่มีใบขอซื้ออ้างถึงอยู่ — ไม่ใช่เพราะฐานข้อมูล
 * ห้าม แต่เพราะการลบแผนกที่ยังมีคนอยู่ทำให้พนักงานกลุ่มนั้นกลายเป็น "ไม่มีแผนก"
 * เงียบ ๆ แล้วรายงานแยกตามแผนกก็เพี้ยนตามโดยไม่มีใครรู้ว่าเกิดอะไรขึ้น
 *
 * ทางที่ถูกคือย้ายคนออกก่อน ระบบจึงบอกจำนวนที่ต้องย้ายมาให้ด้วย
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, conflict, notFound, readJson, routeError } from '@/lib/json';

async function load(session, id) {
  return prisma.department.findFirst({
    where: { id, ...companyScope(session, 'company.profile.view') },
    include: { _count: { select: { employees: true, purchaseRequests: true } } },
  });
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'company.profile.edit');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  try {
    const existing = await load(session, id);
    if (!existing) return notFound('ไม่พบแผนกนี้');

    const data = {};
    if (typeof body?.name === 'string') {
      const name = body.name.trim().slice(0, 120);
      if (!name) return badRequest('กรุณากรอกชื่อแผนก');
      data.name = name;
    }
    if ('code' in (body ?? {})) data.code = String(body.code ?? '').trim().slice(0, 30) || null;
    if (typeof body?.isVideoTeam === 'boolean') data.isVideoTeam = body.isVideoTeam;

    if (Object.keys(data).length === 0) return badRequest('ไม่มีข้อมูลที่จะแก้ไข');

    const department = await prisma.department.update({ where: { id }, data });

    await writeAudit({
      session,
      action: 'department.update',
      entityType: 'department',
      entityId: id,
      before: { name: existing.name, isVideoTeam: existing.isVideoTeam },
      after: { name: department.name, isVideoTeam: department.isVideoTeam },
      companyId: existing.companyId,
      request,
    });

    return ok({ department: { ...department, employeeCount: existing._count.employees } });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('มีแผนกชื่อนี้อยู่แล้ว');
    return routeError('[api/departments/:id PATCH]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'company.profile.edit');
  if (response) return response;

  const { id } = await params;

  try {
    const existing = await load(session, id);
    if (!existing) return notFound('ไม่พบแผนกนี้');

    if (existing._count.employees > 0) {
      return conflict(
        `แผนกนี้ยังมีพนักงานอยู่ ${existing._count.employees} คน — ย้ายไปแผนกอื่นก่อนแล้วค่อยลบ`
      );
    }
    if (existing._count.purchaseRequests > 0) {
      return conflict(
        `แผนกนี้ถูกอ้างถึงในใบขอซื้อ ${existing._count.purchaseRequests} ใบ — ลบไม่ได้เพราะประวัติจะขาด`
      );
    }

    await prisma.department.delete({ where: { id } });

    await writeAudit({
      session,
      action: 'department.delete',
      entityType: 'department',
      entityId: id,
      before: { name: existing.name },
      companyId: existing.companyId,
      request,
    });

    return ok({ success: true, message: `ลบแผนก "${existing.name}" แล้ว` });
  } catch (err) {
    return routeError('[api/departments/:id DELETE]', err);
  }
}
