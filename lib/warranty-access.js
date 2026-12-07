/**
 * ใครแตะบิลไหนได้บ้าง สำหรับงานใบรับประกัน (ฝั่งพนักงาน) — แยกจาก lib/warranty.js
 * เพราะไฟล์นั้นถูก import จากหน้าสาธารณะด้วย และไม่ควรลาก prisma/rbac ไปด้วยโดยไม่จำเป็น
 */

import { prisma } from './db';
import { can, scopeOf } from './rbac';
import { isUuid } from './json';

/** แนบ/ลบรูปใบรับประกัน: คนแก้เอกสารขาย หรือพนักงานขายหน้าร้าน */
export const canAttachWarranty = (session) => can(session, 'sales.edit') || can(session, 'pos.sell');

/** บิลที่ session นี้แตะได้ — นอกบริษัทตัวเองต้องมีสิทธิ์ระดับทุกบริษัท */
export async function warrantyDoc(session, id) {
  if (!isUuid(id)) return null;
  const doc = await prisma.salesDocument.findUnique({
    where: { id },
    select: { id: true, companyId: true, docType: true, status: true, docNumber: true, deletedAt: true },
  });
  if (!doc || doc.deletedAt) return null;
  const allCompanies = scopeOf(session, 'sales.view') === 'all' || scopeOf(session, 'pos.sell') === 'all';
  if (doc.companyId !== session.companyId && !allCompanies) return null;
  return doc;
}

