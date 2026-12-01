/** GET /api/public/content-image/:token/:slot — ภาพตัวอย่างช็อตบนลิงก์แชร์สาธารณะ (/ct/<token>) */
import { reportByShareToken } from '@/lib/content-ai-share';
import { sceneImageResponse } from '@/lib/content-ai-images';

export async function GET(request, { params }) {
  const { token, slot } = await params;
  if (!/^\d{1,2}-\d{1,2}$/.test(slot ?? '')) return new Response('not found', { status: 404 });
  const r = await reportByShareToken(token);
  if (!r) return new Response('not found', { status: 404 });
  return sceneImageResponse(r, slot);
}
