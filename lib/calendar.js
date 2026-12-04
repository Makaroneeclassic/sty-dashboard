/**
 * ข้อมูลปฏิทินหน้าแรก (เอกสารข้อ 4.1)
 *
 * รวมสี่แหล่งให้อยู่ในรูปเดียวกัน `{id, kind, title, subtitle, color, dates[]}`:
 *   holiday   — วันหยุดบริษัทและวันหยุดราชการ (ขยายรายการที่ซ้ำทุกปีให้ตรงปีที่ดู)
 *   leave     — ใบลาที่อนุมัติแล้ว (และใบที่รออนุมัติ สำหรับผู้มีสิทธิ์อนุมัติ)
 *   event     — งานประชุม กำหนดส่ง วันถ่ายทำ
 *   gcal      — นัดจาก Google Calendar (ลิงก์ iCal ลับ) ของผู้ใช้และของบริษัท (lib/calendar-feeds.js)
 *   biz:<slug> — **งานของทุกสายธุรกิจ** ผ่าน registry — หม้อโปรด, thenext vip,
 *                งานเช่าสถานที่ และธุรกิจใดก็ตามที่ถูกเพิ่มในอนาคต
 *
 * จุดสำคัญ: ปฏิทินไม่รู้จักชื่อธุรกิจใด ๆ ในโค้ด มันถาม lib/business/registry.js
 * เพียงที่เดียว การเปิดธุรกิจใหม่จึงไม่ต้องแก้ไฟล์นี้
 *
 * ทุกแหล่งข้อมูลภายนอกเป็นแบบ best-effort — ระบบต้นทางล่ม ปฏิทินยังขึ้นครบ
 * ทุกอย่างที่เหลือ
 */

import { prisma } from './db';
import { scopeOf } from './rbac';
import { viewingCompanyId } from './company-filter';
import { toISODate } from './thai';
import { expandLeaveDates } from './leave';
import { toCalendarEvent } from './calendar-note';
import { fetchAllJobs, calendarFiltersFor } from './business/registry';
import { externalCalendarEvents, visibleFeeds, FEED_FILTER } from './calendar-feeds';

/** ตัวกรองพื้นฐานที่มีเสมอ — ตัวกรองของสายธุรกิจถูกเติมจาก registry */
export const BASE_CALENDAR_FILTERS = [
  { kind: 'holiday', label: 'วันหยุด', color: '#dc2626' },
  { kind: 'leave', label: 'วันลา', color: '#0ea5e9' },
  { kind: 'event', label: 'งาน/ประชุม', color: '#7c3aed' },
  { kind: 'note', label: 'โน้ตของฉัน', color: '#0d9488' },
];

/** ตัวกรองทั้งหมดสำหรับแถบด้านบนปฏิทิน */
export async function calendarFilters(session) {
  const companyIds = await viewingCompanyIds(session);
  const [bizFilters, feeds] = await Promise.all([
    calendarFiltersFor(companyIds).catch(() => []),
    visibleFeeds(session, await viewingCompanyId(session, 'calendar.view')),
  ]);
  // ป้าย Google Calendar โผล่เฉพาะคนที่มีปฏิทินภายนอกให้เห็นจริง
  return [...BASE_CALENDAR_FILTERS, ...(feeds.length ? [FEED_FILTER] : []), ...bizFilters];
}

/**
 * @param {object} session
 * @param {{year: number, month: number}} range  month เป็น 0-indexed
 * @returns {Promise<Array>}
 */
export async function getCalendarEvents(session, { year, month }) {
  const from = new Date(year, month, 1);
  const to = new Date(year, month + 1, 0, 23, 59, 59, 999);
  /**
   * ขอบเขตบริษัทของปฏิทิน — เคารพตัวเลือกบนแถบบนสุด
   *
   * ปฏิทินรวมวันหยุด วันลา งาน และงานของสายธุรกิจไว้ด้วยกัน เลือก "เฉพาะบริษัท ก"
   * แล้วยังเห็นวันหยุดกับงานของอีกบริษัทค้างอยู่จะอ่านตารางงานผิดทั้งเดือน
   */
  const viewingId = await viewingCompanyId(session, 'calendar.view');
  const companyWhere = viewingId
    ? { companyId: viewingId }
    : scopeOf(session, 'calendar.view') === 'all'
      ? {}
      : { companyId: session.companyId };

  const [holidays, leaves, events, notes] = await Promise.all([
    prisma.companyHoliday.findMany({
      where: {
        ...companyWhere,
        OR: [
          { holidayDate: { gte: from, lte: to } },
          { isRecurring: true }, // เทียบเดือน-วันด้านล่าง
        ],
      },
    }),

    prisma.leaveRequest.findMany({
      where: {
        ...leaveVisibility(session),
        status: { in: ['approved', 'pending'] },
        startDate: { lte: to },
        endDate: { gte: from },
      },
      include: {
        leaveType: { select: { nameTh: true, colorHex: true } },
        employee: { select: { firstName: true, lastName: true, nickname: true } },
      },
      take: 500,
    }),

    prisma.calendarEvent.findMany({
      where: {
        ...companyWhere,
        startAt: { lte: to },
        endAt: { gte: from },
        ...(session.role === 'employee' && session.departmentId
          ? { OR: [{ departmentId: null }, { departmentId: session.departmentId }] }
          : {}),
      },
      take: 300,
    }),

    // โน้ตส่วนตัว — กรองด้วย userId เสมอ ไม่ผูกกับขอบเขตบริษัทเหมือนแหล่งอื่น
    // เพราะเป็นของคนคนเดียว ไม่ใช่ข้อมูลที่แชร์กันในบริษัท
    prisma.calendarNote.findMany({
      where: { userId: session.sub, noteDate: { gte: from, lte: to } },
      take: 200,
    }),
  ]);

  const out = [];

  for (const h of holidays) {
    const d = new Date(h.holidayDate);
    const iso = h.isRecurring
      ? `${year}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      : toISODate(d);
    if (new Date(iso) < from || new Date(iso) > to) continue;
    out.push({
      id: `holiday-${h.id}`,
      kind: 'holiday',
      title: h.title,
      subtitle: h.isPublic ? 'วันหยุดราชการ' : 'วันหยุดบริษัท',
      color: '#dc2626',
      dates: [iso],
    });
  }

  for (const l of leaves) {
    const who = l.employee?.nickname || `${l.employee?.firstName ?? ''} ${l.employee?.lastName ?? ''}`.trim();
    out.push({
      id: `leave-${l.id}`,
      kind: 'leave',
      title: `${who} · ${l.leaveType?.nameTh ?? 'ลา'}`,
      subtitle: l.status === 'pending' ? 'รออนุมัติ' : 'อนุมัติแล้ว',
      color: l.leaveType?.colorHex ?? '#0ea5e9',
      pending: l.status === 'pending',
      dates: expandLeaveDates(l.startDate, l.endDate),
    });
  }

  for (const e of events) {
    out.push({
      id: `event-${e.id}`,
      kind: 'event',
      title: e.title,
      subtitle: e.category,
      color: e.colorHex ?? '#7c3aed',
      dates: expandLeaveDates(e.startAt, e.endAt),
    });
  }

  for (const note of notes) out.push(toCalendarEvent(note));

  // ---- งานของทุกสายธุรกิจ ----
  try {
    const jobs = await fetchAllJobs({
      companyIds: await viewingCompanyIds(session),
      from,
      to,
      limit: 400,
    });

    for (const job of jobs) {
      if (!job.startAt) continue;
      out.push({
        id: job.id,
        kind: `biz:${job.lineSlug}`,
        title: job.title,
        subtitle: [job.lineName, job.subtitle].filter(Boolean).join(' · '),
        color: job.colorHex ?? '#0891b2',
        href: job.href,
        amount: job.amount ?? null,
        dates: expandLeaveDates(job.startAt, job.endAt ?? job.startAt),
      });
    }
  } catch (err) {
    console.warn('[calendar] business jobs unavailable:', err?.message);
  }

  // ---- Google Calendar (ลิงก์ iCal ลับ) ----
  try {
    out.push(...(await externalCalendarEvents(session, { from, to, companyId: viewingId })));
  } catch (err) {
    console.warn('[calendar] external calendars unavailable:', err?.message);
  }

  return out;
}

/** บริษัทที่ session นี้เห็นได้ — undefined = ทุกบริษัท */
async function companyScopeIds(session) {
  return scopeOf(session, 'calendar.view') === 'all' ? undefined : [session.companyId];
}

/**
 * บริษัทที่ปฏิทินควรดึงงานของสายธุรกิจมา — บริษัทที่เลือกไว้ชนะ scope
 * undefined = ทุกบริษัทที่มองเห็นได้ ไม่ใช่ "ไม่เห็นอะไรเลย"
 */
async function viewingCompanyIds(session) {
  const id = await viewingCompanyId(session, 'calendar.view');
  if (id) return [id];
  return companyScopeIds(session);
}

/** ใบลาที่ session นี้เห็นได้บนปฏิทิน */
function leaveVisibility(session) {
  const scope = scopeOf(session, 'leave.view');
  if (scope === 'all') return {};
  if (scope === 'own') return { companyId: session.companyId };
  // พนักงานเห็นของตัวเองและของแผนกตัวเอง เพื่อใช้วางแผนงานร่วมกัน
  return {
    companyId: session.companyId,
    ...(session.departmentId
      ? { employee: { departmentId: session.departmentId } }
      // ต้องเป็น uuid ที่ถูกรูปแบบ: PostgreSQL ปฏิเสธสตริงอย่าง '__none__' ตั้งแต่ชั้น
      // ไดรเวอร์ ทำให้ทั้ง query พังเป็น 500 แทนที่จะคืนรายการว่างอย่างที่ตั้งใจ
      : { employeeId: session.employeeId ?? '00000000-0000-0000-0000-000000000000' }),
  };
}
