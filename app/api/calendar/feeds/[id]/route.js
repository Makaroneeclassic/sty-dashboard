/**
 * PATCH  /api/calendar/feeds/:id — { name?, colorHex?, isActive? }
 * DELETE /api/calendar/feeds/:id
 *
 * ปฏิทินส่วนตัวแก้ได้เฉพาะเจ้าของ · ปฏิทินกลางแก้ได้เฉพาะบริหารขึ้นไปของบริษัทนั้น
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { publicFeed, forgetFeedCache, canManageCompanyFeeds } from '@/lib/calendar-feeds';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, readJson, serverError, isUuid } from '@/lib/json';

async function findEditable(session, id) {
  if (!isUuid(id)) return null;
  const feed = await prisma.calendarFeed.findUnique({ where: { id } });
  if (!feed) return null;
  if (feed.userId) return feed.userId === session.sub ? feed : null;
  const sameCompany = feed.companyId === session.companyId || session.role === 'management';
  return canManageCompanyFeeds(session) && sameCompany ? feed : null;
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'calendar.view');
  if (response) return response;
  const { id } = await params;
  const body = await readJson(request);

  try {
    const feed = await findEditable(session, id);
    if (!feed) return notFound('ไม่พบปฏิทินนี้ หรือไม่มีสิทธิ์แก้');

    const data = {};
    if (typeof body?.name === 'string' && body.name.trim()) data.name = body.name.trim().slice(0, 100);
    if (typeof body?.colorHex === 'string') {
      if (!/^#[0-9a-f]{6}$/i.test(body.colorHex)) return badRequest('สีไม่ถูกต้อง');
      data.colorHex = body.colorHex;
    }
    if (typeof body?.isActive === 'boolean') data.isActive = body.isActive;

    const updated = await prisma.calendarFeed.update({ where: { id }, data });
    return ok({ feed: publicFeed(updated) });
  } catch (err) {
    console.error('[api/calendar/feeds PATCH]', err);
    return serverError();
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'calendar.view');
  if (response) return response;
  const { id } = await params;

  try {
    const feed = await findEditable(session, id);
    if (!feed) return notFound('ไม่พบปฏิทินนี้ หรือไม่มีสิทธิ์ลบ');
    await prisma.calendarFeed.delete({ where: { id } });
    forgetFeedCache(id);
    await writeAudit({
      session,
      action: 'calendar.feed.delete',
      entityType: 'calendar_feed',
      entityId: id,
      before: { name: feed.name, scope: feed.userId ? 'personal' : 'company' },
      request,
    }).catch(() => {});
    return ok({ deleted: true });
  } catch (err) {
    console.error('[api/calendar/feeds DELETE]', err);
    return serverError();
  }
}
