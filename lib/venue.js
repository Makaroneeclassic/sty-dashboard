/**
 * สถานที่ให้เช่า — ตรวจวันว่าง และคิดราคาจากช่วงเวลา
 *
 * กติกาการชนคิว: การจองสองรายการชนกันเมื่อช่วงเวลา "เหลื่อมกันจริง" เท่านั้น
 * การจองที่จบ 17:00 กับที่เริ่ม 17:00 ถือว่าไม่ชน — งานหนึ่งเลิกอีกงานเข้าพอดี
 * เป็นเรื่องปกติของสถานที่ให้เช่า ถ้านับว่าชนจะจองต่อกันไม่ได้เลยทั้งวัน
 *
 * การจองที่ถูกยกเลิกไม่กันคิว แต่การจองชั่วคราว (tentative) กัน — คนที่โทรมาจอง
 * ไว้ก่อนควรได้สิทธิ์ก่อน ไม่ใช่โดนแซงเพราะยังไม่ได้วางมัดจำ
 */

import { TZ } from './thai.js';

export const BOOKING_TYPE_LABEL = {
  private_party: 'Private Party',
  filming: 'กองถ่าย',
  meeting: 'ประชุม/สัมมนา',
  other: 'อื่นๆ',
};

/** สถานะที่ยังกันคิวอยู่ — ยกเลิกแล้วไม่กัน */
export const BLOCKING_STATUSES = ['tentative', 'confirmed'];

/** ช่วงเวลาสองช่วงเหลื่อมกันจริงหรือไม่ (ปลายชนปลายไม่นับ) */
export function overlaps(aStart, aEnd, bStart, bEnd) {
  return new Date(aStart) < new Date(bEnd) && new Date(bStart) < new Date(aEnd);
}

/**
 * คิดราคาจากช่วงเวลา
 *
 * เกิน 8 ชั่วโมงคิดเป็นเรทรายวัน ถ้าเรทรายวันถูกกว่าคิดรายชั่วโมง — ลูกค้าที่เช่า
 * ทั้งวันไม่ควรจ่ายแพงกว่าคนที่เช่า 10 ชั่วโมงเพราะระบบคูณชั่วโมงไปเรื่อย ๆ
 *
 * @returns {{hours:number, days:number, amount:number, basis:string}|null}
 */
export function quoteBooking({ startAt, endAt, hourlyRate, dailyRate }) {
  const start = new Date(startAt);
  const end = new Date(endAt);
  const ms = end - start;
  if (!(ms > 0)) return null;

  const hours = Math.ceil(ms / 3_600_000);
  const days = Math.ceil(hours / 24);

  const hourly = Number(hourlyRate ?? 0);
  const daily = Number(dailyRate ?? 0);

  const byHour = hourly > 0 ? hours * hourly : null;
  // เช่าเกิน 8 ชั่วโมงในวันเดียวคิดเป็นหนึ่งวันเต็ม
  const chargeDays = hours > 8 ? Math.max(days, 1) : 0;
  const byDay = daily > 0 && chargeDays > 0 ? chargeDays * daily : null;

  if (byHour == null && byDay == null) return { hours, days, amount: 0, basis: 'ยังไม่ได้ตั้งราคา' };
  if (byHour == null) return { hours, days, amount: round2(byDay), basis: `รายวัน ${chargeDays} วัน` };
  if (byDay == null) return { hours, days, amount: round2(byHour), basis: `รายชั่วโมง ${hours} ชม.` };

  return byDay <= byHour
    ? { hours, days, amount: round2(byDay), basis: `รายวัน ${chargeDays} วัน` }
    : { hours, days, amount: round2(byHour), basis: `รายชั่วโมง ${hours} ชม.` };
}

/** ตรวจข้อมูลการจองก่อนบันทึก คืนข้อความผิดพลาดข้อแรก หรือ null ถ้าผ่าน */
export function validateBooking(input) {
  if (!input?.venueId) return 'กรุณาเลือกสถานที่';
  if (!input?.customerName?.trim()) return 'กรุณากรอกชื่อลูกค้า';
  if (!input?.startAt || !input?.endAt) return 'กรุณาระบุช่วงเวลาที่จอง';

  const start = new Date(input.startAt);
  const end = new Date(input.endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 'รูปแบบวันเวลาไม่ถูกต้อง';
  if (end <= start) return 'เวลาสิ้นสุดต้องอยู่หลังเวลาเริ่ม';
  if (end - start > 30 * 86_400_000) return 'ช่วงเวลาจองยาวเกิน 30 วัน กรุณาแยกเป็นหลายรายการ';

  const guests = input.guestCount;
  if (guests != null && guests !== '' && (!Number.isFinite(Number(guests)) || Number(guests) < 0)) {
    return 'จำนวนแขกต้องเป็นตัวเลขไม่ติดลบ';
  }
  return null;
}

/** ข้อความอธิบายว่าชนกับใคร ใช้ตอบกลับตอนจองซ้อน */
export function describeConflicts(conflicts) {
  return conflicts
    .map((c) => {
      // เวลาไทยเสมอ — เดิมอ่านตามเขตเวลาของเครื่องที่รัน ทำให้ข้อความบอกเวลาที่ชนกัน
      // เพี้ยนไป 7 ชั่วโมงบนเซิร์ฟเวอร์ที่ตั้งเป็น UTC
      const time = (d) =>
        new Date(d).toLocaleTimeString('th-TH', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: TZ,
        });
      return `${c.customerName} (${time(c.startAt)}-${time(c.endAt)})`;
    })
    .join(', ');
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
