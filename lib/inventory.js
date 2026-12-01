/**
 * คลังสินค้า — ชนิดการเคลื่อนไหวและการคำนวณยอดคงเหลือ
 *
 * หลักที่ยึดตลอดทั้งโมดูล: **ยอดคงเหลือคำนวณจากการเคลื่อนไหว ไม่ใช่พิมพ์ทับ**
 * ทุกครั้งที่ของเข้าหรือออก ต้องมีแถวใน stock_movements เสมอ ยอดในตารางสินค้า
 * เป็นค่าที่สรุปไว้ให้อ่านเร็ว ไม่ใช่แหล่งความจริง — ถ้าสองค่าไม่ตรงกันให้เชื่อ
 * การเคลื่อนไหว
 *
 * ต้นทุนใช้แบบถัวเฉลี่ยถ่วงน้ำหนัก (weighted average) คิดใหม่ทุกครั้งที่รับของเข้า
 * และ snapshot ต้นทุน ณ เวลานั้นลงในแถวการเคลื่อนไหว — รายงานต้นทุนย้อนหลัง
 * จึงไม่เปลี่ยนค่าเมื่อราคาซื้อรอบใหม่เปลี่ยนไป
 */

/**
 * ประเภทของรายการในคลัง
 *
 * แยกไว้เพราะสองอย่างนี้ใช้คนละแบบ: **วัสดุสิ้นเปลือง** ซื้อมาแล้วเบิกไปใช้จนหมด
 * ส่วน **ทรัพย์สินของบริษัท** (กล้อง โน้ตบุ๊ก เครื่องมือ) ไม่ได้หายไปตอนเบิก —
 * แค่เปลี่ยนมือไปอยู่กับคนที่ยืม แล้วต้องได้คืน การกรองด้วยประเภทจึงเป็นสิ่งแรก
 * ที่คนตรวจนับทรัพย์สินประจำปีต้องการ
 */
export const ITEM_TYPES = {
  supply: { label: 'วัสดุสิ้นเปลือง', tone: 'badge-neutral', hint: 'ซื้อมาเบิกใช้จนหมด เช่น กระดาษ เทป ถ่าน' },
  asset: { label: 'ทรัพย์สินของบริษัท', tone: 'badge-brand', hint: 'ของที่ต้องได้คืน เช่น กล้อง โน้ตบุ๊ก เครื่องมือ' },
  product: { label: 'สินค้าเพื่อขาย', tone: 'badge-ok', hint: 'ของที่ขายให้ลูกค้า' },
  part: { label: 'อะไหล่ / วัสดุซ่อมบำรุง', tone: 'badge-warn', hint: 'ใช้ซ่อมรถหรืออุปกรณ์' },
};

export const DEFAULT_ITEM_TYPE = 'supply';

export const MOVEMENTS = {
  receive: {
    label: 'รับเข้า',
    sign: +1,
    icon: 'ArrowDownToLine',
    tone: 'badge-ok',
    hint: 'ของเข้าคลัง — ซื้อใหม่ รับคืน หรือโอนมาจากคลังอื่น',
    needsCost: true,
  },
  issue: {
    label: 'เบิกออก',
    sign: -1,
    icon: 'ArrowUpFromLine',
    tone: 'badge-info',
    hint: 'เบิกไปใช้งาน — ระบุผู้เบิกหรืองานที่ใช้ในหมายเหตุ',
    needsCost: false,
  },
  waste: {
    label: 'ตัดของเสีย',
    sign: -1,
    icon: 'TriangleAlert',
    tone: 'badge-danger',
    hint: 'ของเสีย ชำรุด หรือหมดอายุ — ต้องระบุสาเหตุ',
    needsCost: false,
    requiresNote: true,
  },
  adjust: {
    label: 'ปรับยอดตามการนับจริง',
    sign: 0, // ตั้งค่าเป็นยอดใหม่ ไม่ใช่บวกลบ
    icon: 'Scale',
    tone: 'badge-warn',
    hint: 'นับสต๊อกแล้วไม่ตรง — กรอกยอดที่นับได้จริง ระบบจะบันทึกส่วนต่างให้',
    needsCost: false,
    requiresNote: true,
  },
};

/**
 * ยอดคงเหลือหลังการเคลื่อนไหวหนึ่งครั้ง
 *
 * `adjust` ต่างจากตัวอื่น: ตัวเลขที่กรอกคือ "ยอดที่นับได้จริง" ไม่ใช่ส่วนต่าง
 * คนนับสต๊อกอ่านตัวเลขจากชั้นวางแล้วพิมพ์ตามนั้น การให้คิดส่วนต่างเองคือที่มาของ
 * ความผิดพลาด
 *
 * @returns {{ nextQuantity:number, delta:number }}
 */
export function applyMovement({ current, movement, quantity }) {
  const def = MOVEMENTS[movement];
  if (!def) throw new Error(`ชนิดการเคลื่อนไหวไม่ถูกต้อง: ${movement}`);

  const qty = Number(quantity);
  const now = Number(current ?? 0);

  if (movement === 'adjust') {
    return { nextQuantity: round2(qty), delta: round2(qty - now) };
  }
  const delta = round2(def.sign * qty);
  return { nextQuantity: round2(now + delta), delta };
}

/**
 * ต้นทุนถัวเฉลี่ยถ่วงน้ำหนักหลังรับของเข้า
 *
 * คิดเฉพาะตอนรับเข้าและเมื่อระบุราคามาเท่านั้น — การเบิกออกไม่เปลี่ยนต้นทุนต่อหน่วย
 * ถ้าคลังว่างอยู่ก่อนหน้า ราคาที่รับเข้ารอบนี้กลายเป็นต้นทุนใหม่ทั้งก้อน
 */
export function weightedAverageCost({ currentQty, currentCost, incomingQty, incomingCost }) {
  const inCost = Number(incomingCost);
  if (!Number.isFinite(inCost) || inCost <= 0) return currentCost ?? null;

  const qtyNow = Math.max(0, Number(currentQty ?? 0));
  const costNow = Number(currentCost ?? 0);
  const qtyIn = Number(incomingQty ?? 0);

  if (qtyNow <= 0 || costNow <= 0) return round2(inCost);

  const total = qtyNow + qtyIn;
  if (total <= 0) return round2(inCost);
  return round2((qtyNow * costNow + qtyIn * inCost) / total);
}

/** ตรวจข้อมูลการเคลื่อนไหวก่อนบันทึก คืนข้อความผิดพลาดข้อแรก หรือ null ถ้าผ่าน */
export function validateMovement({ movement, quantity, note }, item) {
  const def = MOVEMENTS[movement];
  if (!def) return 'กรุณาเลือกชนิดการเคลื่อนไหว';

  const qty = Number(quantity);
  if (!Number.isFinite(qty)) return 'กรุณากรอกจำนวนให้ถูกต้อง';
  if (movement === 'adjust') {
    if (qty < 0) return 'ยอดที่นับได้ติดลบไม่ได้';
  } else if (qty <= 0) {
    return 'จำนวนต้องมากกว่า 0';
  }

  if (def.requiresNote && !note?.trim()) {
    return `กรุณาระบุเหตุผลสำหรับ "${def.label}"`;
  }

  // ห้ามเบิกเกินของที่มี — คลังติดลบแปลว่ามีของหายไปโดยไม่มีใครบันทึก
  // ถ้าของหายจริงต้องใช้ "ปรับยอดตามการนับจริง" ซึ่งบังคับให้ระบุเหตุผล
  if (def.sign < 0 && item) {
    const available = Number(item.quantity ?? 0);
    if (qty > available) {
      return `คลังมีอยู่ ${available} ${item.unit} เบิก ${qty} ไม่ได้ — ถ้าของหายให้ใช้ "ปรับยอดตามการนับจริง"`;
    }
  }
  return null;
}

/** รายการที่ถึงจุดสั่งซื้อซ้ำแล้ว */
export function isLowStock(item) {
  return Number(item.quantity ?? 0) <= Number(item.reorderPoint ?? 0);
}

export function stockValue(items) {
  return round2(items.reduce((s, i) => s + Number(i.quantity ?? 0) * Number(i.unitCost ?? 0), 0));
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
