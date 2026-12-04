/**
 * ปฏิทินภายนอกแบบ iCal — ดึง "ที่อยู่ลับในรูปแบบ iCal" ของ Google Calendar มาแสดงในปฏิทินรวม
 *
 * ทางเดียว: อ่านอย่างเดียว ไม่เขียนกลับไป Google — ไม่ต้องมีโปรเจกต์ Google Cloud หรือ OAuth
 *
 * การป้องกันที่ตั้งใจไว้:
 *   - รับเฉพาะ https://calendar.google.com/… — เซิร์ฟเวอร์เป็นคนไปดึงลิงก์ที่ผู้ใช้กรอก ถ้าเปิดรับ
 *     ทุก URL พนักงานจะใช้ช่องนี้สั่งเซิร์ฟเวอร์ยิงเข้าเครือข่ายภายในได้ (SSRF) — ไม่ตาม redirect ด้วยเหตุผลเดียวกัน
 *   - ลิงก์เข้ารหัสในฐานข้อมูล และไม่ส่งกลับเบราว์เซอร์ (ใครได้ลิงก์ไปก็เปิดดูปฏิทินได้)
 *   - ดึงแล้วแคชในหน่วยความจำ 10 นาที — เปิดปฏิทินกี่ครั้งก็ไม่ยิง Google ซ้ำ
 *   - ดึงไม่ได้ = ปฏิทินยังขึ้นครบทุกอย่างอื่น แค่ไม่มีนัดจาก Google (best-effort เหมือนแหล่งอื่น)
 *
 * นัดที่ซ้ำ (RRULE) ข้อยกเว้น (EXDATE) และนัดที่ถูกย้ายเฉพาะครั้ง (RECURRENCE-ID) ขยายด้วย
 * ical.js ของ Mozilla — เขียนเองแล้วพลาดง่ายมาก โดยเฉพาะเรื่องเขตเวลา
 */

import ICAL from 'ical.js';
import { prisma } from './db';
import { encrypt, decrypt } from './crypto';

export const FEED_KIND = 'gcal';
export const FEED_FILTER = { kind: FEED_KIND, label: 'Google Calendar', color: '#4285f4' };

const CACHE_TTL_MS = 10 * 60_000;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_BYTES = 5 * 1024 * 1024;
/** กันนัดที่ซ้ำไม่มีวันจบกินเวลา — นัดรายวันย้อนหลังสิบปีก็ยังไม่ถึง */
const MAX_OCCURRENCES_SCANNED = 5_000;
const BANGKOK_OFFSET_MS = 7 * 3600_000;

/** @type {Map<string, {at: number, events: ICAL.Event[]|null, error: string|null}>} */
const CACHE = new Map();

/**
 * ตรวจและจัดรูปลิงก์ — คืน { url } หรือ { error }
 * รับ webcal:// ด้วย (Google บางหน้าให้มาแบบนั้น) แล้วแปลงเป็น https://
 */
export function normaliseFeedUrl(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return { error: 'กรุณาวางลิงก์ iCal' };
  s = s.replace(/^webcal:\/\//i, 'https://');
  let u;
  try {
    u = new URL(s);
  } catch {
    return { error: 'ลิงก์ไม่ถูกต้อง' };
  }
  if (u.protocol !== 'https:' || u.hostname !== 'calendar.google.com') {
    return { error: 'รองรับเฉพาะลิงก์จาก calendar.google.com (ที่อยู่ลับในรูปแบบ iCal)' };
  }
  if (!/\/ical\//.test(u.pathname) || !/\.ics$/i.test(u.pathname)) {
    return { error: 'ต้องเป็นลิงก์ที่ลงท้ายด้วย .ics จากหัวข้อ "ที่อยู่ลับในรูปแบบ iCal"' };
  }
  if (/\/public\/basic\.ics$/i.test(u.pathname)) {
    // ที่อยู่สาธารณะใช้ได้เฉพาะปฏิทินที่เปิดสาธารณะ — คนส่วนใหญ่ได้ 404 แล้วงงว่าทำไม
    return { url: u.toString(), warning: 'นี่คือที่อยู่สาธารณะ ใช้ได้เฉพาะปฏิทินที่เปิดเป็นสาธารณะ — ถ้าดึงไม่ได้ให้ใช้ "ที่อยู่ลับ" แทน' };
  }
  return { url: u.toString() };
}

/** ซ่อนลิงก์ เหลือแค่ให้รู้ว่าเป็นของบัญชีไหน */
export function describeFeedUrl(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/');
    const id = decodeURIComponent(parts[parts.indexOf('ical') + 1] ?? '');
    return id ? `${id.replace(/(.{3}).*(@.*)/, '$1•••$2')}` : 'calendar.google.com';
  } catch {
    return 'calendar.google.com';
  }
}

/** ดึงและแยกนัดจากลิงก์ — คืน { events } หรือ { error } (ไม่ throw) */
async function fetchAndParse(url) {
  let res;
  try {
    res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { accept: 'text/calendar' },
      cache: 'no-store',
    });
  } catch (err) {
    return { error: err?.name === 'TimeoutError' ? 'Google ไม่ตอบภายใน 15 วินาที' : 'ต่อ Google ไม่ได้' };
  }
  if (res.status === 404 || res.status === 403) {
    return { error: 'Google ไม่ให้เปิดลิงก์นี้ (ลิงก์ถูกรีเซ็ตแล้ว หรือใช้ที่อยู่สาธารณะกับปฏิทินส่วนตัว)' };
  }
  if (res.status >= 300 && res.status < 400) return { error: 'ลิงก์ถูกเปลี่ยนเส้นทาง — คัดลอก "ที่อยู่ลับ" มาใหม่' };
  if (!res.ok) return { error: `Google ตอบกลับ HTTP ${res.status}` };

  const length = Number(res.headers.get('content-length') ?? 0);
  if (length > MAX_BYTES) return { error: 'ปฏิทินใหญ่เกิน 5 MB' };
  const text = await res.text();
  if (text.length > MAX_BYTES) return { error: 'ปฏิทินใหญ่เกิน 5 MB' };
  if (!text.includes('BEGIN:VCALENDAR')) return { error: 'ลิงก์นี้ไม่ได้ส่งข้อมูลปฏิทินกลับมา' };

  try {
    return { events: parseIcs(text) };
  } catch (err) {
    console.warn('[calendar-feeds] parse failed:', err?.message);
    return { error: 'อ่านข้อมูลปฏิทินไม่ออก' };
  }
}

/** ข้อความ .ics → ICAL.Event[] (นัดหลัก โดยผูกนัดที่ถูกย้ายเฉพาะครั้งไว้กับนัดหลักแล้ว) */
export function parseIcs(text) {
  const root = new ICAL.Component(ICAL.parse(text));
  for (const tz of root.getAllSubcomponents('vtimezone')) {
    const id = tz.getFirstPropertyValue('tzid');
    if (id && !ICAL.TimezoneService.has(id)) ICAL.TimezoneService.register(tz);
  }

  const masters = new Map();
  const exceptions = [];
  for (const vevent of root.getAllSubcomponents('vevent')) {
    const status = String(vevent.getFirstPropertyValue('status') ?? '').toUpperCase();
    const event = new ICAL.Event(vevent);
    if (event.isRecurrenceException()) exceptions.push({ event, cancelled: status === 'CANCELLED' });
    else if (status !== 'CANCELLED') masters.set(event.uid, event);
  }
  for (const { event } of exceptions) {
    const master = masters.get(event.uid);
    // ข้อยกเว้นที่ "ยกเลิก" ก็ผูกไว้ด้วย — getOccurrenceDetails จะคืนข้อมูลของมันแทนนัดเดิม แล้วเราข้ามทิ้ง
    if (master) master.relateException(event);
  }
  return [...masters.values()];
}

/** วันที่ YYYY-MM-DD ตามเวลาไทย และเวลา HH:mm */
function bangkokParts(jsDate) {
  const iso = new Date(jsDate.getTime() + BANGKOK_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** รายการวัน YYYY-MM-DD ตั้งแต่ a ถึง b (รวมทั้งสองวัน) */
function daysBetween(a, b) {
  const out = [];
  const cur = new Date(`${a}T00:00:00Z`);
  const end = new Date(`${b}T00:00:00Z`);
  for (let i = 0; cur <= end && i < 62; i++) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/** หนึ่งครั้งของนัด → { dates, time } ตามเวลาไทย */
function occurrenceDays(start, end) {
  if (start.isDate) {
    // นัดทั้งวัน: DTEND เป็นวันถัดจากวันสุดท้าย (exclusive)
    const s = start.toString().slice(0, 10);
    let e = s;
    if (end) {
      const last = end.clone();
      last.adjust(-1, 0, 0, 0);
      e = last.toString().slice(0, 10);
      if (e < s) e = s;
    }
    return { dates: daysBetween(s, e), time: null };
  }
  const s = bangkokParts(start.toJSDate());
  // จบตรงเที่ยงคืนพอดีไม่นับวันถัดไป
  const e = end ? bangkokParts(new Date(end.toJSDate().getTime() - 1)) : s;
  return { dates: daysBetween(s.date, e.date < s.date ? s.date : e.date), time: s.time };
}

/**
 * นัดที่ทับช่วง [from, to] ของปฏิทินเดียว ในรูปเดียวกับแหล่งอื่นของ lib/calendar.js
 * @param {ICAL.Event[]} events
 */
export function eventsInRange(events, feed, from, to) {
  const out = [];
  const rangeStart = from.getTime();
  const rangeEnd = to.getTime();
  // from/to สร้างด้วย new Date(year, month, …) ตามเวลาเครื่อง — ตัดวันด้วยวันที่ของเครื่องเหมือนกัน
  // ส่วนการกรองด้วยเวลาด้านล่างเผื่อ ±1 วันไว้แล้ว ค่อยมาตัดให้ตรงเดือนตรงนี้
  const localIso = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromIso = localIso(from);
  const toIso = localIso(to);

  const push = (uid, start, end, item) => {
    const { dates, time } = occurrenceDays(start, end);
    const visible = dates.filter((d) => d >= fromIso && d <= toIso);
    if (visible.length === 0) return;
    const location = item.location ? String(item.location).slice(0, 120) : null;
    out.push({
      id: `${FEED_KIND}-${feed.id}-${uid}-${dates[0]}${time ?? ''}`,
      kind: FEED_KIND,
      title: `${time ? `${time} ` : ''}${item.summary || '(ไม่มีชื่อ)'}`,
      subtitle: [feed.name, location].filter(Boolean).join(' · '),
      color: feed.colorHex || FEED_FILTER.color,
      dates: visible,
    });
  };

  for (const event of events) {
    try {
      if (!event.isRecurring()) {
        const s = event.startDate;
        if (!s) continue;
        const e = event.endDate ?? s;
        if (e.toJSDate().getTime() < rangeStart - 86_400_000 || s.toJSDate().getTime() > rangeEnd + 86_400_000) continue;
        push(event.uid, s, e, event);
        continue;
      }

      const it = event.iterator();
      let next;
      for (let i = 0; (next = it.next()) && i < MAX_OCCURRENCES_SCANNED; i++) {
        const t = next.toJSDate().getTime();
        if (t > rangeEnd + 86_400_000) break;
        const details = event.getOccurrenceDetails(next);
        const endT = details.endDate ? details.endDate.toJSDate().getTime() : t;
        if (endT < rangeStart - 86_400_000) continue;
        // ครั้งที่ถูกยกเลิกเฉพาะครั้ง
        const st = String(details.item.component.getFirstPropertyValue('status') ?? '').toUpperCase();
        if (st === 'CANCELLED') continue;
        push(event.uid, details.startDate, details.endDate, details.item);
      }
    } catch (err) {
      // นัดเดียวที่ผิดรูปไม่ควรทำให้ทั้งปฏิทินหาย
      console.warn('[calendar-feeds] skip event', event?.uid, err?.message);
    }
  }
  return out;
}

/** นัดของปฏิทินหนึ่ง — ใช้แคช 10 นาที และบันทึกสถานะการดึงล่าสุดไว้ให้หน้าตั้งค่าแสดง */
async function feedEvents(feed) {
  const hit = CACHE.get(feed.id);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit;

  const url = decrypt(feed.urlEncrypted);
  const result = url ? await fetchAndParse(url) : { error: 'ถอดรหัสลิงก์ไม่ได้ — ลบแล้วเพิ่มใหม่' };
  const entry = { at: Date.now(), events: result.events ?? hit?.events ?? null, error: result.error ?? null };
  CACHE.set(feed.id, entry);

  prisma.calendarFeed
    .update({
      where: { id: feed.id },
      data: { lastFetchedAt: new Date(), lastError: entry.error ? entry.error.slice(0, 300) : null },
    })
    .catch(() => {});
  return entry;
}

/** ปฏิทินที่ session นี้เห็น: ของตัวเอง + ปฏิทินกลางของบริษัทที่กำลังดู */
export async function visibleFeeds(session, companyId) {
  try {
    return await prisma.calendarFeed.findMany({
      where: {
        isActive: true,
        OR: [{ userId: session.sub }, { userId: null, companyId: companyId ?? session.companyId }],
      },
      orderBy: { createdAt: 'asc' },
    });
  } catch (err) {
    // ตารางยังไม่ถูกสร้าง (ยังไม่ได้ db push) — ปฏิทินส่วนอื่นต้องขึ้นได้ตามปกติ
    console.warn('[calendar-feeds] read calendar_feeds failed:', err?.message);
    return [];
  }
}

/** นัดจากทุกปฏิทินภายนอกที่เห็นได้ ในช่วงเดือนที่ดู */
export async function externalCalendarEvents(session, { from, to, companyId }) {
  const feeds = await visibleFeeds(session, companyId);
  if (feeds.length === 0) return [];
  const lists = await Promise.all(
    feeds.map(async (feed) => {
      const { events } = await feedEvents(feed);
      return events ? eventsInRange(events, feed, from, to) : [];
    })
  );
  return lists.flat();
}

/** ทดสอบลิงก์ก่อนบันทึก — คืนจำนวนนัด หรือเหตุผลที่ใช้ไม่ได้ */
export async function testFeedUrl(url) {
  const result = await fetchAndParse(url);
  if (result.error) return { ok: false, error: result.error };
  return { ok: true, events: result.events.length };
}

/** ปฏิทินกลางของบริษัท (ทุกคนเห็น) จัดการได้เฉพาะเจ้าของระบบและบริหาร */
export const canManageCompanyFeeds = (session) => session.role === 'owner' || session.role === 'management';

export function forgetFeedCache(id) {
  CACHE.delete(id);
}

/** แถวในตาราง → ข้อมูลที่ส่งให้หน้าจอได้ (ไม่มีลิงก์) */
export function publicFeed(feed) {
  const url = decrypt(feed.urlEncrypted);
  return {
    id: feed.id,
    name: feed.name,
    scope: feed.userId ? 'personal' : 'company',
    colorHex: feed.colorHex,
    account: url ? describeFeedUrl(url) : null,
    lastFetchedAt: feed.lastFetchedAt,
    lastError: feed.lastError,
  };
}

export { encrypt as encryptFeedUrl };
