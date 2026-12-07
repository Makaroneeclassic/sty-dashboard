/**
 * GET /api/public/warranty/:id/:sig/photo/:photoId — รูปใบรับประกันสำหรับหน้าที่ลูกค้าเปิด (ไม่ล็อกอิน)
 *
 * ตรวจลายเซ็นของบิลก่อนทุกครั้ง แล้วส่งรูปออกไป: บน R2 ส่งต่อไปยัง URL ชั่วคราว
 * บนดิสก์ (โหมดพัฒนา) อ่านไฟล์ส่งเอง — /api/files ปกติต้องล็อกอิน ลูกค้าจึงใช้ไม่ได้
 */

import { prisma } from '@/lib/db';
import { verifyWarrantySig } from '@/lib/warranty';
import { storageMode, resolveDownloadUrl, readLocal, mimeFromKey } from '@/lib/storage';
import { isUuid } from '@/lib/json';

export async function GET(request, { params }) {
  const { id, sig, photoId } = await params;
  if (!isUuid(id) || !isUuid(photoId) || !verifyWarrantySig(id, sig)) {
    return new Response('Not found', { status: 404 });
  }
  const photo = await prisma.salesWarrantyPhoto.findFirst({ where: { id: photoId, documentId: id } });
  if (!photo) return new Response('Not found', { status: 404 });

  if (storageMode() === 'r2') {
    return Response.redirect(resolveDownloadUrl(photo.storageKey), 302);
  }
  try {
    const bytes = await readLocal(photo.storageKey);
    return new Response(bytes, {
      headers: { 'content-type': mimeFromKey(photo.storageKey), 'cache-control': 'private, max-age=300' },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
