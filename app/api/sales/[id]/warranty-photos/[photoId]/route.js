/** DELETE /api/sales/:id/warranty-photos/:photoId — เอารูปใบรับประกันออกจากบิล */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { deleteObject } from '@/lib/storage';
import { writeAudit } from '@/lib/audit';
import { ok, forbidden, notFound, routeError, isUuid } from '@/lib/json';
import { canAttachWarranty, warrantyDoc } from '@/lib/warranty-access';

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;
  if (!canAttachWarranty(session)) return forbidden();
  const { id, photoId } = await params;
  try {
    const doc = await warrantyDoc(session, id);
    if (!doc || !isUuid(photoId)) return notFound('ไม่พบรูปนี้');
    const photo = await prisma.salesWarrantyPhoto.findFirst({ where: { id: photoId, documentId: id } });
    if (!photo) return notFound('ไม่พบรูปนี้');
    await prisma.salesWarrantyPhoto.delete({ where: { id: photoId } });
    await deleteObject(photo.storageKey).catch(() => {});
    await writeAudit({
      session,
      action: 'sales.warranty.remove',
      entityType: 'sales_document',
      entityId: id,
      before: { docNumber: doc.docNumber, fileName: photo.fileName },
      companyId: doc.companyId,
      request,
    }).catch(() => {});
    return ok({ deleted: true });
  } catch (err) {
    return routeError('[api/sales/:id/warranty-photos DELETE]', err);
  }
}
