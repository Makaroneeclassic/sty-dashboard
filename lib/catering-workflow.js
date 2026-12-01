/**
 * สถานะออเดอร์และกติกาการเปลี่ยนสถานะของหม้อโปรด
 *
 * ยกมาจากตาราง order_statuses / order_status_transitions ของระบบเดิมทั้งชุด
 * (database/seeds/001_seed_lookups.sql + migration 011 ที่ยุบ role เหลือ 4 ตัว
 * + migration 012 ที่เพิ่มการย้อนสถานะ + migration 013 ที่เปลี่ยนชื่อ completed)
 *
 * เก็บเป็นข้อมูลในไฟล์นี้แทนที่จะ hard-code ในโค้ด เพราะ:
 *   - ใช้ seed ลงตารางได้ตรง ๆ (scripts/seed-catering.mjs)
 *   - หน้าจอ client อ่านได้โดยไม่ต้องยิง API เพิ่ม
 *   - เทียบกับระบบเดิมได้ทีละบรรทัดตอนตรวจว่าย้ายมาครบ
 *
 * **ตารางในฐานข้อมูลคือแหล่งความจริงตอนรัน** ไฟล์นี้เป็นค่าตั้งต้นและเป็นสำเนา
 * ไว้ให้ UI ใช้ตอนที่ยังไม่ได้โหลดจากฐาน — การตรวจสิทธิ์จริงทำจากตารางเสมอ
 */

/** role ของระบบเดิม -> role ของระบบนี้ (lib/rbac.js) */
export const LEGACY_ROLE_MAP = {
  admin: ['owner', 'management', 'admin'],
  manager: ['owner', 'management', 'admin'],
  kitchen: ['owner', 'management', 'admin', 'employee'],
  viewer: [],
};

/**
 * สถานะออเดอร์ — ยุบเหลือเท่าที่มีผลกับการทำงานจริง
 *
 * รุ่นแรกยกมาจากระบบเดิมทั้ง 9 สถานะ (รออนุมัติ → รับมัดจำ → เตรียมของ → ปรุง →
 * แพ็ค → จัดส่ง → เสร็จ) ซึ่งเป็นสายพานของครัวใหญ่ แต่หน้างานจริงของหม้อโปรด
 * คนกดเป็นคนเดียวกันทั้งสาย และกดรวดเดียวตอนงานจบ — ขั้นกลางจึงกลายเป็นการกด
 * ผ่าน ๆ ที่ไม่ได้บอกอะไรใครเลย แถมออเดอร์ที่ลืมกดจะค้างอยู่กลางสายพานตลอดไป
 *
 * เหลือสามจุดที่เปลี่ยนสถานะเพราะ "มีอะไรเกิดขึ้นจริง":
 *   รอจัดส่ง   — เปิดออเดอร์แล้ว ของยังไม่ออกจากครัว
 *   จัดส่งแล้ว — ของออกไปหาลูกค้าแล้ว เหลือปิดบัญชีของงาน
 *   ปิดออเดอร์ — ตัดสต๊อกและใส่ค่าจัดส่งครบ ระบบปิดให้เอง (ดู lib/catering-ops.js)
 *
 * ไม่มี "พักงาน" แล้ว — ออเดอร์ที่ต้องพักคือออเดอร์ที่เลื่อนวันส่ง ซึ่งแก้ที่วันส่ง
 * ตรง ๆ ได้อยู่แล้ว การมีสถานะพักเพิ่มมาทำให้ต้องจำว่าต้องกดกลับด้วย
 */
export const ORDER_STATUSES = [
  { code: 'pending_delivery', nameTh: 'รอจัดส่ง', nameEn: 'Pending Delivery', colorHex: '#F59E0B', sortOrder: 10, isTerminal: false, isCancellable: true, description: 'เปิดออเดอร์แล้ว รอส่งของให้ลูกค้า', emoji: '🧾' },
  // ออกจากครัวไปแล้ว ยกเลิกไม่ได้ — ของอยู่บนรถและลูกค้ารออยู่
  { code: 'delivered', nameTh: 'จัดส่งแล้ว', nameEn: 'Delivered', colorHex: '#3B82F6', sortOrder: 20, isTerminal: false, isCancellable: false, description: 'ส่งถึงลูกค้าแล้ว เหลือตัดสต๊อกและใส่ค่าจัดส่ง', emoji: '🚚' },
  { code: 'completed', nameTh: 'ปิดออเดอร์', nameEn: 'Completed', colorHex: '#10B981', sortOrder: 30, isTerminal: true, isCancellable: false, description: 'ตัดสต๊อกและใส่ค่าจัดส่งครบแล้ว', emoji: '✅' },
  { code: 'cancelled', nameTh: 'ยกเลิก', nameEn: 'Cancelled', colorHex: '#EF4444', sortOrder: 90, isTerminal: true, isCancellable: false, description: 'ยกเลิกออเดอร์', emoji: '❌' },
];

/**
 * การเปลี่ยนสถานะที่อนุญาต
 *
 * `roles: null` = ใครก็ได้ที่เปิดออเดอร์ได้ (ระบบเดิมใช้ NULL ในคอลัมน์ required_role_codes)
 * `note: true`  = ต้องกรอกเหตุผล ไม่งั้นบันทึกไม่ได้
 *
 * ทุกการย้อนสถานะบังคับกรอกเหตุผลเสมอ — การถอยงานกลับคือเรื่องผิดปกติที่คนอื่น
 * ต้องอ่านย้อนได้ว่าเกิดอะไรขึ้น
 */
export const ORDER_TRANSITIONS = [
  { from: 'pending_delivery', to: 'delivered', roles: ['manager', 'kitchen', 'admin'], note: false, description: 'จัดส่งแล้ว' },
  /**
   * ปิดออเดอร์ — ปกติระบบปิดให้เองเมื่อตัดสต๊อกและใส่ค่าจัดส่งครบ
   * เปิดทางให้กดเองไว้ด้วยสำหรับงานที่ไม่ได้ใช้วัตถุดิบจากคลัง (เช่นสั่งจากร้านอื่นมาส่งต่อ)
   */
  { from: 'delivered', to: 'completed', roles: ['manager', 'admin'], note: false, description: 'ปิดออเดอร์' },

  // ---- ย้อนกลับ ----
  { from: 'delivered', to: 'pending_delivery', roles: ['manager', 'admin'], note: true, description: 'ย้อนกลับเป็นรอจัดส่ง' },
  { from: 'completed', to: 'delivered', roles: ['admin'], note: true, description: 'เปิดออเดอร์ที่ปิดไปแล้วกลับมาแก้' },
  /**
   * ปิดแล้วย้อนกลับไปตั้งต้นใหม่ได้เลย ไม่ต้องผ่าน "จัดส่งแล้ว" สองต่อ
   *
   * ออเดอร์ปิดเองอัตโนมัติทันทีที่ตัดสต๊อกและใส่ค่าจัดส่งครบ ของจริงจึงมีกรณีที่
   * ปิดไปแล้วแต่ยังไม่ได้ส่ง (ลูกค้าเลื่อน หรือกดผิดขั้น) — การบังคับให้ย้อนทีละขั้น
   * ทำให้ต้องกดสองรอบและกรอกเหตุผลสองครั้งเพื่อกลับไปจุดเดียว
   */
  { from: 'completed', to: 'pending_delivery', roles: ['admin'], note: true, description: 'ย้อนกลับเป็นรอจัดส่ง' },

  // ---- ยกเลิก ----
  { from: 'pending_delivery', to: 'cancelled', roles: ['manager', 'admin'], note: true, description: 'ยกเลิกออเดอร์' },
];

/**
 * สิ่งที่ต้องทำให้ครบก่อนออเดอร์จะปิดเอง
 *
 * เก็บเป็นรายการเดียวที่ทั้งฝั่งเซิร์ฟเวอร์ (ตัวตัดสินใจปิด) และหน้าจอ (เช็กลิสต์
 * ที่ผู้ใช้เห็น) อ่านร่วมกัน — ถ้าแยกกันเขียน หน้าจอจะบอกว่าครบแล้วแต่ระบบไม่ปิดให้
 */
export const CLOSING_REQUIREMENTS = [
  { key: 'stock', labelTh: 'ตัดสต๊อกวัตถุดิบ', hint: 'เบิกของที่ใช้จริงออกจากคลัง' },
  { key: 'deliveryCost', labelTh: 'ใส่ค่าจัดส่ง', hint: 'บันทึกค่าขนส่งของงานนี้' },
];

/** ประเภทต้นทุนที่นับว่าเป็น "ค่าจัดส่ง" ของเงื่อนไขปิดออเดอร์ */
export const DELIVERY_COST_TYPE = 'transport';

/** สถานะใบเสนอราคา — ระบบเดิมไม่มีตารางคุมการเปลี่ยน จึงเก็บเป็นข้อความบนแถว */
export const QUOTATION_STATUSES = {
  draft: { label: 'ร่าง', color: '#9CA3AF', terminal: false },
  sent: { label: 'ส่งแล้ว', color: '#3B82F6', terminal: false },
  negotiating: { label: 'กำลังต่อรอง', color: '#F59E0B', terminal: false },
  approved: { label: 'อนุมัติแล้ว', color: '#10B981', terminal: false },
  rejected: { label: 'ปฏิเสธ', color: '#EF4444', terminal: true },
  expired: { label: 'หมดอายุ', color: '#6B7280', terminal: true },
  cancelled: { label: 'ยกเลิก', color: '#374151', terminal: true },
};

/** ประเภทของเสีย — ชุดเดียวกับ waste_logs.waste_type ของระบบเดิม */
export const WASTE_TYPES = {
  spoilage: 'เน่าเสีย',
  preparation: 'เสียจากการเตรียม',
  cooking: 'เสียจากการปรุง',
  damaged: 'ชำรุด / หกใส่พื้น',
  expired: 'หมดอายุ',
  customer_return: 'ลูกค้าคืน',
  other: 'อื่นๆ',
};

/**
 * เหตุผลของการตัดสต๊อกด้วยมือ (ไม่ได้ผูกกับออเดอร์ใบไหน)
 *
 * บังคับให้เลือกเหตุผลเสมอ เพราะของที่หายไปจากคลังโดยไม่มีคำอธิบายคือจุดที่ทำให้
 * ยอดคงเหลือกับของจริงเริ่มไม่ตรงกัน แล้วไล่ย้อนทีหลังไม่ได้ว่าหายไปตอนไหน
 *
 * `needsNote: true` = ต้องพิมพ์รายละเอียดเพิ่ม เพราะชื่อเหตุผลอย่างเดียวยังไม่พอ
 * ให้คนอ่านย้อนหลังเข้าใจ
 */
export const ISSUE_REASONS = {
  kitchen_use: { label: 'ใช้ในครัวประจำวัน', needsNote: false },
  recipe_test: { label: 'ทดลองสูตร / พัฒนาเมนู', needsNote: false },
  tasting: { label: 'ให้ลูกค้าชิม / ตัวอย่าง', needsNote: false },
  staff_meal: { label: 'อาหารพนักงาน', needsNote: false },
  transfer_out: { label: 'โอนไปครัวอื่น / สาขา', needsNote: true },
  stock_correction: { label: 'ปรับยอดให้ตรงของจริง (นับสต๊อก)', needsNote: true },
  other: { label: 'อื่น ๆ', needsNote: true },
};

/** ชนิดการเคลื่อนไหวสต๊อก */
export const MOVEMENT_TYPES = {
  receive: { label: 'รับเข้า', sign: +1 },
  consume: { label: 'เบิกใช้ในออเดอร์', sign: -1 },
  waste: { label: 'ตัดของเสีย', sign: -1 },
  adjust_in: { label: 'ปรับเพิ่ม', sign: +1 },
  adjust_out: { label: 'ปรับลด', sign: -1 },
  transfer: { label: 'โอนย้าย', sign: 0 },
  return: { label: 'คืนของ', sign: +1 },
};

/** ประเภทต้นทุนอื่นที่บันทึกเพิ่มได้ตอนปิดงาน */
export const OTHER_COST_TYPES = {
  transport: 'ค่าขนส่ง',
  labor: 'ค่าแรง',
  packaging: 'ค่าบรรจุภัณฑ์',
  utility: 'ค่าน้ำค่าไฟ',
  rental: 'ค่าเช่า',
  other: 'อื่นๆ',
};

/**
 * role ของระบบนี้ผ่านเงื่อนไข required_role_codes ของ transition หรือไม่
 *
 * ระบบเดิมใช้ OR semantics (มี role ใดใน required ก็ผ่าน) — คงไว้เหมือนเดิม
 * `null` แปลว่าใครก็ได้ ไม่ใช่ "ไม่มีใครได้"
 */
export function roleAllowed(transition, sessionRole) {
  const required = transition?.roles ?? transition?.requiredRoleCodes;
  if (required == null) return true;

  const list = Array.isArray(required) ? required : safeParseRoles(required);
  if (list.length === 0) return true;

  return list.some((legacyRole) => (LEGACY_ROLE_MAP[legacyRole] ?? []).includes(sessionRole));
}

/**
 * ระบบเดิมเก็บ required_role_codes ได้สามแบบ (array จริง, JSON string, CSV เก่า)
 * ต้องรับได้ทั้งสามเพราะข้อมูลที่ย้ายมามีปนกัน
 */
function safeParseRoles(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value;
  const text = String(value).trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return text.split(',').map((s) => s.trim()).filter(Boolean);
}

export { safeParseRoles };
