/**
 * GET    /api/ai/conversations/:id — conversation + its messages
 * PATCH  /api/ai/conversations/:id — { title } rename, or { isPinned } pin/unpin
 * DELETE /api/ai/conversations/:id — soft delete
 *
 * `getConversation` already filters by userId, so a 404 here means either "does
 * not exist" or "not yours" — deliberately indistinguishable.
 */

import { authorize } from '@/lib/session';
import {
  getConversation,
  getMessages,
  renameConversation,
  deleteConversation,
  setPinned,
} from '@/lib/ai/store';
import { ok, notFound, badRequest, readJson, serverError } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'ai.use');
  if (response) return response;

  const { id } = await params;
  try {
    const conversation = await getConversation(id, session.sub);
    if (!conversation) return notFound('ไม่พบการสนทนานี้');

    const messages = await getMessages(id);
    return ok({ conversation, messages });
  } catch (err) {
    console.error('[api/ai/conversations/:id GET]', err);
    return serverError('อ่านการสนทนาไม่สำเร็จ');
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'ai.use');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  try {
    const conversation = await getConversation(id, session.sub);
    if (!conversation) return notFound('ไม่พบการสนทนานี้');

    if (typeof body?.isPinned === 'boolean') {
      await setPinned(id, session.sub, body.isPinned);
      return ok({ id, isPinned: body.isPinned });
    }
    if (typeof body?.title === 'string') {
      const result = await renameConversation(id, session.sub, body.title);
      return ok(result);
    }
    return badRequest('ไม่มีข้อมูลที่จะแก้ไข');
  } catch (err) {
    console.error('[api/ai/conversations/:id PATCH]', err);
    return serverError('แก้ไขการสนทนาไม่สำเร็จ');
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'ai.use');
  if (response) return response;

  const { id } = await params;
  try {
    const conversation = await getConversation(id, session.sub);
    if (!conversation) return notFound('ไม่พบการสนทนานี้');

    await deleteConversation(id, session.sub);
    return ok({ success: true });
  } catch (err) {
    console.error('[api/ai/conversations/:id DELETE]', err);
    return serverError('ลบการสนทนาไม่สำเร็จ');
  }
}
