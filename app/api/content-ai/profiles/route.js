/**
 * POST /api/content-ai/profiles — เพิ่มโปรไฟล์ธุรกิจสำหรับ AI คอนเทนต์ TikTok
 * (บริษัทหนึ่งมีได้หลายโปรไฟล์ — แยกตามแบรนด์/สายธุรกิจ เพราะกลุ่มเป้าหมายต่างกัน)
 */
import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { parseProfileInput } from '@/lib/content-ai-input';
import { publicProfile } from '@/lib/content-ai-telegram';
import { created, badRequest, forbidden, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'content.ai');
  if (response) return response;
  const body = (await readJson(request)) ?? {};
  const companyId = body.companyId ?? session.companyId;
  if (!ownsCompany(session, companyId, 'content.ai')) return forbidden();
  const data = parseProfileInput(body);
  if (typeof data === 'string') return badRequest(data);

  try {
    const profile = await prisma.contentProfile.create({ data: { ...data, companyId, createdById: session.sub } });
    await writeAudit({ session, action: 'content.profile.create', entityType: 'content_profile', entityId: profile.id, after: { name: profile.businessName }, companyId, request });
    return created({ profile: publicProfile(profile) });
  } catch (err) {
    return routeError('[api/content-ai/profiles POST]', err);
  }
}
