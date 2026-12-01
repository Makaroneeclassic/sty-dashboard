/**
 * DELETE /api/accounting/statements/:id — เอาสเตทเม้นออก (soft delete)
 *
 * ไม่ลบไฟล์บนที่เก็บ — สเตทเม้นเป็นหลักฐานทางบัญชี ถ้าลบผิดใบ ผู้ดูแลยังกู้คืนได้
 * จาก key ในบันทึกการใช้งาน
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { forbidden, isUuid, notFound, ok, routeError } from '@/lib/json';

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'accounting.statement.upload');
  if (response) return response;

  const { id } = await params;
  if (!isUuid(id)) return notFound();

  try {
    const row = await prisma.bankStatement.findUnique({ where: { id } });
    if (!row || row.deletedAt) return notFound('ไม่พบสเตทเม้นนี้');
    if (!ownsCompany(session, row.companyId, 'accounting.statement.upload')) return forbidden();

    await prisma.bankStatement.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: session.sub ?? null },
    });
    await writeAudit({
      session,
      action: 'accounting.statement.delete',
      entityType: 'bank_statement',
      entityId: id,
      companyId: row.companyId,
      before: { month: row.month, fileName: row.fileName, fileKey: row.fileKey, bankName: row.bankName },
      request,
    });
    return ok({ deleted: true });
  } catch (err) {
    return routeError('[api/accounting/statements DELETE]', err);
  }
}
