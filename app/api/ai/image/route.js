/**
 * POST /api/ai/image — สร้างภาพจากคำสั่ง แล้วเก็บลงห้องแชทเดียวกับข้อความ
 *
 * ภาพที่ได้ถูกเขียนลง R2 ใต้ prefix ai-temp เหมือนไฟล์ที่ผู้ใช้อัปโหลดเอง —
 * ทั้งสองอย่างมีอายุเท่าประวัติแชท และหายไปพร้อมกันเมื่อผู้ใช้ลบบทสนทนา
 *
 * ตอบกลับทั้งข้อความของผู้ใช้และของ AI ที่บันทึกแล้ว หน้าเว็บจึงต่อท้ายรายการ
 * ได้เลยโดยไม่ต้องโหลดประวัติทั้งห้องใหม่
 */

import { authorize } from '@/lib/session';
import { addMessage, getConversation, renameConversation } from '@/lib/ai/store';
import { generateImage, IMAGE_MODEL } from '@/lib/ai/providers';
import { attachmentKey, storeAttachment } from '@/lib/ai/attachments';
import { writeAudit } from '@/lib/audit';
import { badRequest, notFound, ok, readJson, serverError } from '@/lib/json';

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export async function POST(request) {
  const { session, response } = await authorize(request, 'ai.use');
  if (response) return response;

  const body = await readJson(request);
  const prompt = body?.prompt?.trim();
  const conversationId = body?.conversationId;

  if (!prompt) return badRequest('กรุณาพิมพ์คำอธิบายภาพที่ต้องการ');
  if (!conversationId) return badRequest('ไม่พบรหัสการสนทนา');
  if (prompt.length > 4_000) return badRequest('คำอธิบายภาพยาวเกินไป (สูงสุด 4,000 ตัวอักษร)');

  const conversation = await getConversation(conversationId, session.sub);
  if (!conversation) return notFound('ไม่พบการสนทนานี้');

  const startedAt = Date.now();
  const result = await generateImage({ prompt, signal: request.signal });

  // คำสั่งถูกบันทึกไม่ว่าจะสร้างภาพสำเร็จหรือไม่ — ผู้ใช้จะได้เห็นว่าตัวเองสั่งอะไรไว้
  // แล้วแก้คำสั่งต่อได้ แทนที่จะเจอห้องแชทว่างเปล่าหลังกดแล้วพัง
  const userMessage = await addMessage({
    conversationId,
    role: 'user',
    content: `🎨 สร้างภาพ: ${prompt}`,
  });

  let newTitle = null;
  if (conversation.messageCount === 0 || conversation.title === 'การสนทนาใหม่') {
    newTitle = prompt.replace(/\s+/g, ' ').slice(0, 60);
    await renameConversation(conversationId, session.sub, newTitle).catch(() => {});
  }

  if (result.error) {
    const failed = await addMessage({
      conversationId,
      role: 'assistant',
      content: `⚠️ ${result.error}`,
      provider: 'gemini',
      model: IMAGE_MODEL,
      latencyMs: Date.now() - startedAt,
      errorMessage: result.error,
    });
    return ok({ userMessage, message: failed, title: newTitle, error: result.error });
  }

  const attachments = [];
  try {
    for (const [index, image] of result.images.entries()) {
      const name = `generated-${index + 1}.${EXT[image.mimeType] ?? 'png'}`;
      const key = attachmentKey({ companyId: session.companyId, conversationId, filename: name });
      const buffer = Buffer.from(image.data, 'base64');
      await storeAttachment(key, buffer, image.mimeType);
      attachments.push({
        key,
        name,
        mimeType: image.mimeType,
        size: buffer.length,
        capability: 'vision',
        generated: true,
        url: `/api/ai/attachments/${key.split('/').map(encodeURIComponent).join('/')}`,
      });
    }
  } catch (err) {
    console.error('[api/ai/image] failed to store image', err?.message);
    return serverError('สร้างภาพได้แต่บันทึกไฟล์ไม่สำเร็จ');
  }

  const message = await addMessage({
    conversationId,
    role: 'assistant',
    content: result.text || 'สร้างภาพให้แล้ว',
    provider: 'gemini',
    model: IMAGE_MODEL,
    latencyMs: Date.now() - startedAt,
    attachments,
  });

  writeAudit({
    session,
    action: 'ai.image',
    entityType: 'ai_conversation',
    entityId: conversationId,
    after: { model: IMAGE_MODEL, images: attachments.length },
    request,
  }).catch(() => {});

  return ok({ userMessage, message: { ...message, attachments }, title: newTitle });
}

export const maxDuration = 300;
