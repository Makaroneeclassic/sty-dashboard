/**
 * ป้ายภาษาไทยของค่า enum ใน schema ผลวิเคราะห์ (`area`, `health`)
 *
 * แยกเป็นไฟล์ของตัวเองเพราะทั้งหน้าเว็บฝั่ง client และ lib/ai/insight-report.js
 * ต้องใช้ชุดเดียวกัน แต่ insight-report.js import lib/financial.js ซึ่งลากต่อไปถึง
 * Prisma — คอมโพเนนต์ 'use client' ที่ import ไฟล์นั้นจะดึง Prisma เข้า bundle
 * ของเบราว์เซอร์ ไฟล์นี้ไม่ import อะไรเลย จึงปลอดภัยทั้งสองฝั่ง
 *
 * ประกาศคู่กับ INSIGHT_SCHEMA — เพิ่มค่าใน enum ที่นั่นแล้วต้องเพิ่มป้ายที่นี่ด้วย
 * ไม่งั้นหน้าเว็บจะแสดงคำภาษาอังกฤษดิบ ๆ ของ enum ให้ผู้อ่าน
 */

export const AREA_LABELS = {
  operations: 'การดำเนินงาน',
  marketing: 'การตลาด',
  cost: 'การลดต้นทุน',
  finance: 'การเงิน',
  other: 'อื่น ๆ',
};

export const HEALTH_LABELS = {
  good: 'แข็งแรง',
  watch: 'ต้องเฝ้าดู',
  risk: 'เสี่ยง',
};
