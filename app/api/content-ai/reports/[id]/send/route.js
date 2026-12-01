/** POST /api/content-ai/reports/:id/send — ส่งรายงานนี้เข้า Telegram ของหัวข้ออีกครั้ง */
import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { sendReportToTelegram } from '@/lib/content-ai-telegram';
import { ok, badRequest, forbidden, notFound, routeError } from '@/lib/json';

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'content.ai');
  if (response) return response;
  const { id } = await params;
  try {
    const r = await prisma.contentReport.findUnique({ where: { id }, include: { profile: true } });
    if (!r) return notFound('ไม่พบรายงาน');
    if (!ownsCompany(session, r.companyId, 'content.ai')) return forbidden();
    if (r.status !== 'done') return badRequest('รายงานนี้ยังไม่เสร็จหรือผิดพลาด');
    if (!r.profile.telegramBotToken || !r.profile.telegramChatId) return badRequest('ยังไม่ได้ตั้งค่า Telegram ของหัวข้อนี้');
    const res = await sendReportToTelegram(r.profile, r);
    if (!res.ok) return badRequest(res.error);
    return ok({ sent: true });
  } catch (err) {
    return routeError('[api/content-ai/reports/:id/send POST]', err);
  }
}
