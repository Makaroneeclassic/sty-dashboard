/**
 * ค่าคงที่ของห้องผู้ตรวจบัญชี (/accounting) ที่ใช้ได้ทั้งฝั่งเซิร์ฟเวอร์และเบราว์เซอร์
 *
 * แยกจาก lib/accounting.js เพราะไฟล์นั้น import prisma — ตัวเลือกหมวดบนหน้าจอ
 * กับตัวที่ route ใช้ตรวจต้องเป็นรายการเดียวกัน ไม่งั้นหมวดที่ติ๊กกับหมวดที่ได้ในไฟล์ไม่ตรงกัน
 */

/**
 * หมวดเอกสาร — ลำดับนี้คือลำดับโฟลเดอร์ใน ZIP และลำดับบนหน้าจอ
 *
 * `permission` คือสิทธิ์ของโมดูลต้นทาง ไม่ใช่ accounting.view — คนที่เข้าหน้านี้ได้
 * แต่ไม่มีสิทธิ์ดูเงินเดือน ต้องไม่ได้สลิปเงินเดือนไปทาง ZIP
 *
 * `optIn` = ไม่ติ๊กไว้ให้ตั้งแต่แรก (สำเนาบัตรประชาชนเป็นข้อมูลส่วนบุคคล ดึงเมื่อจำเป็นเท่านั้น)
 */
export const ACCOUNTING_CATEGORIES = [
  {
    key: 'sales',
    folder: '01-เอกสารขาย',
    label: 'เอกสารขาย',
    hint: 'ใบแจ้งหนี้ · ใบเสร็จ · ใบกำกับภาษี · ใบลดหนี้ (PDF ทุกใบ + หลักฐานรับชำระ + ใบ 50 ทวิ จากลูกค้า)',
    permission: 'sales.view',
  },
  {
    key: 'expenses',
    folder: '02-เบิกจ่าย',
    label: 'เบิกจ่าย',
    hint: 'ใบเบิกที่อนุมัติ/จ่ายแล้ว ตามวันที่ในบิล (PDF) พร้อมใบเสร็จ/ใบกำกับภาษีที่แนบ',
    permission: 'expense.view',
  },
  {
    key: 'advances',
    folder: '03-เงินทดรองจ่าย',
    label: 'เงินทดรองจ่าย',
    hint: 'ใบเงินทดรองพร้อมรายการเคลียร์ (PDF) · ใบเสร็จการใช้จ่าย · สลิปโอน/คืนเงิน',
    permission: 'advance.view',
  },
  {
    key: 'purchase',
    folder: '04-ใบขอซื้อ',
    label: 'ใบขอซื้อ (PR)',
    hint: 'ใบขอซื้อ (PDF) ที่อนุมัติ/สั่งซื้อแล้ว พร้อมใบเสนอราคา สลิปโอนเงิน และใบเสร็จรับเงิน',
    permission: 'purchase.view',
  },
  {
    key: 'payroll',
    folder: '05-เงินเดือน',
    label: 'เงินเดือน',
    hint: 'สรุปรายรอบและสลิปรายคน (PDF) · ประกันสังคม · ภาษีหัก ณ ที่จ่าย · สลิปโอนเงินเดือน',
    permission: 'payroll.view',
  },
  {
    key: 'payee_ids',
    folder: '06-สำเนาบัตรผู้รับเงิน',
    label: 'สำเนาบัตรผู้รับเงิน (บุคคลธรรมดา)',
    hint: 'ใช้ประกอบ ภ.ง.ด.3 — เป็นข้อมูลส่วนบุคคล ติ๊กเมื่อจำเป็นเท่านั้น',
    permission: 'expense.view',
    optIn: true,
  },
  {
    key: 'statements',
    folder: '07-สเตทเม้นธนาคาร',
    label: 'สเตทเม้นธนาคาร',
    hint: 'สเตทเม้นประจำเดือนที่อัปโหลดไว้ในห้องนี้ (นับตามเดือนของสเตทเม้น)',
    permission: 'accounting.view',
  },
  {
    key: 'wht',
    folder: '08-หนังสือรับรองหัก ณ ที่จ่าย 50 ทวิ',
    label: 'หนังสือรับรองหัก ณ ที่จ่าย (50 ทวิ)',
    hint: '50 ทวิ ที่บริษัทออก (ภ.ง.ด.3/53) และร่างที่ทำให้ลูกค้า — PDF บนฟอร์มกรมสรรพากร + ทะเบียน (นับตามวันที่ออก)',
    permission: 'wht.view',
  },
];

export const CATEGORY_KEYS = ACCOUNTING_CATEGORIES.map((c) => c.key);
export const DEFAULT_CATEGORY_KEYS = ACCOUNTING_CATEGORIES.filter((c) => !c.optIn).map((c) => c.key);

/** ช่วงยาวสุดต่อครั้ง — ZIP ของทั้งปีภาษีพอดี ยาวกว่านี้ไฟล์ใหญ่เกินจะโหลดจบในครั้งเดียว */
export const MAX_RANGE_DAYS = 366;

/** ชนิดเอกสารขายที่นับเป็นเอกสารรายได้ (ไม่รวมใบเสนอราคา) */
export const BILLING_DOC_TYPES = ['invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice', 'credit_note'];

const pad = (n) => String(n).padStart(2, '0');
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH = /^\d{4}-\d{2}$/;

/** วันนี้ตามเวลาไทย "YYYY-MM-DD" — ไม่ใช้เวลาเครื่อง เซิร์ฟเวอร์อยู่ UTC */
export function todayTh() {
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
}

function lastDayOf(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}

/** เดือนก่อนหน้าของ "YYYY-MM" */
export function previousMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/**
 * ช่วงวันที่จาก query string
 *
 *   ?month=2026-09                 ทั้งเดือน
 *   ?from=2026-07-01&to=2026-09-30 ช่วงที่กำหนดเอง
 *   ไม่ส่งอะไรมา                    เดือนที่แล้ว — งานตรวจบัญชีทำกับเดือนที่ปิดไปแล้วเสมอ
 *
 * ค่าผิดรูปแบบถอยกลับเป็นค่าตั้งต้น ไม่โยน error — ลิงก์ที่พิมพ์ผิดยังเปิดหน้าได้
 */
export function parseAccountingRange(sp = {}) {
  const get = (k) => (typeof sp.get === 'function' ? sp.get(k) : sp[k]) ?? '';
  const month = get('month');
  let from = get('from');
  let to = get('to');
  let mode = 'month';

  if (ISO_DATE.test(from) && ISO_DATE.test(to)) {
    mode = 'range';
    if (from > to) [from, to] = [to, from];
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    if (days > MAX_RANGE_DAYS) {
      const d = new Date(Date.parse(from) + (MAX_RANGE_DAYS - 1) * 86_400_000);
      to = d.toISOString().slice(0, 10);
    }
  } else {
    const ym = ISO_MONTH.test(month) ? month : previousMonth(todayTh().slice(0, 7));
    from = `${ym}-01`;
    to = lastDayOf(ym);
  }

  return {
    mode,
    from,
    to,
    month: mode === 'month' ? from.slice(0, 7) : null,
    /** รอบเงินเดือน "YYYY-MM" ที่อยู่ในช่วง — เงินเดือนเป็นรายเดือน จึงนับทั้งเดือนที่แตะช่วง */
    fromMonth: from.slice(0, 7),
    toMonth: to.slice(0, 7),
  };
}

/** query string ของช่วง — ใช้ต่อท้ายลิงก์ดาวน์โหลดทุกปุ่ม */
export function rangeQuery(range) {
  return range.mode === 'month' ? `month=${range.month}` : `from=${range.from}&to=${range.to}`;
}

/** เลือกหมวดจาก ?cats=a,b — ค่าว่าง = หมวดตั้งต้น · ตัดค่าที่ไม่รู้จักทิ้ง */
export function parseCategories(value) {
  const list = String(value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((k) => CATEGORY_KEYS.includes(k));
  return list.length ? [...new Set(list)] : DEFAULT_CATEGORY_KEYS;
}
