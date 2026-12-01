/** GET /api/content-ai/reports/:id — รายงานฉบับเต็ม */
import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { ok, forbidden, notFound, routeError } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'content.ai');
  if (response) return response;
  const { id } = await params;
  try {
    const r = await prisma.contentReport.findUnique({ where: { id } });
    if (!r) return notFound('ไม่พบรายงาน');
    if (!ownsCompany(session, r.companyId, 'content.ai')) return forbidden();
    return ok({ report: r });
  } catch (err) {
    return routeError('[api/content-ai/reports/:id GET]', err);
  }
}
