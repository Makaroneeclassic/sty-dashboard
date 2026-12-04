/**
 * POST /api/ai/attachments — อัปโหลดรูปภาพหรือ PDF เพื่อให้ AI วิเคราะห์
 *
 * รับเป็น multipart/form-data (file, conversationId, model) ไม่ใช่ JSON base64
 * เพราะไฟล์ 20 MB ที่เข้ารหัส base64 จะบวมเป็น 27 MB และกินหน่วยความจำสองเท่า
 * ระหว่างแปลง — ส่งไบต์ดิบผ่าน FormData ตรง ๆ ถูกกว่าทุกทาง
 *
 * ไฟล์ลงที่ `company/<id>/ai-temp/<conversationId>/` แล้วตอบ key กลับไป
 * หน้าเว็บถือ key ไว้จนกดส่ง แล้วแนบไปกับข้อความใน /api/ai/chat อีกที
 * ไฟล์ที่อัปโหลดแล้วไม่ได้กดส่งจะค้างเป็นขยะจนกว่าบทสนทนาจะถูกลบ ซึ่งยอมรับได้
 * เพราะมันอยู่ใต้ prefix ของบทสนทนานั้นและถูกกวาดพร้อมกัน
 */

import { authorize } from '@/lib/session';
import { getConversation } from '@/lib/ai/store';
import { getModel } from '@/lib/ai/providers';
import { attachmentKey, classifyAttachment, storeAttachment, validateAttachment } from '@/lib/ai/attachments';
import { extractText } from '@/lib/office';
import { badRequest, created, notFound, serverError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'ai.use');
  if (response) return response;

  let form;
  try {
    form = await request.formData();
  } catch {
    return badRequest('รูปแบบข้อมูลไม่ถูกต้อง');
  }

  const file = form.get('file');
  const conversationId = String(form.get('conversationId') ?? '');
  const modelId = String(form.get('model') ?? '');

  if (!file || typeof file === 'string') return badRequest('ไม่พบไฟล์ที่อัปโหลด');
  if (!conversationId) return badRequest('ไม่พบรหัสการสนทนา');

  const conversation = await getConversation(conversationId, session.sub);
  if (!conversation) return notFound('ไม่พบการสนทนานี้');

  const model = await getModel(modelId || conversation.model);
  const problem = validateAttachment({
    mimeType: file.type,
    size: file.size,
    filename: file.name,
    capabilities: (model.capabilities ?? { vision: false, files: false, image: false }),
  });
  if (problem) return badRequest(problem);

  const key = attachmentKey({
    companyId: session.companyId,
    conversationId,
    filename: file.name,
  });

  const kind = classifyAttachment(file.type, file.name);
  const buffer = Buffer.from(await file.arrayBuffer());

  /**
   * ไฟล์เอกสาร (Word/Excel/ข้อความ) ถูกแกะเป็นข้อความ **ตอนอัปโหลดครั้งเดียว**
   * แล้วเก็บข้อความไว้กับข้อความแชท — ไม่ต้องดาวน์โหลดและแกะใหม่ทุกครั้งที่ถาม
   * และทำให้โมเดลที่อ่านไฟล์ไม่ได้ (เช่น Grok) ยังตอบเรื่องในไฟล์ได้
   */
  let extracted = null;
  if (kind.capability === 'documents') {
    const result = extractText({ buffer, mimeType: file.type, filename: file.name });
    if (result.error) return badRequest(result.error);
    extracted = result;
  }

  try {
    await storeAttachment(key, buffer, file.type || 'application/octet-stream');
  } catch (err) {
    console.error('[api/ai/attachments POST]', err?.message);
    return serverError('อัปโหลดไฟล์ไม่สำเร็จ');
  }

  return created({
    key,
    name: file.name,
    mimeType: file.type,
    size: file.size,
    capability: kind.capability,
    ...(extracted
      ? {
          text: extracted.text,
          truncated: extracted.truncated,
          // ให้หน้าเว็บบอกผู้ใช้ได้ว่าอ่านออกมาได้เท่าไร ก่อนกดส่ง
          characters: extracted.text.length,
        }
      : {}),
    url: `/api/ai/attachments/${key.split('/').map(encodeURIComponent).join('/')}`,
  });
}

// ไฟล์ PDF 30 MB บนเน็ตบ้านใช้เวลาเกินค่าตั้งต้นของ route ได้ง่าย ๆ
export const maxDuration = 120;
