/**
 * Leave arithmetic — §4 of the design document.
 *
 * Two rules drive everything here:
 *   1. A leave request costs working days only. Weekends and rows in
 *      company_holidays are skipped, so a Fri–Mon request is 2 days, not 4.
 *   2. The balance is authoritative and is only ever moved inside the same
 *      transaction that changes a request's status, so `used + remaining`
 *      cannot drift from `totalQuota`.
 */

import { toISODate } from './thai.js';

/** Statuses that hold days against a balance. */
export const CONSUMING_STATUSES = ['approved'];

/**
 * Expand company_holidays rows into a Set of 'YYYY-MM-DD' for one year.
 * Recurring rows (isRecurring) match on month-day in every year.
 */
export function holidaySet(holidays, year) {
  const set = new Set();
  for (const h of holidays ?? []) {
    const d = h.holidayDate instanceof Date ? h.holidayDate : new Date(h.holidayDate);
    if (Number.isNaN(d.getTime())) continue;
    if (h.isRecurring) {
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      set.add(`${year}-${m}-${day}`);
    } else {
      set.add(toISODate(d));
    }
  }
  return set;
}

/**
 * Working days between two dates, inclusive.
 *
 * @param {Date|string} start
 * @param {Date|string} end
 * @param {Set<string>} holidays  'YYYY-MM-DD' strings from holidaySet()
 * @param {{halfDay?: boolean}} opts  half-day requests are always a single 0.5
 * @returns {number} days, in 0.5 steps
 */
/** วันหยุดประจำสัปดาห์เริ่มต้น — เสาร์–อาทิตย์ ตามออฟฟิศทั่วไป */
export const DEFAULT_WEEKLY_DAYS_OFF = [0, 6];

/**
 * นับวันลาในช่วงที่เลือก
 *
 * `opts.weeklyDaysOff` = วันหยุดประจำสัปดาห์ของบริษัทนั้น (0=อาทิตย์ … 6=เสาร์)
 * ส่ง [] มาแปลว่าทำงานทุกวัน — ธุรกิจอย่างรถตู้และจัดเลี้ยงเปิดเสาร์–อาทิตย์เป็นปกติ
 * เดิมโค้ดตัดเสาร์–อาทิตย์ทิ้งตายตัว ทำให้พนักงานกลุ่มนี้ยื่นลาวันเสาร์ไม่ได้เลย —
 * ระบบตอบว่า "ช่วงวันที่เลือกเป็นวันหยุดทั้งหมด" ทั้งที่วันนั้นต้องมาทำงานจริง
 *
 * เริ่มและจบวันเดียวกัน = 1 วัน (ถ้าวันนั้นเป็นวันทำงาน) — ลูปนับแบบรวมปลายทั้งสองข้าง
 */
export function countWorkingDays(start, end, holidays = new Set(), opts = {}) {
  const a = new Date(start);
  const b = new Date(end);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b < a) return 0;

  const daysOff = new Set(opts.weeklyDaysOff ?? DEFAULT_WEEKLY_DAYS_OFF);
  const isOff = (date) => daysOff.has(date.getDay()) || holidays.has(toISODate(date));

  if (opts.halfDay) {
    return isOff(a) ? 0 : 0.5;
  }

  let days = 0;
  const cursor = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  const last = new Date(b.getFullYear(), b.getMonth(), b.getDate());
  while (cursor <= last) {
    if (!isOff(cursor)) days += 1;
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

/** Every 'YYYY-MM-DD' a request covers — used to paint the calendar. */
export function expandLeaveDates(startDate, endDate) {
  const out = [];
  const cursor = new Date(startDate);
  const last = new Date(endDate);
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(last.getTime())) return out;

  /**
   * ไล่วันตาม **เวลาไทย** ไม่ใช่เขตเวลาของเครื่องที่รัน
   *
   * เดิมใช้ setHours(0,0,0,0) ซึ่งเป็นเวลาท้องถิ่นของเซิร์ฟเวอร์ — บนเครื่องที่เป็น UTC
   * งานที่จบตอนหนึ่งทุ่มไทย (12:00Z) ยังอยู่วันเดียวกัน แต่งานที่จบตีหนึ่งไทย (18:00Z
   * ของวันก่อน) จะถูกนับว่าจบ "เมื่อวาน" ปฏิทินจึงขาดวันสุดท้ายไป
   * (เจอจริง: ทริป #78 วิ่ง 5 ก.ย. 15:05 → 6 ก.ย. 01:00 น. หน้ารถตู้ขึ้นทั้งสองวัน
   * แต่ปฏิทินรวมกับหน้าแรกขึ้นแค่วันที่ 5)
   *
   * ใช้ toISODate() ซึ่งอ่านวันตามเวลาไทยอยู่แล้ว แล้วเดินทีละวันด้วยการบวก 24 ชม.
   * จากเที่ยงวัน — เที่ยงวันปลอดภัยกว่าเที่ยงคืนเพราะไม่มีทางข้ามวันเองจากการปัดเศษ
   */
  let day = toISODate(cursor);
  const lastDay = toISODate(last);
  if (!day || !lastDay) return out;

  let guard = 0;
  while (day <= lastDay && guard < 400) {
    out.push(day);
    const [y, m, d] = day.split('-').map(Number);
    day = toISODate(new Date(Date.UTC(y, m - 1, d, 12) + 86_400_000));
    guard += 1;
  }
  return out;
}

/**
 * Do two date ranges touch? Used to block a second request over days the
 * employee has already booked.
 */
export function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return new Date(aStart) <= new Date(bEnd) && new Date(bStart) <= new Date(aEnd);
}

/**
 * Check a draft request against the balance before it is written.
 * @returns {{ok: boolean, message?: string, remainingAfter?: number}}
 */
export function checkBalance(balance, requestedDays, leaveType) {
  if (!leaveType?.deductsBalance) {
    return { ok: true, remainingAfter: null };
  }
  if (!balance) {
    return { ok: false, message: 'ยังไม่ได้ตั้งโควต้าวันลาประเภทนี้ กรุณาติดต่อฝ่ายบุคคล' };
  }
  const remaining = Number(balance.remaining ?? 0);
  if (requestedDays > remaining) {
    return {
      ok: false,
      message: `วันลาคงเหลือไม่พอ (ขอ ${requestedDays} วัน เหลือ ${remaining} วัน)`,
      remainingAfter: remaining,
    };
  }
  return { ok: true, remainingAfter: remaining - requestedDays };
}

/**
 * กติกา "ต้องยื่นล่วงหน้า" ต่อประเภทการลา (นับเป็นวันปฏิทิน)
 *
 * ลากิจกับลาพักร้อนเป็นการลาที่วางแผนได้ หัวหน้าจึงต้องมีเวลาจัดคนแทน — ต่างจาก
 * ลาป่วยและลาคลอดที่เกิดขึ้นเองโดยเลือกวันไม่ได้ จึงไม่มีกติกานี้
 *
 * เก็บเป็นตารางเดียวคีย์ด้วย code ของประเภทการลา ปรับจำนวนวันได้ที่นี่ที่เดียว
 */
export const ADVANCE_NOTICE_DAYS = { personal: 3, annual: 3 };

/** จำนวนวันที่ต้องยื่นล่วงหน้าของประเภทนี้ — 0 คือยื่นวันไหนก็ได้ */
export function advanceNoticeDaysOf(leaveType) {
  return ADVANCE_NOTICE_DAYS[leaveType?.code] ?? 0;
}

const MS_PER_DAY = 86_400_000;

/** จำนวนวันปฏิทินจาก a ถึง b โดยตัดเวลาในวันทิ้ง (28 เย็น → 29 เช้า = 1 วัน) */
function calendarDaysBetween(a, b) {
  const from = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  const to = new Date(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((to - from) / MS_PER_DAY);
}

/**
 * ตรวจว่าใบลายื่นล่วงหน้าพอตามกติกาของประเภทนั้นหรือยัง
 *
 * นับเป็นวันปฏิทินจากวันที่ทำรายการถึงวันเริ่มลา ไม่ใช่วันทำการ — พนักงานนับเองได้
 * จากปฏิทินโดยไม่ต้องรู้ว่าบริษัทหยุดวันไหน
 *
 * การลาที่เริ่มไปแล้ว (ย้อนหลัง) ไม่เข้ากติกานี้ เพราะเป็นการ "บันทึก" สิ่งที่เกิดขึ้นแล้ว
 * ไม่ใช่การ "ขอ" ล่วงหน้า
 *
 * @param {{code?: string, nameTh?: string}} leaveType
 * @param {Date|string} startDate
 * @param {Date} now
 * @returns {{ok: boolean, requiredDays: number, noticeDays: number|null, earliestDate: string|null, message?: string}}
 */
export function checkAdvanceNotice(leaveType, startDate, now = new Date()) {
  const requiredDays = advanceNoticeDaysOf(leaveType);
  const earliest = new Date(now.getFullYear(), now.getMonth(), now.getDate() + requiredDays);
  const base = { requiredDays, earliestDate: requiredDays > 0 ? toISODate(earliest) : null };

  if (requiredDays <= 0) return { ok: true, noticeDays: null, ...base };

  const start = new Date(startDate);
  if (Number.isNaN(start.getTime())) return { ok: true, noticeDays: null, ...base };

  const noticeDays = calendarDaysBetween(now, start);
  // ลาย้อนหลังเป็นการบันทึกเหตุการณ์ที่ผ่านไปแล้ว ไม่ใช่การขอล่วงหน้า
  if (noticeDays < 0) return { ok: true, noticeDays, ...base };

  if (noticeDays < requiredDays) {
    return {
      ok: false,
      noticeDays,
      ...base,
      message:
        `${leaveType?.nameTh ?? 'การลาประเภทนี้'}ต้องยื่นล่วงหน้าอย่างน้อย ${requiredDays} วัน — ` +
        `วันเริ่มลาที่เร็วที่สุดที่ยื่นได้วันนี้คือ ${toISODate(earliest)}`,
    };
  }
  return { ok: true, noticeDays, ...base };
}

/**
 * Move `days` against a balance inside an open transaction.
 * Positive `days` consumes; negative returns days on cancel/reject.
 *
 * @param {import('@prisma/client').Prisma.TransactionClient} tx
 */
/**
 * หาก้อนโควต้าที่ใบลาใบนี้ต้องไปหัก
 *
 * ลำดับการหา:
 *   1. ก้อนที่ตั้ง "ช่วงที่ใช้ได้" ครอบวันเริ่มลาไว้ — ลาพักร้อนของหลายบริษัทนับรอบ
 *      จากวันเริ่มงานของแต่ละคน ไม่ใช่ปีปฏิทิน คนที่เข้างานเดือน มี.ค. จึงมีรอบ
 *      มี.ค.–ก.พ. ซึ่งคร่อมสองปีปฏิทิน หาแบบเดิมจะได้ก้อนผิดครึ่งรอบ
 *   2. ถ้าไม่มีก้อนที่ตั้งช่วงไว้ ก็ใช้ก้อนของปีปฏิทินตามเดิม
 *
 * รับได้ทั้ง prisma และ tx — ผู้เรียกที่อยู่ในทรานแซกชันต้องส่ง tx มา ไม่งั้นจะอ่าน
 * ค่าที่ยังไม่ถูกคอมมิตไม่เห็น
 */
export async function resolveBalance(db, { employeeId, leaveTypeId, date, year }) {
  const on = date ? new Date(date) : null;

  if (on && !Number.isNaN(on.getTime())) {
    const scoped = await db.leaveBalance.findFirst({
      where: {
        employeeId,
        leaveTypeId,
        periodStart: { lte: on },
        periodEnd: { gte: on },
      },
      // ช่วงที่เริ่มทีหลังคือรอบที่ใหม่กว่า — ถ้าเผลอตั้งซ้อนกันให้ยึดรอบล่าสุด
      orderBy: { periodStart: 'desc' },
    });
    if (scoped) return scoped;
  }

  const fallbackYear = year ?? (on && !Number.isNaN(on.getTime()) ? leaveYearOf(on) : null);
  if (fallbackYear == null) return null;

  /**
   * ก้อนของปีปฏิทิน — เฉพาะก้อนที่ **ไม่ได้ตั้งรอบไว้**
   *
   * ก้อนที่ตั้งรอบไว้แล้วมีความหมายว่า "ใช้ได้เฉพาะช่วงนี้" ถ้าปล่อยให้ตกมาถึงตรงนี้
   * แล้วหยิบไปใช้ด้วย การตั้งรอบก็ไม่มีความหมายอะไรเลย — ใบลาที่อยู่นอกรอบจะยังหัก
   * ก้อนนั้นเหมือนเดิมโดยไม่มีใครรู้ตัว
   *
   * ผลคือใบลาที่ตกนอกทุกรอบจะหาก้อนไม่เจอ แล้ว checkBalance() ตีกลับว่า
   * "ยังไม่ได้ตั้งโควต้าวันลาประเภทนี้" ซึ่งตรงกับความจริง และเป็นสัญญาณให้ฝ่ายบุคคล
   * ไปตั้งรอบถัดไปให้ ดีกว่าหักเงียบ ๆ จากรอบที่หมดอายุไปแล้ว
   */
  return db.leaveBalance.findFirst({
    where: { employeeId, leaveTypeId, year: fallbackYear, periodStart: null },
  });
}

export async function applyBalanceDelta(tx, { employeeId, leaveTypeId, year, date, days }) {
  const balance = await resolveBalance(tx, { employeeId, leaveTypeId, date, year });
  if (!balance) return null;

  const used = Number(balance.used) + Number(days);
  const total = Number(balance.totalQuota);
  return tx.leaveBalance.update({
    where: { id: balance.id },
    data: {
      used: Math.max(0, used),
      remaining: total - Math.max(0, used),
    },
  });
}

/** Fiscal year a request belongs to — the year its first day falls in. */
export function leaveYearOf(startDate) {
  return new Date(startDate).getFullYear();
}

/** Thai law defaults, seeded per company and editable afterwards (§4.2). */
export const DEFAULT_LEAVE_TYPES = [
  { code: 'sick', nameTh: 'ลาป่วย', nameEn: 'Sick leave', defaultQuota: 30, colorHex: '#f97316', deductsBalance: true, isPaid: true, requiresAttachment: true, attachmentAfterDays: 3, sortOrder: 1 },
  { code: 'personal', nameTh: 'ลากิจ', nameEn: 'Personal leave', defaultQuota: 3, colorHex: '#8b5cf6', deductsBalance: true, isPaid: true, requiresAttachment: false, sortOrder: 2 },
  { code: 'annual', nameTh: 'ลาพักร้อน', nameEn: 'Annual leave', defaultQuota: 6, colorHex: '#0ea5e9', deductsBalance: true, isPaid: true, requiresAttachment: false, sortOrder: 3 },
  { code: 'maternity', nameTh: 'ลาคลอด', nameEn: 'Maternity leave', defaultQuota: 120, colorHex: '#ec4899', deductsBalance: true, isPaid: true, requiresAttachment: true, attachmentAfterDays: 1, sortOrder: 4 },
  { code: 'paternity', nameTh: 'ลาช่วยภรรยาคลอด', nameEn: 'Paternity leave', defaultQuota: 15, colorHex: '#14b8a6', deductsBalance: true, isPaid: true, requiresAttachment: false, sortOrder: 5 },
  { code: 'other', nameTh: 'ลาอื่นๆ', nameEn: 'Other', defaultQuota: 0, colorHex: '#64748b', deductsBalance: false, isPaid: false, requiresAttachment: false, sortOrder: 9 },
];

export const LEAVE_STATUS_LABEL = {
  pending: 'รออนุมัติ',
  approved: 'อนุมัติแล้ว',
  rejected: 'ไม่อนุมัติ',
  cancelled: 'ยกเลิก',
};
