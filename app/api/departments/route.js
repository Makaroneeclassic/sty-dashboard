/**
 * GET  /api/departments — แผนกทั้งหมดของบริษัท พร้อมจำนวนพนักงานในแต่ละแผนก
 * POST /api/departments — เพิ่มแผนกใหม่
 *
 * แผนกเป็นข้อมูลตั้งต้นที่ถูกอ้างจากสามที่: ข้อมูลการจ้างของพนักงาน ฟอร์มเพิ่มพนักงานใหม่
 * และใบขอซื้อ — เพิ่มที่นี่ที่เดียวแล้วขึ้นครบทุกที่ ไม่ต้องไปแก้ทีละหน้า
 *
 * ชื่อแผนกเป็น unique ต่อบริษัท (ตามที่ schema กำหนด) การเพิ่มชื่อซ้ำจึงตอบ 409
 * พร้อมบอกให้ไปแก้ของเดิม ดีกว่าปล่อยให้มีสองแผนกชื่อเดียวกันแล้วพนักงานกระจายกันอยู่
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, conflict, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'company.profile.view');
  if (response) return response;

  try {
    const departments = await prisma.department.findMany({
      where: await viewScope(session, 'company.profile.view'),
      include: {
        _count: { select: { employees: true } },
        // owner เห็นแผนกของทุกบริษัท ซึ่งตั้งชื่อเหมือนกันเป็นปกติ (ทุกบริษัทมี "ฝ่ายบุคคล")
        // ถ้าไม่ส่งชื่อบริษัทไปด้วย หน้าจอจะดูเหมือนมีแผนกซ้ำกันทั้งหมด
        company: { select: { id: true, name: true, code: true } },
      },
      orderBy: [{ company: { code: 'asc' } }, { name: 'asc' }],
    });

    return ok({
      departments: departments.map(({ _count, ...d }) => ({ ...d, employeeCount: _count.employees })),
    });
  } catch (err) {
    return routeError('[api/departments GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'company.profile.edit');
  if (response) return response;

  const body = await readJson(request);
  const name = String(body?.name ?? '').trim().slice(0, 120);
  if (!name) return badRequest('กรุณากรอกชื่อแผนก');

  // owner/บริหาร เพิ่มแผนกให้บริษัทไหนก็ได้ คนอื่นได้เฉพาะบริษัทตัวเอง
  const crossCompany = session.role === 'owner' || session.role === 'management';
  const companyId = body?.companyId && crossCompany ? body.companyId : session.companyId;

  try {
    const department = await prisma.department.create({
      data: {
        companyId,
        name,
        code: String(body?.code ?? '').trim().slice(0, 30) || null,
        isVideoTeam: Boolean(body?.isVideoTeam),
      },
    });

    await writeAudit({
      session,
      action: 'department.create',
      entityType: 'department',
      entityId: department.id,
      after: { name: department.name, isVideoTeam: department.isVideoTeam },
      companyId,
      request,
    });

    return created({ department: { ...department, employeeCount: 0 } });
  } catch (err) {
    if (err?.code === 'P2002') return conflict(`มีแผนกชื่อ "${name}" อยู่แล้ว — แก้ไขแผนกเดิมแทน`);
    return routeError('[api/departments POST]', err);
  }
}
