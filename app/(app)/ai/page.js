import { getSession } from '@/lib/session';
import { availableModels, aiConfigured } from '@/lib/ai/providers';
import { chatStoreMode } from '@/lib/ai/store';
import { STARTER_PROMPTS } from '@/lib/ai/context';
import ChatWorkspace from './ChatWorkspace';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'AI Assistant' };

/**
 * ผู้ช่วย AI — an open-webui-style chat every employee can use.
 *
 * The page itself only resolves configuration; all interaction lives in the
 * client component, and the conversation history is read and written through
 * /api/ai/* (Cloudflare D1).
 */
export default async function AiPage() {
  const session = await getSession();
  const [models, providers, storeMode] = await Promise.all([
    // กรองโมเดลของ 9router ที่จำกัด role ไว้
    availableModels(session.role),
    aiConfigured(),
    chatStoreMode(),
  ]);

  return (
    <ChatWorkspace
      models={models}
      hasProvider={providers.length > 0}
      storeMode={storeMode}
      starters={STARTER_PROMPTS}
      userName={session.name}
    />
  );
}
