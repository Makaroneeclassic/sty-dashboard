/**
 * POST   /api/employees/:id/documents — บันทึกเอกสารส่วนตัวที่อัปโหลดแล้ว
 * DELETE /api/employees/:id/documents?documentId=… — ลบเอกสาร (soft delete)
 *
 * ไฟล์จริงอยู่บน Cloudflare R2 — ปลายทางนี้เก็บเฉพาะ metadata และ storage key
 * ที่ได้จาก /api/files/target ขั้นตอนอัปโหลดจึงไม่ผ่าน Node เลยในโหมด R2
 */

import { prisma } from '@/lib/db';
import { authorize, can, canReachEmployee } from '@/lib/session';
import { EMPLOYEE_DOC_CATEGORIES } from '@/lib/employee';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'employee.document.upload');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  if (!body?.storageKey || !body?.title?.trim()) {
    return badRequest('กรุณาระบุชื่อเอกสารและอัปโหลดไฟล์ให้เสร็จก่อน');
  }

  try {
    const employee = await prisma.employee.findUnique({ where: { id } });
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');
    if (!canAccess(session, employee)) return forbidden();

    const category = EMPLOYEE_DOC_CATEGORIES.some((c) => c.key === body.category)
      ? body.category
      : 'other';

    const document = await prisma.document.create({
      data: {
        companyId: employee.companyId,
        employeeId: employee.id,
        ownerType: 'employee',
        ownerId: employee.id,
        title: body.title.trim(),
        category,
        storageKey: body.storageKey,
        mimeType: body.mimeType ?? null,
        fileSize: body.fileSize ? BigInt(Math.round(Number(body.fileSize))) : null,
        expiresAt: body.expiresAt ? new Date(`${body.expiresAt}T00:00:00.000Z`) : null,
        isPrivate: true,
        uploadedById: session.sub,
      },
    });

    await writeAudit({
      session,
      action: 'employee.document.upload',
      entityType: 'document',
      entityId: document.id,
      after: { employeeId: employee.id, category, title: document.title },
      companyId: employee.companyId,
      request,
    });

    return created({ document });
  } catch (err) {
    return routeError('[api/employees/:id/documents POST]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'employee.document.delete');
  if (response) return response;

  const { id } = await params;
  const documentId = new URL(request.url).searchParams.get('documentId');
  if (!documentId) return badRequest('ไม่พบรหัสเอกสาร');

  try {
    const document = await prisma.document.findFirst({
      where: { id: documentId, employeeId: id, deletedAt: null },
    });
    if (!document) return notFound('ไม่พบเอกสารนี้');

    const employee = await prisma.employee.findUnique({ where: { id } });
    if (!canAccess(session, employee)) return forbidden();

    // soft delete — เอกสาร HR ต้องตรวจสอบย้อนหลังได้ว่าเคยมีอะไรและใครลบ
    await prisma.document.update({ where: { id: documentId }, data: { deletedAt: new Date() } });

    await writeAudit({
      session,
      action: 'employee.document.delete',
      entityType: 'document',
      entityId: documentId,
      before: { title: document.title, category: document.category },
      companyId: document.companyId,
      request,
    });

    return ok({ success: true });
  } catch (err) {
    return routeError('[api/employees/:id/documents DELETE]', err);
  }
}

function canAccess(session, employee) {
  return canReachEmployee(session, employee);
}
