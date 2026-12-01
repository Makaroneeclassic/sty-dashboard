/**
 * ศูนย์ต้นทุน — ค่าใช้จ่ายก้อนนี้เป็นของธุรกิจไหน
 *
 * ใบเบิกจ่าย · เงินทดรองจ่าย · ใบขอซื้อ ต้องระบุว่าเป็นต้นทุนของสายธุรกิจใด หรือเป็น
 * ค่าใช้จ่ายทั่วไปของออฟฟิศ — เดิมไม่มีช่องนี้ หน้าวิเคราะห์ธุรกิจจึงเห็นต้นทุนเฉพาะที่แต่ละ
 * โมดูลเก็บเอง (ทริปรถตู้ · วัตถุดิบหม้อโปรด) ส่วนเงินที่เบิกไปซื้อของให้ธุรกิจนั้นไม่ถูกนับเลย
 * สถานที่ให้เช่าจึงขึ้น "ยังไม่บันทึกต้นทุน" ตลอด ทั้งที่มีค่าใช้จ่ายจริง
 *
 * ใช้คีย์ชุดเดียวกับสายธุรกิจของเอกสารขาย (lib/business-line.js) — รายได้กับต้นทุนของ
 * สายเดียวกันจึงจับคู่กันได้ตรง ๆ · `office` คือค่าใช้จ่ายส่วนกลางที่ไม่ปันให้สายไหน
 *
 * ไฟล์นี้ใช้ได้ทั้งฝั่งเบราว์เซอร์และเซิร์ฟเวอร์ (ไม่ import prisma)
 */

import { BUSINESS_LINES } from './business-line.js';

export const OFFICE = 'office';

export const OFFICE_COST_CENTER = {
  key: OFFICE,
  label: 'ค่าใช้จ่ายทั่วไปภายในออฟฟิศ',
  short: 'ออฟฟิศ',
  hint: 'ค่าเช่า ค่าน้ำไฟ อินเทอร์เน็ต เครื่องเขียน ค่าใช้จ่ายที่ไม่ได้เป็นของธุรกิจใดธุรกิจหนึ่ง',
};

/** คีย์ที่ระบบรับ — สายธุรกิจทั้งหมด + ออฟฟิศ (ตรวจฝั่งเซิร์ฟเวอร์ ไม่ขึ้นกับว่าสายเปิดอยู่ไหม) */
export function isCostCenter(value) {
  return value === OFFICE || Object.prototype.hasOwnProperty.call(BUSINESS_LINES, value ?? '');
}

export function costCenterLabel(value, { short = false } = {}) {
  if (!value) return 'ยังไม่ระบุธุรกิจ';
  if (value === OFFICE) return short ? OFFICE_COST_CENTER.short : OFFICE_COST_CENTER.label;
  const line = BUSINESS_LINES[value];
  return line ? (short ? line.short : line.label) : value;
}

/**
 * ตัวเลือกในฟอร์ม — สายธุรกิจที่เปิดใช้งาน (จากตาราง business_lines) ตามด้วยออฟฟิศ
 * @param {string[]} [activeSlugs] ไม่ส่ง = ทุกสายที่ระบบรู้จัก
 */
export function costCenterOptions(activeSlugs) {
  const keys = Object.keys(BUSINESS_LINES).filter((k) => !activeSlugs || activeSlugs.includes(k));
  return [
    ...keys.map((k) => ({ key: k, label: BUSINESS_LINES[k].label, short: BUSINESS_LINES[k].short })),
    { key: OFFICE, label: OFFICE_COST_CENTER.label, short: OFFICE_COST_CENTER.short },
  ];
}
