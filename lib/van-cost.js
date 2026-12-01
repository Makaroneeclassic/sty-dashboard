/**
 * สูตรต้นทุนและกำไรของทริปรถตู้ — คัดลอกจากระบบเดิมทุกตัวแปร
 *
 *   ต้นทุน = ค่าเสื่อม/วัน + ค่าใช้จ่ายอื่น/วัน + ค่าน้ำมัน + ทางด่วน + ค่าแรงคนขับ + OT
 *   กำไร   = ราคาที่เสนอ − ต้นทุนรวม
 *
 * อยู่แยกจาก lib/van.js (ซึ่ง import prisma) เพราะหน้าจอฝั่งเบราว์เซอร์ต้องคิดยอด
 * ให้ผู้ใช้เห็นก่อนกดบันทึกด้วย — ถ้าอยู่ไฟล์เดียวกัน การ import สูตรจะลาก pg
 * ทั้งก้อนเข้าไปในบันเดิลของเบราว์เซอร์แล้ว build พัง
 */

/**
 * @param {{car: object, driverDailyWage?: number, input: object}} opts
 *
 * `kmPerLiter` ของรถมีความหมายจริงเป็น "ลิตรต่อกิโลเมตร" (ชื่อกำกวมมาแต่เดิม)
 * จึงคูณกับระยะทางและราคาน้ำมันตรง ๆ ตามที่ระบบเดิมทำ
 */
export function computeTripCost({ car, driverDailyWage = 0, input }) {
  const days = Number(input.effectiveDays ?? input.estDays ?? 1) || 1;
  const distance = Number(input.actualDistance ?? 0);
  const fuelPrice = Number(input.fuelPriceUsed ?? car?.currentFuelPrice ?? 0);
  const tollCost = Number(input.actualTollCost ?? 0);
  const otHours = Number(input.actualOtHours ?? 0);
  const quotedTotal = Number(input.quotedTotal ?? 0);

  const depreciation = days * Number(car?.depreciationPerDay ?? 0);
  const otherCost = days * Number(car?.otherDailyCost ?? 0);
  const fuelCost = distance * Number(car?.kmPerLiter ?? 0) * fuelPrice;
  const otCost = otHours * Number(car?.driverOtRate ?? 0);
  const driverWage =
    input.customDriverWage != null ? Number(input.customDriverWage) : days * Number(driverDailyWage);

  const actualTotalCost = depreciation + otherCost + fuelCost + tollCost + driverWage + otCost;

  return {
    days,
    depreciation: round2(depreciation),
    otherCost: round2(otherCost),
    fuelCost: round2(fuelCost),
    tollCost: round2(tollCost),
    driverWage: round2(driverWage),
    otCost: round2(otCost),
    actualTotalCost: round2(actualTotalCost),
    netProfit: round2(quotedTotal - actualTotalCost),
  };
}

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
