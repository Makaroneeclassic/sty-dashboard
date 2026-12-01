/**
 * โน้ตส่วนตัวบนปฏิทิน — กติกาที่ไม่แตะฐานข้อมูล
 *
 * แยกออกมาเพื่อให้ทดสอบเวลาเตือนได้โดยไม่ต้องต่อฐานข้อมูล เพราะเรื่องเวลาเป็น
 * ส่วนที่พลาดง่ายที่สุด: ระบบรันบนเซิร์ฟเวอร์ที่เขตเวลา UTC แต่ผู้ใช้พิมพ์เวลาไทย
 * ถ้าตีความผิด การเตือน "09:00" จะไปโผล่ตอนบ่ายสี่
 */

/** โน้ตทั้งวันให้ถือว่าเริ่ม 09:00 ตามเวลาไทย — เวลาเริ่มงานปกติของออฟฟิศ */
export const ALL_DAY_ANCHOR = '09:00';

/** ตัวเลือกเตือนล่วงหน้าที่ให้เลือกบนหน้าจอ */
export const REMIND_OPTIONS = [
  { minutes: 0, label: 'ตรงเวลา' },
  { minutes: 15, label: 'ก่อน 15 นาที' },
  { minutes: 30, label: 'ก่อน 30 นาที' },
  { minutes: 60, label: 'ก่อน 1 ชั่วโมง' },
  { minutes: 180, label: 'ก่อน 3 ชั่วโมง' },
  { minutes: 720, label: 'ก่อน 12 ชั่วโมง' },
  { minutes: 1440, label: 'ก่อน 1 วัน' },
];

/** สีที่เลือกได้ — จำกัดไว้เพื่อให้ปฏิทินยังอ่านง่ายเมื่อมีโน้ตหลายสี */
export const NOTE_COLORS = ['#0d9488', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#65a30d'];

const TH_OFFSET_MS = 7 * 60 * 60_000;

/**
 * เวลาที่ต้องส่งการเตือน (UTC) ของโน้ตหนึ่งใบ
 *
 * `noteDate` + `startTime` ที่ผู้ใช้กรอกคือเวลาไทยเสมอ จึงประกอบเป็น UTC ด้วยการ
 * ลบ 7 ชั่วโมง แทนที่จะใช้ `new Date(...)` ตรง ๆ ซึ่งจะตีความตามเขตเวลาของเครื่อง
 * ที่รันโค้ด — เครื่อง dev อยู่ไทย แต่เซิร์ฟเวอร์จริงอยู่ UTC ผลจึงต่างกัน 7 ชั่วโมง
 *
 * @returns {Date|null} null เมื่อไม่ได้เปิดการเตือนหรือข้อมูลไม่พอ
 */
export function remindAtOf({ noteDate, startTime, remindTelegram, remindMinutes = 30 }) {
  if (!remindTelegram) return null;

  const date = String(noteDate ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const time = normaliseTime(startTime) ?? ALL_DAY_ANCHOR;
  const [hours, minutes] = time.split(':').map(Number);

  const thaiWallClock = Date.parse(`${date}T00:00:00.000Z`) + (hours * 60 + minutes) * 60_000;
  const utc = thaiWallClock - TH_OFFSET_MS;
  const lead = Number.isFinite(Number(remindMinutes)) ? Number(remindMinutes) : 30;

  return new Date(utc - lead * 60_000);
}

/** 'HH:mm' ที่ถูกต้อง หรือ null */
export function normaliseTime(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/**
 * ตรวจข้อมูลโน้ตก่อนบันทึก
 * @returns {string|null} ข้อความผิดพลาด หรือ null เมื่อผ่าน
 */
export function validateNote(input) {
  if (!input?.title?.trim()) return 'กรุณาใส่หัวข้อของโน้ต';
  if (input.title.trim().length > 200) return 'หัวข้อยาวเกินไป (สูงสุด 200 ตัวอักษร)';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.noteDate ?? '').slice(0, 10))) {
    return 'วันที่ไม่ถูกต้อง';
  }
  if (input.startTime && !normaliseTime(input.startTime)) return 'เวลาไม่ถูกต้อง (รูปแบบ HH:mm)';
  if (input.detail && String(input.detail).length > 2_000) return 'รายละเอียดยาวเกินไป (สูงสุด 2,000 ตัวอักษร)';
  if (input.colorHex && !NOTE_COLORS.includes(input.colorHex)) return 'สีที่เลือกไม่ถูกต้อง';
  return null;
}

/** แปลงแถวในฐานข้อมูลเป็นรูปแบบเดียวกับเหตุการณ์อื่นบนปฏิทิน */
export function toCalendarEvent(note) {
  const date = toISO(note.noteDate);
  return {
    id: `note-${note.id}`,
    kind: 'note',
    noteId: note.id,
    title: note.startTime ? `${note.startTime} ${note.title}` : note.title,
    subtitle: note.remindTelegram ? 'โน้ตส่วนตัว · แจ้งเตือน Telegram' : 'โน้ตส่วนตัว',
    color: note.colorHex ?? '#0d9488',
    dates: [date],
  };
}

function toISO(value) {
  const date = value instanceof Date ? value : new Date(value);
  // โน้ตเก็บเป็นคอลัมน์ DATE — อ่านกลับมาเป็นเที่ยงคืน UTC จึงตัดสตริงตรง ๆ ได้เลย
  return date.toISOString().slice(0, 10);
}
