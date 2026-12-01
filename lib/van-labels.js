/**
 * ป้ายชื่อและค่าคงที่ของโมดูลรถตู้ — ไม่แตะฐานข้อมูล
 *
 * แยกออกจาก lib/van.js เพราะไฟล์นั้น import prisma ไว้ด้านบน การที่ client
 * component ขอแค่ป้ายชื่อสถานะจึงลาก pg กับ adapter ทั้งก้อนเข้าไปในบันเดิลของ
 * เบราว์เซอร์ (แล้วพังตอน build เพราะ pg เรียก util/types ของ Node)
 * ค่าคงที่ที่ทั้งสองฝั่งใช้ร่วมกันจึงต้องอยู่ในไฟล์ที่ไม่มี dependency ฝั่งเซิร์ฟเวอร์
 */

export const BOOKING_STATUSES = ['PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];

/** สามสถานะนี้ถือว่ายังใช้รถอยู่ — ใช้ตรวจการจองชนกัน */
export const ACTIVE_BOOKING_STATUSES = ['PENDING', 'CONFIRMED', 'IN_PROGRESS'];

export const BOOKING_LABEL = {
  PENDING: 'รอยืนยัน',
  CONFIRMED: 'ยืนยันแล้ว',
  IN_PROGRESS: 'กำลังเดินทาง',
  COMPLETED: 'เสร็จสิ้น',
  CANCELLED: 'ยกเลิก',
};

export const TRIP_LABEL = {
  ESTIMATED: 'ประเมินราคา',
  IN_PROGRESS: 'กำลังเดินทาง',
  COMPLETED: 'เสร็จสิ้น',
  CANCELLED: 'ยกเลิก',
};

/**
 * ใบเสนอราคาที่ถือว่า "ลูกค้ายืนยันแล้ว" จึงเอามาตั้งต้นทริปได้
 *
 * รวม converted/paid/partial ด้วย ไม่ใช่แค่ accepted — ใบที่แปลงเป็นใบแจ้งหนี้
 * หรือชำระเงินมาแล้ว ยิ่งยืนยันหนักแน่นกว่าใบที่เพิ่งเซ็นรับ
 */
export const CONFIRMED_QUOTATION_STATUSES = ['accepted', 'converted', 'paid', 'partial'];
