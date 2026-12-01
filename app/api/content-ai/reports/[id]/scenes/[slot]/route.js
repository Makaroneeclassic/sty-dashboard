/**
 * GET  /api/content-ai/reports/:id/scenes/:slot — ภาพตัวอย่างของช็อต (slot = "<ไอเดีย>-<ช็อต>" นับจาก 0)
 * POST /api/content-ai/reports/:id/scenes/:slot — สร้างภาพของช็อตนี้ (สร้างใหม่ทับภาพเดิม) ~10 วินาที
 */
import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { generateSceneImage, sceneImageResponse } from '@/lib/content-ai-images';
import { ok, badRequest, forbidden, notFound, routeError } from '@/lib/json';

export const maxDuration = 180;

async function load(request, params) {
  const { session, response } = await authorize(request, 'content.ai');
  if (response) return { response };
  const { id, slot } = await params;
  if (!/^\d{1,2}-\d{1,2}$/.test(slot ?? '')) return { response: badRequest('ช็อตไม่ถูกต้อง') };
  const r = /^[0-9a-f-]{36}$/i.test(id) ? await prisma.contentReport.findUnique({ where: { id } }) : null;
  if (!r) return { response: notFound('ไม่พบรายงาน') };
  if (!ownsCompany(session, r.companyId, 'content.ai')) return { response: forbidden() };
  return { session, report: r, slot };
}

export async function GET(request, { params }) {
  const { response, report, slot } = await load(request, params);
  if (response) return response;
  return sceneImageResponse(report, slot);
}

export async function POST(request, { params }) {
  const { response, session, report, slot } = await load(request, params);
  if (response) return response;
  if (report.status !== 'done') return badRequest('รายงานนี้ยังไม่เสร็จ');
  try {
    const [i, s] = slot.split('-').map(Number);
    const res = await generateSceneImage(report, i, s);
    if (res.error) return badRequest(res.error);
    await writeAudit({ session, action: 'content.scene.image', entityType: 'content_report', entityId: report.id, after: { slot }, companyId: report.companyId, request });
    return ok({ slot, url: `/api/content-ai/reports/${report.id}/scenes/${slot}?v=${encodeURIComponent(res.entry.at)}` });
  } catch (err) {
    return routeError('[api/content-ai/reports/:id/scenes/:slot POST]', err);
  }
}
