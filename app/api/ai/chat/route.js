/**
 * POST /api/ai/chat — stream a reply and persist both sides of the exchange.
 *
 * Response is Server-Sent Events with three event shapes:
 *   {"delta":"…"}                       incremental text
 *   {"error":"…"}                       provider failure, shown in the bubble
 *   {"status":"…"}                      a data-lookup tool is running (shown while waiting)
 *   {"done":true,"messageId":…,"title":…} end of turn
 *
 * Persistence order matters. The user's message is written **before** the model
 * is called, so a request that dies mid-stream still leaves the question in the
 * history rather than vanishing. The assistant's message is written when the
 * stream finishes, including the partial text if the model errored halfway —
 * a half answer is more useful to the reader than a blank.
 *
 * The client may abort (user pressed หยุด). `request.signal` propagates to the
 * provider fetch, and whatever was generated up to that point is still saved.
 */

import { authorize } from '@/lib/session';
import { getConversation, addMessage, getMessages, renameConversation } from '@/lib/ai/store';
import { streamChat, getModel } from '@/lib/ai/providers';
import { buildSystemPrompt } from '@/lib/ai/context';
import { chatTools } from '@/lib/ai/tools';
import { hydrateMessages, keyBelongsTo, parseAttachments } from '@/lib/ai/attachments';
import { writeAudit } from '@/lib/audit';
import { badRequest, notFound, readJson } from '@/lib/json';

/** How many past turns to replay to the model. */
const HISTORY_TURNS = 20;

/** เพดานไฟล์แนบที่ส่งให้โมเดลต่อหนึ่งคำถาม — ดูเหตุผลใน hydrateMessages() */
const ATTACHMENT_BUDGET = 6;

export async function POST(request) {
  const { session, response } = await authorize(request, 'ai.use');
  if (response) return response;

  const body = await readJson(request);
  const content = body?.content?.trim();
  const conversationId = body?.conversationId;
  const attachments = parseAttachments(body?.attachments);

  // คำถามที่มีแต่ไฟล์ก็ถือว่าเป็นคำถาม — ลากรูปบิลเข้ามาเฉย ๆ แล้วกดส่งได้
  if (!content && attachments.length === 0) return badRequest('กรุณาพิมพ์ข้อความ');
  if (!conversationId) return badRequest('ไม่พบรหัสการสนทนา');
  if (content && content.length > 20_000) return badRequest('ข้อความยาวเกินไป (สูงสุด 20,000 ตัวอักษร)');

  const conversation = await getConversation(conversationId, session.sub);
  if (!conversation) return notFound('ไม่พบการสนทนานี้');

  // getModel (ไม่ใช่ resolveModel) — โมเดลของ 9router เก็บชื่อและความสามารถไว้ในฐานข้อมูล
  const model = await getModel(body?.model ?? conversation.model);

  if (attachments.length > 0) {
    const capabilities = model.capabilities ?? { vision: false, files: false, image: false };
    const stray = attachments.find(
      (a) => !keyBelongsTo(a?.key, { companyId: session.companyId, conversationId })
    );
    if (stray) return badRequest('ไฟล์แนบไม่ได้อยู่ในการสนทนานี้');

    // ไฟล์เอกสารมาพร้อมข้อความที่แกะไว้แล้ว จึงไม่ต้องใช้ความสามารถของโมเดลเลย
    // เช็คความสามารถเฉพาะไฟล์ที่ต้องให้โมเดลอ่านเอง (รูปภาพกับ PDF)
    const needsModel = attachments.filter((a) => !a?.text);
    if (needsModel.some((a) => a.mimeType === 'application/pdf') && !capabilities.files) {
      return badRequest('โมเดลที่เลือกอ่านไฟล์ PDF ไม่ได้ — เปลี่ยนเป็น Gemini แล้วลองใหม่');
    }
    if (needsModel.length > 0 && !capabilities.vision) {
      return badRequest('โมเดลที่เลือกอ่านไฟล์แนบไม่ได้ — เปลี่ยนโมเดลแล้วลองใหม่');
    }
  }

  // Save the question first — see the note above about mid-stream failures.
  const savedQuestion = await addMessage({
    conversationId,
    role: 'user',
    content: content ?? '',
    attachments: attachments.map(({ key, name, mimeType, size }) => ({ key, name, mimeType, size })),
  });

  // A fresh conversation gets its title from the first question, the way
  // open-webui does — nobody renames chats by hand.
  let newTitle = null;
  if (conversation.messageCount === 0 || conversation.title === 'การสนทนาใหม่') {
    newTitle = (content || attachments[0]?.name || 'ถามเกี่ยวกับไฟล์แนบ')
      .replace(/\s+/g, ' ')
      .slice(0, 60);
    await renameConversation(conversationId, session.sub, newTitle).catch(() => {});
  }

  const [system, history] = await Promise.all([
    buildSystemPrompt(session),
    getMessages(conversationId, { limit: HISTORY_TURNS * 2 }),
  ]);

  const trimmed = history
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    // ข้อความว่างที่ไม่มีไฟล์แนบด้วยเท่านั้นที่ตัดทิ้งได้ — คำถามที่มีแต่รูปยังต้องส่ง
    .filter((m) => m.content?.trim() || parseAttachments(m.attachments).length > 0)
    .slice(-HISTORY_TURNS * 2)
    .map((m) => ({ role: m.role, content: m.content, attachments: m.attachments }));

  const messages = await hydrateMessages(trimmed, { limit: ATTACHMENT_BUDGET });

  const encoder = new TextEncoder();
  const startedAt = Date.now();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));

      let answer = '';
      let usage = null;
      let failure = null;

      try {
        for await (const chunk of streamChat({
          model: model.id,
          system,
          messages,
          signal: request.signal,
          // เพดานรายวันและสิทธิ์ราย role ของ 9router ตัดสินจากผู้ใช้คนนี้
          user: { id: session.sub, role: session.role },
          // เครื่องมือค้นข้อมูลตามสิทธิ์ของผู้ใช้ (ใช้ได้กับ 9router และ Grok — Gemini ยังไม่รองรับ)
          tools: chatTools(session),
        })) {
          if (chunk.error) {
            failure = chunk.error;
            send({ error: chunk.error });
            break;
          }
          // ข้อความบอกสถานะที่ไม่ใช่ความผิดพลาด เช่น สลับไปโมเดลอื่นให้อัตโนมัติ
          if (chunk.notice) {
            send({ notice: chunk.notice });
            continue;
          }
          // กำลังเรียกเครื่องมือค้นข้อมูล — หน้าจอโชว์ข้างจุดรอ
          if (chunk.status) {
            send({ status: chunk.status });
            continue;
          }
          if (chunk.delta) {
            answer += chunk.delta;
            send({ delta: chunk.delta });
          }
          if (chunk.usage) usage = chunk.usage;
        }
      } catch (err) {
        if (err?.name !== 'AbortError') {
          failure = err?.message ?? 'เกิดข้อผิดพลาดระหว่างสร้างคำตอบ';
          send({ error: failure });
        }
      }

      // Persist whatever we got, even a partial answer.
      let saved = null;
      try {
        if (answer || failure) {
          saved = await addMessage({
            conversationId,
            role: 'assistant',
            content: answer || `⚠️ ${failure}`,
            provider: model.provider,
            model: model.id,
            promptTokens: usage?.promptTokens ?? null,
            completionTokens: usage?.completionTokens ?? null,
            latencyMs: Date.now() - startedAt,
            errorMessage: failure,
          });
        }
      } catch (err) {
        console.error('[api/ai/chat] failed to persist reply', err?.message);
      }

      // The prompt text is NOT written to the audit log — it can contain
      // personal detail, and the chat history already holds it under the
      // owner's own record.
      writeAudit({
        session,
        action: 'ai.chat',
        entityType: 'ai_conversation',
        entityId: conversationId,
        after: {
          model: model.id,
          chars: answer.length,
          files: attachments.length,
          failed: Boolean(failure),
        },
        request,
      }).catch(() => {});

      send({
        done: true,
        messageId: saved?.id ?? null,
        questionId: savedQuestion?.id ?? null,
        title: newTitle,
        model: model.id,
      });
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // Stops nginx from buffering the stream into one lump at the end.
      'x-accel-buffering': 'no',
    },
  });
}

export const maxDuration = 300;
