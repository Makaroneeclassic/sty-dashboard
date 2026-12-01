/**
 * GET  /api/projects — โครงการเอเจนซี่ตามสิทธิ์
 * POST /api/projects — สร้างโครงการใหม่
 *
 * รหัสโครงการ (code) ถูกสร้างจากชื่อลูกค้าถ้าผู้ใช้ไม่ได้กรอกมา — คนทำงานเรียก
 * โครงการด้วยชื่อลูกค้าอยู่แล้ว รหัสที่อ่านออกจึงมีประโยชน์กว่าเลขรันนิ่ง
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { PROJECT_STATUS, SERVICE_TYPE, suggestCode, validateProject } from '@/lib/project';
import { findConfirmed, tagBusinessLine } from '@/lib/quotation-source';
import { notify } from '@/lib/notify';
import { projectCreatedFlex } from '@/lib/flex';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, conflict, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'project.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');

  try {
    const projects = await prisma.marketingProject.findMany({
      where: {
        ...await viewScope(session, 'project.view'),
        ...(status && status !== 'all' ? { status } : {}),
      },
      include: {
        videos: {
          where: { deletedAt: null },
          select: { id: true, performances: { select: { views: true, score: true } } },
        },
      },
      orderBy: [{ status: 'asc' }, { dueDate: 'asc' }],
      take: 200,
    });

    return ok({ projects, statuses: PROJECT_STATUS, serviceTypes: SERVICE_TYPE });
  } catch (err) {
    return routeError('[api/projects GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'project.manage');
  if (response) return response;

  const body = (await readJson(request)) ?? {};

  try {
    // โครงการมาได้สองทาง:
    //   1. งานที่ขายให้ลูกค้า — ตั้งต้นจากใบเสนอราคาที่ยืนยันแล้ว ชื่อลูกค้าและงบ
    //      จึงตรงกับที่เสนอไปจริง และงานผูกกลับไปที่เอกสารขายได้
    //   2. งานการตลาดของบริษัทเราเอง — ไม่มีลูกค้า ไม่มีใบเสนอราคา งบที่ใส่คือ
    //      ค่าใช้จ่ายที่ลงไปกับโปรดักต์ตัวเอง ไม่ใช่รายได้
    const isInternal = body.isInternal === true || body.isInternal === 'true';
    const input = { ...body };

    let quotation = null;
    if (!isInternal && body.quotationId) {
      const found = await findConfirmed({
        id: body.quotationId,
        companyId: session.companyId,
        workLabel: 'โครงการ',
        businessLine: 'agency',
      });
      if (found.error) return badRequest(found.error);
      quotation = found.doc;

      const existing = await prisma.marketingProject.findFirst({
        where: { salesDocumentId: quotation.id },
        select: { code: true },
      });
      if (existing) return badRequest(`ใบเสนอราคา ${quotation.docNumber} เปิดโครงการ ${existing.code} ไปแล้ว`);

      input.clientName = input.clientName?.trim() || quotation.customerName;
      input.name = input.name?.trim() || `งานตามใบเสนอราคา ${quotation.docNumber}`;
      if (input.budget == null || input.budget === '') input.budget = Number(quotation.grandTotal);
    }

    if (isInternal && !input.clientName?.trim()) {
      // ลูกค้าของงานภายในคือบริษัทตัวเอง — เขียนชื่อจริงลงไปเลยเพื่อให้รายงานที่
      // จัดกลุ่มตามชื่อลูกค้ายังอ่านรู้เรื่อง ไม่ใช่ช่องว่างหรือคำว่า "-"
      const own = await prisma.company.findUnique({
        where: { id: session.companyId },
        select: { name: true },
      });
      input.clientName = own?.name ?? 'งานภายในบริษัท';
    }

    const invalid = validateProject(input);
    if (invalid) return badRequest(invalid);

    const code = (input.code?.trim() || suggestCode(input.clientName, input.name)).toUpperCase();

    const project = await prisma.marketingProject.create({
      data: {
        companyId: session.companyId,
        code,
        name: input.name.trim(),
        clientName: input.clientName.trim(),
        serviceType: SERVICE_TYPE[input.serviceType] ? input.serviceType : null,
        budget: input.budget === '' || input.budget == null ? null : Number(input.budget),
        startDate: input.startDate ? new Date(`${input.startDate}T00:00:00.000Z`) : null,
        dueDate: input.dueDate ? new Date(`${input.dueDate}T00:00:00.000Z`) : null,
        status: PROJECT_STATUS[input.status] ? input.status : 'active',
        salesDocumentId: quotation?.id ?? null,
        isInternal,
      },
    });

    // ใบที่ยังไม่ได้ระบุสายธุรกิจ ถูกติดป้ายให้จากการใช้งานจริง
    if (quotation) tagBusinessLine(quotation.id, 'agency').catch(() => {});

    await writeAudit({
      session,
      action: 'project.create',
      entityType: 'marketing_project',
      entityId: project.id,
      after: {
        code: project.code,
        client: project.clientName,
        internal: isInternal,
        quotation: quotation?.docNumber ?? null,
      },
      request,
    });

    notify(
      'project_created',
      project.companyId,
      projectCreatedFlex({
        name: project.name,
        clientName: project.clientName,
        startDate: project.startDate,
        endDate: project.endDate,
        budget: Number(project.budget ?? 0) || null,
        ownerName: session.name,
        projectId: project.id,
      }),
      { referenceType: 'marketing_project', referenceId: project.id }
    ).catch(() => {});

    return created({ project });
  } catch (err) {
    if (err?.code === 'P2002') return conflict(`รหัสโครงการ ${code} มีอยู่แล้ว กรุณาใช้รหัสอื่น`);
    return routeError('[api/projects POST]', err);
  }
}
