/**
 * GET /api/ai/attachments/<key> — เปิดดูไฟล์แนบในห้องแชท
 *
 * key มีรูปแบบ `company/<companyId>/ai-temp/<conversationId>/<uuid>.<ext>` —
 * สิทธิ์จึงตัดสินจากตัว key เองได้: ดึง conversationId ออกมาแล้วถามฐานข้อมูลว่า
 * คนที่เรียกเป็นเจ้าของบทสนทนานั้นไหม ไม่ต้องมีตารางสิทธิ์ของไฟล์แยกอีกชั้น
 *
 * ตอบเป็น 302 ไปยัง URL ที่เซ็นแล้วของ R2 แทนที่จะสตรีมไบต์ผ่าน Node —
 * ไฟล์ 30 MB ไม่ควรวิ่งผ่านเซิร์ฟเวอร์แอปเพียงเพื่อเช็คสิทธิ์หนึ่งบรรทัด
 */

import { authorize } from '@/lib/session';
import { getConversation } from '@/lib/ai/store';
import { resolveDownloadUrl, storageMode, readLocal, mimeFromKey } from '@/lib/storage';
import { forbidden, notFound, serverError } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'ai.use');
  if (response) return response;

  const { key: segments } = await params;
  const key = (segments ?? []).map(decodeURIComponent).join('/');

  const match = /^company\/([^/]+)\/ai-temp\/([^/]+)\//.exec(key);
  if (!match) return notFound('ไม่พบไฟล์นี้');

  const [, companyId, conversationId] = match;
  if (companyId !== session.companyId) return forbidden('ไฟล์นี้ไม่ได้อยู่ในบริษัทของคุณ');

  const conversation = await getConversation(conversationId, session.sub);
  if (!conversation) return notFound('ไม่พบไฟล์นี้');

  try {
    if (storageMode() !== 'r2') {
      const buffer = await readLocal(key);
      return new Response(buffer, {
        headers: { 'content-type': mimeFromKey(key), 'cache-control': 'private, max-age=300' },
      });
    }
    return Response.redirect(resolveDownloadUrl(key), 302);
  } catch (err) {
    console.error('[api/ai/attachments GET]', err?.message);
    return serverError('เปิดไฟล์ไม่สำเร็จ');
  }
}
