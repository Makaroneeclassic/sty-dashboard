/**
 * GET  /api/calendar/feeds — ปฏิทิน Google ที่ผู้ใช้เห็น (ของตัวเอง + ของบริษัท) ไม่มีลิงก์เต็ม
 * POST /api/calendar/feeds — { name, url, colorHex?, scope: 'personal' | 'company' }
 *
 * ทดสอบดึงลิงก์ก่อนบันทึกเสมอ — ลิงก์ที่ใช้ไม่ได้ไม่ควรเข้าไปนอนในตารางแล้วทำให้ปฏิทินว่างแบบงง ๆ
 * ปฏิทินกลางของบริษัท (ทุกคนเห็น) เพิ่มได้เฉพาะเจ้าของระบบและบริหาร
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import {
  normaliseFeedUrl,
  testFeedUrl,
  publicFeed,
  encryptFeedUrl,
  visibleFeeds,
  canManageCompanyFeeds,
} from '@/lib/calendar-feeds';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, forbidden, readJson, serverError } from '@/lib/json';

const COLOR = /^#[0-9a-f]{6}$/i;
const MAX_PER_USER = 10;

export async function GET(request) {
  const { session, response } = await authorize(request, 'calendar.view');
  if (response) return response;
  try {
    const feeds = await visibleFeeds(session);
    return ok({ feeds: feeds.map(publicFeed), canManageCompany: canManageCompanyFeeds(session) });
  } catch (err) {
    console.error('[api/calendar/feeds GET]', err);
    return serverError();
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'calendar.view');
  if (response) return response;

  const body = await readJson(request);
  const scope = body?.scope === 'company' ? 'company' : 'personal';
  if (scope === 'company' && !canManageCompanyFeeds(session)) {
    return forbidden('ปฏิทินกลางของบริษัทเพิ่มได้เฉพาะบริหารขึ้นไป');
  }

  const name = String(body?.name ?? '').trim().slice(0, 100) || 'Google Calendar';
  const colorHex = COLOR.test(body?.colorHex ?? '') ? body.colorHex : '#4285f4';
  const { url, error, warning } = normaliseFeedUrl(body?.url);
  if (error) return badRequest(error);

  try {
    const count = await prisma.calendarFeed.count({
      where: scope === 'company' ? { userId: null, companyId: session.companyId } : { userId: session.sub },
    });
    if (count >= MAX_PER_USER) return badRequest(`เพิ่มได้สูงสุด ${MAX_PER_USER} ปฏิทิน`);

    const test = await testFeedUrl(url);
    if (!test.ok) return badRequest(`ใช้ลิงก์นี้ไม่ได้: ${test.error}${warning ? ` — ${warning}` : ''}`);

    const feed = await prisma.calendarFeed.create({
      data: {
        companyId: session.companyId,
        userId: scope === 'company' ? null : session.sub,
        name,
        urlEncrypted: encryptFeedUrl(url),
        colorHex,
        lastFetchedAt: new Date(),
        createdById: session.sub,
      },
    });

    await writeAudit({
      session,
      action: 'calendar.feed.create',
      entityType: 'calendar_feed',
      entityId: feed.id,
      // ไม่บันทึกลิงก์ — เป็นกุญแจเปิดดูปฏิทิน
      after: { name, scope, events: test.events },
      request,
    }).catch(() => {});

    return created({ feed: publicFeed(feed), events: test.events });
  } catch (err) {
    console.error('[api/calendar/feeds POST]', err);
    if (err?.code === 'P2021') return serverError('ยังไม่มีตาราง calendar_feeds — รัน prisma db push ก่อน');
    return serverError();
  }
}
