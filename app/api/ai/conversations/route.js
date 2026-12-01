/**
 * GET  /api/ai/conversations — the caller's chat history (sidebar)
 * POST /api/ai/conversations — start a new conversation
 *
 * History lives in Cloudflare D1; see lib/ai/store.js. Conversations are always
 * scoped to `session.sub`, so one employee cannot list or open another's chats.
 */

import { authorize } from '@/lib/session';
import { listConversations, createConversation, chatStoreMode } from '@/lib/ai/store';
import { resolveModel } from '@/lib/ai/providers';
import { ok, created, readJson, serverError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'ai.use');
  if (response) return response;

  try {
    const [conversations, store] = await Promise.all([
      listConversations({ userId: session.sub }),
      chatStoreMode(),
    ]);
    return ok({ conversations, store });
  } catch (err) {
    console.error('[api/ai/conversations GET]', err);
    return serverError('อ่านประวัติการสนทนาไม่สำเร็จ');
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'ai.use');
  if (response) return response;

  const body = await readJson(request);
  const model = resolveModel(body?.model);

  try {
    const conversation = await createConversation({
      companyId: session.companyId,
      userId: session.sub,
      title: body?.title,
      provider: model.provider,
      model: model.id,
    });
    return created({ conversation });
  } catch (err) {
    console.error('[api/ai/conversations POST]', err);
    return serverError('สร้างการสนทนาใหม่ไม่สำเร็จ');
  }
}
