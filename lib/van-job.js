/**
 * ขั้นตอนการทำงานของทริปรถตู้ — รับงาน → เริ่มงาน → จบงาน → รีวิว
 *
 * กติกาสำคัญที่ต่างจากระบบเดิม:
 *
 * 1. **กดรับงานล่วงหน้าไม่ได้** — ต้องถึงเวลารับรถแล้วเท่านั้น (งานที่เลยเวลามาแล้ว
 *    กดได้ตามปกติ เผื่อคนขับลืมกดตอนออกรถ) เหตุผลคือเวลาที่บันทึกต้องสะท้อนว่า
 *    คนขับอยู่กับรถจริงตอนนั้น ไม่ใช่กดไว้ล่วงหน้าตั้งแต่เมื่อวาน
 *
 * 2. **ต้องมีรูปก่อนเปลี่ยนสถานะ** — เริ่มงานต้องมีรูปไมล์ + รูปสภาพรถ จบงานก็เช่นกัน
 *    รูปคือหลักฐานเดียวที่ใช้เถียงกันได้เมื่อลูกค้าบอกว่ารถมีรอยตั้งแต่ก่อนรับ
 *
 * 3. **งานยังไม่นับเป็นรายได้จนกว่าแอดมินจะรีวิว** — ตอนคนขับปิดงาน ระบบยังไม่รู้
 *    ค่าทางด่วนและค่าใช้จ่ายจริง กำไรที่คำนวณตอนนั้นจึงยังไม่ใช่ของจริง
 *    completedAt (ตัวที่รายงานรายเดือนใช้) จะถูกตั้งตอนรีวิวเสร็จเท่านั้น
 */

// นำเข้าจาก van-cost.js ไม่ใช่ van.js — ไฟล์นี้ถูก import จากฝั่งเบราว์เซอร์ด้วย
// การแตะ lib/van.js จะลาก prisma กับ pg เข้าไปในบันเดิลแล้ว build พัง
import { formatDateTh, startOfThaiDay } from './thai.js';

import { computeTripCost, round2 } from './van-cost.js';

export const JOB_STATUS = {
  ESTIMATED: { key: 'ESTIMATED', label: 'รอรับงาน', tone: 'badge-neutral' },
  ACCEPTED: { key: 'ACCEPTED', label: 'รับงานแล้ว', tone: 'badge-info' },
  IN_PROGRESS: { key: 'IN_PROGRESS', label: 'กำลังเดินทาง', tone: 'badge-warn' },
  PENDING_REVIEW: { key: 'PENDING_REVIEW', label: 'รอแอดมินรีวิว', tone: 'badge-warn' },
  COMPLETED: { key: 'COMPLETED', label: 'เสร็จสิ้น', tone: 'badge-ok' },
  CANCELLED: { key: 'CANCELLED', label: 'ยกเลิก', tone: 'badge-neutral' },
};

/** รูปสภาพรถที่ต้องถ่าย แยกตามขั้นตอน */
export const PHOTO_SETS = {
  startExterior: { label: 'รอบคัน (ก่อนเริ่มงาน)', min: 1, hint: 'ถ่ายให้เห็นทั้งสี่ด้าน อย่างน้อย 1 รูป' },
  startInterior: { label: 'ภายใน (ก่อนเริ่มงาน)', min: 1, hint: 'เบาะหน้า เบาะกลาง เบาะหลัง และห้องเก็บของ' },
  endExterior: { label: 'รอบคัน (ตอนจบงาน)', min: 1, hint: 'ถ่ายมุมเดียวกับตอนเริ่มงานเพื่อเทียบกันได้' },
};

/**
 * กดรับงานได้หรือยัง
 *
 * @returns {{ok: boolean, reason?: string}}
 */
export function canAccept(booking, now = new Date()) {
  if (!booking) return { ok: false, reason: 'ไม่พบงานนี้' };
  if (booking.status === 'CANCELLED') return { ok: false, reason: 'งานนี้ถูกยกเลิกแล้ว' };

  /**
   * รับงานได้ตั้งแต่ "วันรับรถ" ไม่ใช่ต้องรอถึงชั่วโมงที่นัดไว้
   *
   * เดิมเทียบเวลาเป๊ะ ๆ (pickup > now) ผลคืองานที่นัดรับรถหกโมงเย็นของวันนี้
   * คนขับกดรับตอนเช้าไม่ได้ ทั้งที่เขาต้องรู้ตั้งแต่เช้าว่าวันนี้มีงานอะไร เตรียมรถ
   * เติมน้ำมัน และวางแผนเดินทาง — การบังคับให้รอถึงเวลานัดทำให้ปุ่มนี้ไร้ประโยชน์
   * ในทางปฏิบัติ แล้วคนขับก็ไปตกลงกันนอกระบบแทน
   *
   * เทียบเป็น "วันตามเวลาไทย" ไม่ใช่วันตามเขตเวลาของเครื่อง — ไม่งั้นบนเซิร์ฟเวอร์
   * UTC ช่วงเช้าของไทย (00:00–07:00) ระบบจะยังคิดว่าเป็นเมื่อวานอยู่
   */
  const pickup = new Date(booking.pickupAt);
  const pickupDay = startOfThaiDay(pickup);
  const today = startOfThaiDay(now);

  if (pickupDay && today && pickupDay > today) {
    return {
      ok: false,
      reason: `ยังไม่ถึงวันรับรถ (${formatDateTh(pickup)}) — กดรับงานล่วงหน้าข้ามวันไม่ได้`,
    };
  }
  return { ok: true };
}

/** เปลี่ยนสถานะจาก a ไป b ได้ไหม */
export function canTransition(from, to) {
  const allowed = {
    ESTIMATED: ['ACCEPTED', 'CANCELLED'],
    ACCEPTED: ['IN_PROGRESS', 'CANCELLED'],
    IN_PROGRESS: ['PENDING_REVIEW', 'CANCELLED'],
    PENDING_REVIEW: ['COMPLETED'],
    COMPLETED: [],
    CANCELLED: [],
  };
  return (allowed[from] ?? []).includes(to);
}

/**
 * ตรวจข้อมูลตอนเริ่มงาน
 * @returns {string|null} ข้อความผิดพลาด หรือ null เมื่อผ่าน
 */
export function validateStart({ mileage, exteriorImgs, interiorImgs }) {
  const km = Number(mileage);
  if (!Number.isFinite(km) || km <= 0) return 'กรุณากรอกเลขไมล์ก่อนออกรถ';
  if (km > 2_000_000) return 'เลขไมล์ดูผิดปกติ — ตรวจอีกครั้ง';
  if (!Array.isArray(exteriorImgs) || exteriorImgs.length < PHOTO_SETS.startExterior.min) {
    return 'กรุณาถ่ายรูปสภาพรถรอบคันก่อนเริ่มงาน';
  }
  if (!Array.isArray(interiorImgs) || interiorImgs.length < PHOTO_SETS.startInterior.min) {
    return 'กรุณาถ่ายรูปภายในรถก่อนเริ่มงาน';
  }
  return null;
}

/** ตรวจข้อมูลตอนจบงาน — เลขไมล์ต้องไม่ถอยหลังจากตอนเริ่ม */
export function validateFinish({ mileage, exteriorImgs, startMileage }) {
  const km = Number(mileage);
  if (!Number.isFinite(km) || km <= 0) return 'กรุณากรอกเลขไมล์ตอนจบงาน';
  if (startMileage != null && km < Number(startMileage)) {
    return `เลขไมล์ตอนจบ (${km.toLocaleString('th-TH')}) น้อยกว่าตอนเริ่ม (${Number(startMileage).toLocaleString('th-TH')})`;
  }
  if (startMileage != null && km - Number(startMileage) > 5_000) {
    return 'ระยะทางเกิน 5,000 กม. ในงานเดียว — ตรวจเลขไมล์อีกครั้ง';
  }
  if (!Array.isArray(exteriorImgs) || exteriorImgs.length < PHOTO_SETS.endExterior.min) {
    return 'กรุณาถ่ายรูปสภาพรถรอบคันตอนจบงาน';
  }
  return null;
}

/** รายการค่าใช้จ่ายอื่นที่แอดมินมักต้องใส่ตอนรีวิว — ใช้เป็นปุ่มลัดบนหน้าจอ */
export const OTHER_COST_PRESETS = [
  'ค่าทางด่วน',
  'ค่าที่จอดรถ',
  'ค่าล้างรถ',
  'ค่าอาหารคนขับ',
  'ค่าที่พักคนขับ',
  'ค่าปรับ/ใบสั่ง',
];

/** รวมยอดค่าใช้จ่ายอื่นจากรายการที่กรอก */
export function sumOtherCosts(items = []) {
  return items.reduce((sum, item) => {
    const amount = Number(item?.amount);
    return sum + (Number.isFinite(amount) && amount > 0 ? amount : 0);
  }, 0);
}

/**
 * คิดต้นทุนและกำไรสุดท้ายตอนรีวิว
 *
 * ใช้ computeTripCost() ตัวเดียวกับระบบเดิมเป็นฐาน แล้วบวกค่าใช้จ่ายอื่นที่แอดมิน
 * เพิ่งกรอกเข้าไป — ตัวเลขจึงยังเทียบกับงานเก่าได้ ไม่ใช่สูตรใหม่ที่ต่างไปเงียบ ๆ
 */
/**
 * @param {number|null} [customDriverWage]
 *   ค่าแรงคนขับที่ตกลงกันเป็นงาน — ใช้กับคนขับพาร์ทไทม์ซึ่งไม่มีค่าแรงรายวันตายตัว
 *   ส่ง null/undefined = คิดจากค่าแรงรายวัน × จำนวนวัน ตามสูตรเดิม
 */
export function reviewTotals({ car, driverDailyWage = 0, customDriverWage, trip, otherCosts = [] }) {
  const base = computeTripCost({
    car,
    driverDailyWage,
    // ชื่อคีย์ต้องตรงกับที่สูตรเดิมอ่าน (actual* / estDays) ไม่ใช่ชื่อย่อ
    input: {
      actualDistance: Number(trip.actualDistance ?? 0),
      estDays: Number(trip.estDays ?? 1),
      actualTollCost: Number(trip.actualTollCost ?? 0),
      actualOtHours: Number(trip.actualOtHours ?? 0),
      fuelPriceUsed: trip.fuelPriceUsed ?? car?.currentFuelPrice,
      quotedTotal: Number(trip.quotedTotal ?? 0),
      customDriverWage,
    },
  });

  const extra = sumOtherCosts(otherCosts);
  // ค่าใช้จ่ายอื่นที่แอดมินเพิ่งกรอก บวกทับต้นทุนตามสูตรเดิม — ตัวเลขจึงยังเทียบกับ
  // งานเก่าได้ ส่วน otherCost ของสูตรเดิมคือ "ค่าใช้จ่ายอื่นต่อวันของรถ" คนละตัวกัน
  const totalCost = round2(Number(base.actualTotalCost ?? 0) + extra);

  return {
    ...base,
    dailyOtherCost: base.otherCost,
    extraCost: round2(extra),
    totalCost,
    netProfit: round2(Number(trip.quotedTotal ?? 0) - totalCost),
  };
}
