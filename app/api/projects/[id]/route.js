/**
 * GET   /api/projects/:id — โครงการพร้อมคลิปและผลงาน
 * PATCH /api/projects/:id — แก้ไขรายละเอียดหรือเปลี่ยนสถานะ
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { PROJECT_STATUS, SERVICE_TYPE, validateProject, summariseProject } from '@/lib/project';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, conflict, readJson, routeError } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'project.view');
  if (response) return response;

  const { id } = await params;
  try {
    const project = await prisma.marketingProject.findUnique({
      where: { id },
      include: {
        videos: {
          where: { deletedAt: null },
          include: {
            editor: { select: { firstName: true, lastName: true, nickname: true } },
            performances: true,
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!project) return notFound('ไม่พบโครงการนี้');
    if (!ownsCompany(session, project.companyId, 'project.view')) return forbidden();

    return ok({ project, summary: summariseProject(project) });
  } catch (err) {
    return routeError('[api/projects/:id GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'project.manage');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const current = await prisma.marketingProject.findUnique({ where: { id } });
    if (!current) return notFound('ไม่พบโครงการนี้');
    if (!ownsCompany(session, current.companyId, 'project.manage')) return forbidden();

    // ตรวจกับค่าที่จะเป็นหลังแก้ ไม่ใช่เฉพาะฟิลด์ที่ส่งมา — ไม่งั้นแก้ dueDate
    // อย่างเดียวให้ย้อนก่อน startDate เดิมได้
    const merged = {
      name: body.name ?? current.name,
      clientName: body.clientName ?? current.clientName,
      budget: body.budget ?? current.budget,
      status: body.status ?? current.status,
      startDate: body.startDate ?? current.startDate,
      dueDate: body.dueDate ?? current.dueDate,
    };
    const invalid = validateProject(merged);
    if (invalid) return badRequest(invalid);

    const data = {};
    if (body.name !== undefined) data.name = body.name.trim();
    if (body.clientName !== undefined) data.clientName = body.clientName.trim();
    if (body.code !== undefined) data.code = body.code.trim().toUpperCase();
    if (body.serviceType !== undefined) {
      data.serviceType = SERVICE_TYPE[body.serviceType] ? body.serviceType : null;
    }
    if (body.budget !== undefined) data.budget = body.budget === '' ? null : Number(body.budget);
    if (body.status !== undefined) data.status = body.status;
    if (body.startDate !== undefined) {
      data.startDate = body.startDate ? new Date(`${body.startDate}T00:00:00.000Z`) : null;
    }
    if (body.dueDate !== undefined) {
      data.dueDate = body.dueDate ? new Date(`${body.dueDate}T00:00:00.000Z`) : null;
    }

    if (Object.keys(data).length === 0) return badRequest('ไม่มีข้อมูลที่เปลี่ยนแปลง');

    const project = await prisma.marketingProject.update({ where: { id }, data });

    await writeAudit({
      session,
      action: 'project.update',
      entityType: 'marketing_project',
      entityId: id,
      before: { status: current.status, name: current.name },
      after: { status: project.status, name: project.name },
      companyId: current.companyId,
      request,
    });

    return ok({ project, statuses: PROJECT_STATUS });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('รหัสโครงการนี้มีอยู่แล้ว');
    return routeError('[api/projects/:id PATCH]', err);
  }
}
