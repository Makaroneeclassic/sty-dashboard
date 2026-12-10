/** DELETE /api/purchases/:id/attachments/:attachmentId — เอารูป/ไฟล์บิลออกจากใบรับสินค้า */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { deleteObject } from '@/lib/storage';
import { writeAudit } from '@/lib/audit';
import { ok, notFound, routeError, isUuid } from '@/lib/json';

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'receiving.manage');
  if (response) return response;
  const { id, attachmentId } = await params;
  if (!isUuid(id) || !isUuid(attachmentId)) return notFound('ไม่พบไฟล์นี้');
  try {
    const row = await prisma.purchaseAttachment.findFirst({
      where: { id: attachmentId, documentId: id, companyId: session.companyId },
      include: { document: { select: { docNumber: true } } },
    });
    if (!row) return notFound('ไม่พบไฟล์นี้');
    await prisma.purchaseAttachment.delete({ where: { id: row.id } });
    await deleteObject(row.storageKey).catch(() => {});
    await writeAudit({
      session,
      action: 'purchase.attach.remove',
      entityType: 'purchase_document',
      entityId: id,
      before: { docNumber: row.document.docNumber, fileName: row.fileName },
      companyId: row.companyId,
      request,
    }).catch(() => {});
    return ok({ deleted: true });
  } catch (err) {
    return routeError('[api/purchases/:id/attachments DELETE]', err);
  }
}
