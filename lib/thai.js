/**
 * Thai locale helpers.
 *
 * Office staff read dates in พ.ศ. (Buddhist Era = ค.ศ. + 543) and money with
 * thousands separators and two decimals. Every user-facing date in this app
 * goes through here so the format never varies from screen to screen.
 *
 * Timestamps are stored in UTC and rendered in Asia/Bangkok (UTC+7).
 */

export const TZ = 'Asia/Bangkok';

export const MONTHS_TH = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

export const MONTHS_TH_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];

/** อา จ อ พ พฤ ศ ส — index matches Date#getDay() */
export const DAYS_TH_SHORT = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
export const DAYS_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

function asDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * แตกเวลาออกเป็นส่วน ๆ **ตามเวลาไทยเสมอ** ไม่ว่าเครื่องที่รันจะตั้งเขตเวลาอะไร
 *
 * เดิมทุกตัวจัดรูปแบบใช้ getDate()/getHours() ตรง ๆ ซึ่งอ่านตามเขตเวลาของเครื่อง —
 * บนเครื่องพัฒนาที่ตั้งเป็น Asia/Bangkok จึงดูถูกต้อง แต่บนเซิร์ฟเวอร์ที่เป็น UTC
 * (ค่าเริ่มต้นของ VPS แทบทุกเจ้า) เวลาที่แสดงจะเพี้ยนไป 7 ชั่วโมง และวันที่ของงาน
 * ช่วงเย็นจะกลายเป็นวันถัดไป
 *
 * ใช้ Intl แทนการบวกเลข 7 เอง เพราะ Intl รู้จักกฎเขตเวลาจริง ถ้าวันหลังต้องรองรับ
 * ประเทศอื่นก็เปลี่ยนที่ค่าคงที่ TZ ตัวเดียว
 */
function partsInTz(date, timeZone = TZ) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    weekday: 'short',
  });
  const out = {};
  for (const part of fmt.formatToParts(date)) out[part.type] = part.value;
  const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(out.year),
    month: Number(out.month) - 1, // ให้เข้ากับ index ของ MONTHS_TH
    day: Number(out.day),
    hour: Number(out.hour) % 24, // en-US ให้ 24 ตอนเที่ยงคืนในบาง runtime
    minute: Number(out.minute),
    weekday: WEEKDAY[out.weekday] ?? 0,
  };
}

/**
 * อ่านค่าจากช่องกรอกวันเวลา (datetime-local) เป็น **เวลาไทย**
 *
 * `new Date('2026-09-04T18:00')` ตีความสตริงนี้เป็นเวลาท้องถิ่นของเครื่องที่รัน —
 * บนเซิร์ฟเวอร์ UTC จึงกลายเป็น 18:00 UTC = ตีหนึ่งของวันถัดไปตามเวลาไทย
 * ผลคืองานที่ผู้ใช้กรอกว่าหกโมงเย็น ถูกบันทึกคลาดไป 7 ชั่วโมงโดยไม่มีใครสังเกต
 * จนไปเจอตอนกดรับงานไม่ได้เพราะระบบคิดว่ายังไม่ถึงเวลา
 *
 * เติมออฟเซ็ตของไทยให้เองเมื่อสตริงไม่ได้ระบุเขตเวลามา ส่วนค่าที่มี Z หรือ +07:00
 * ติดมาแล้ว (เช่นจาก API อื่น) ปล่อยผ่านตามเดิม
 */
export function parseThaiLocal(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;

  const text = String(value).trim();
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text);
  const looksLocal = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/.test(text);

  let iso = text;
  if (!hasZone && looksLocal) {
    const [datePart, timePart = '00:00'] = text.replace(' ', 'T').split('T');
    iso = `${datePart}T${timePart.length === 5 ? `${timePart}:00` : timePart}+07:00`;
  }

  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** วันเดียวกันตามเวลาไทยหรือไม่ */
export function isSameThaiDay(a, b) {
  const x = asDate(a);
  const y = asDate(b);
  if (!x || !y) return false;
  const p = partsInTz(x);
  const q = partsInTz(y);
  return p.year === q.year && p.month === q.month && p.day === q.day;
}

/** เที่ยงคืนของวันนั้นตามเวลาไทย (คืนเป็นเวลาจริง UTC) */
export function startOfThaiDay(value) {
  const d = asDate(value);
  if (!d) return null;
  const p = partsInTz(d);
  return new Date(
    `${p.year}-${String(p.month + 1).padStart(2, '0')}-${String(p.day).padStart(2, '0')}T00:00:00+07:00`
  );
}

/** "18 ส.ค. 2569" — อ่านตามเวลาไทยเสมอ ไม่ขึ้นกับเขตเวลาของเครื่องที่รัน */
export function formatDateTh(value, { long = false } = {}) {
  const d = asDate(value);
  if (!d) return '-';
  const p = partsInTz(d);
  const months = long ? MONTHS_TH : MONTHS_TH_SHORT;
  return `${p.day} ${months[p.month]} ${p.year + 543}`;
}

/** "18 ส.ค. 2569 14:30" */
export function formatDateTimeTh(value) {
  const d = asDate(value);
  if (!d) return '-';
  const p = partsInTz(d);
  return `${formatDateTh(d)} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')} น.`;
}

/** "สิงหาคม 2569" — heading of the calendar month view */
export function formatMonthYearTh(year, monthIndex) {
  return `${MONTHS_TH[monthIndex]} ${year + 543}`;
}

/** "20 - 22 ส.ค. 2569" / "20 ส.ค. 2569" when both ends fall on the same day */
export function formatDateRangeTh(start, end) {
  const a = asDate(start);
  const b = asDate(end);
  if (!a) return '-';
  if (!b || toISODate(a) === toISODate(b)) return formatDateTh(a);
  const pa = partsInTz(a);
  const pb = partsInTz(b);
  if (pa.month === pb.month && pa.year === pb.year) {
    return `${pa.day} - ${pb.day} ${MONTHS_TH_SHORT[pb.month]} ${pb.year + 543}`;
  }
  return `${formatDateTh(a)} - ${formatDateTh(b)}`;
}

/** "฿12,500.00" */
export function formatBaht(value, { decimals = 2, symbol = true } = {}) {
  const n = Number(value ?? 0);
  const text = n.toLocaleString('th-TH', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return symbol ? `฿${text}` : text;
}

/** "1,234" / "12.5K" / "3.4M" — สำหรับยอดวิวบนการ์ดผลงานวิดีโอ */
export function formatCompact(value) {
  const n = Number(value ?? 0);
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}K`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** "6" / "6.5" — จำนวนวันลา ตัด .0 ทิ้ง */
export function formatDays(value) {
  const n = Number(value ?? 0);
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** Local-midnight YYYY-MM-DD (never shifts a day the way toISOString() does). */
export function toISODate(value) {
  const d = asDate(value);
  if (!d) return null;
  // อ่านตามเวลาไทย — ไม่งั้น "วันนี้" บนเซิร์ฟเวอร์ UTC จะยังเป็นเมื่อวานอยู่
  // ตลอดช่วงเช้าถึงเที่ยงของไทย (00:00–07:00 UTC)
  const p = partsInTz(d);
  return `${p.year}-${String(p.month + 1).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * ค่าสำหรับช่องกรอกวันเวลา ('YYYY-MM-DDTHH:mm') — ตรงข้ามกับ parseThaiLocal()
 *
 * ต้องอ่านเป็นเวลาไทยเสมอ ไม่ใช่ toISOString().slice(0,16) ซึ่งให้เวลา UTC:
 * ฟอร์มแก้ไขจะเปิดขึ้นมาแสดงเวลาย้อนไป 7 ชั่วโมง แล้วพอกดบันทึกโดยไม่แตะช่องเวลา
 * เวลานัดของงานก็ถูกเลื่อนไปเองอีก 7 ชั่วโมงทุกครั้งที่แก้อย่างอื่น
 */
export function toThaiInputValue(value) {
  const d = asDate(value);
  if (!d) return '';
  const p = partsInTz(d);
  const pad = (n) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month + 1)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** "2 ชั่วโมงที่แล้ว" */
export function timeAgoTh(value) {
  const d = asDate(value);
  if (!d) return '-';
  const secs = Math.floor((Date.now() - d.getTime()) / 1000);
  if (secs < 60) return 'เมื่อสักครู่';
  if (secs < 3600) return `${Math.floor(secs / 60)} นาทีที่แล้ว`;
  if (secs < 86400) return `${Math.floor(secs / 3600)} ชั่วโมงที่แล้ว`;
  if (secs < 2592000) return `${Math.floor(secs / 86400)} วันที่แล้ว`;
  return formatDateTh(d);
}

/** "45:30" / "1:02:15" — ความยาววิดีโอ */
export function formatDuration(seconds) {
  const s = Number(seconds ?? 0);
  if (!s) return '-';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** "12.4 MB" */
export function formatFileSize(bytes) {
  const b = Number(bytes ?? 0);
  if (!b) return '-';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let n = b;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** ปี พ.ศ. ปัจจุบัน */
export function currentBuddhistYear() {
  return new Date().getFullYear() + 543;
}

/** พ.ศ. -> ค.ศ. (ฐานข้อมูลเก็บเป็น ค.ศ. เสมอ) */
export function beToCe(year) {
  return Number(year) - 543;
}

export function ceToBe(year) {
  return Number(year) + 543;
}
