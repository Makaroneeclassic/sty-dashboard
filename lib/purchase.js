/**
 * ใบขอซื้อ (PR) — สถานะ การเปลี่ยนสถานะ และเลขที่เอกสาร
 *
 * ตารางการเปลี่ยนสถานะอยู่ที่นี่ที่เดียว ทั้ง UI (ปุ่มไหนโผล่) และ API
 * (อนุญาตหรือไม่) อ่านจากตารางเดียวกัน ปุ่มที่กดได้จึงไม่มีทางถูก API ปฏิเสธ
 *
 * "ยกเลิกกลับ" (revert) คือการถอนอนุมัติใบที่อนุมัติไปแล้วกลับเป็นรออนุมัติ
 * — ต้องระบุเหตุผลเสมอ และถูกบันทึกลง purchase_request_events
 */

import { isCostCenter } from './cost-center.js';

/**
 * ให้ query เห็นแถวที่ถูกลบแบบกู้คืนได้ด้วย (ตัวกรอง soft-delete ใน lib/db.js ซ่อนให้อัตโนมัติ)
 *
 * ตัวออกเลขที่เอกสารถามว่า "เลขสูงสุดที่ **มีอยู่จริงในตาราง** คืออะไร" ไม่ใช่
 * "เลขสูงสุดที่ยังไม่ถูกลบ" — แถวที่ลบไปแล้วยังคา unique key อยู่ ถ้ามองไม่เห็น
 * จะออกเลขซ้ำแล้วบันทึกไม่ผ่านทั้งใบ
 *
 * ประกาศไว้ในไฟล์นี้เอง ไม่ได้ import จาก lib/db.js เพราะไฟล์นี้ถูกใช้จากฝั่ง
 * client ด้วย (ฟอร์มเรียก validate ตัวเดียวกับ API) — การ import จะลาก Prisma
 * เข้าไปอยู่ในบันเดิลของเบราว์เซอร์
 */
const INCLUDING_DELETED = { deletedAt: undefined };

export const PURCHASE_STATUS_LABEL = {
  draft: 'ร่าง',
  pending: 'รออนุมัติ',
  approved: 'อนุมัติแล้ว',
  rejected: 'ไม่อนุมัติ',
  cancelled: 'ยกเลิก',
  ordered: 'สั่งซื้อแล้ว',
  received: 'รับของแล้ว',
};

export const PURCHASE_STATUS_TONE = {
  draft: 'draft',
  pending: 'pending',
  approved: 'approved',
  rejected: 'rejected',
  cancelled: 'cancelled',
  ordered: 'confirmed',
  received: 'completed',
};

export const PRIORITY_LABEL = {
  normal: 'ปกติ',
  urgent: 'ด่วน',
  critical: 'ด่วนมาก',
};

export const PRIORITY_TONE = {
  normal: 'badge-neutral',
  urgent: 'badge-warn',
  critical: 'badge-danger',
};

/**
 * หมวดของที่ขอซื้อ — ตั้งตายตัวตามที่ร้านกำหนด (เพิ่มหมวดต้องแก้ที่นี่)
 *
 * stock = ของที่ต้องเข้าคลัง ปกติเลือกจากสินค้าในระบบ รายการที่พิมพ์ชื่อเอง (ไม่ผูกสินค้า)
 * ถือเป็น "สินค้าใหม่" ที่ร้านยังไม่เคยมี — ไปเพิ่มรหัสสินค้าตอนรับของ (ใบรับสินค้าจาก PR
 * บังคับให้สร้างหรือผูกสินค้าก่อนบันทึก) ดู isNewPurchaseItem
 */
export const PURCHASE_CATEGORIES = {
  for_sale: { label: 'สินค้าสำหรับขายลูกค้า', stock: true },
  engine_parts: { label: 'อะไหล่เครื่องยนต์', stock: true },
  claim_goods: { label: 'สินค้าสำหรับเคลมลูกค้า', stock: true },
  office_supplies: { label: 'อุปกรณ์สำนักงาน', stock: false },
  fuel: { label: 'ค่าน้ำมัน', stock: false },
};

export const purchaseCategoryLabel = (key) => PURCHASE_CATEGORIES[key]?.label ?? null;

/** หมวดนี้เป็นของเข้าคลังหรือไม่ */
export const isStockCategory = (key) => Boolean(PURCHASE_CATEGORIES[key]?.stock);

/** รายการขอซื้อที่เป็นสินค้าใหม่ (หมวดของเข้าคลัง แต่ยังไม่มีรหัสสินค้าในระบบ) */
export const isNewPurchaseItem = (category, item) =>
  isStockCategory(category) && !item?.inventoryItemId && Boolean(String(item?.name ?? '').trim());

/** เตือนล่วงหน้ากี่วันก่อนถึงกำหนดจ่าย */
export const PURCHASE_DUE_WARN_DAYS = 3;
/** สถานะที่ยังไม่ได้จ่าย — สั่งซื้อแล้ว (ordered) หมายถึงจ่ายแล้วพร้อมแนบสลิป */
export const PURCHASE_UNPAID_STATUSES = ['pending', 'approved'];

/**
 * สถานะกำหนดจ่ายของใบหนึ่ง สำหรับป้ายในหน้ารายการ/รายละเอียด
 * @returns {null | { days: number, tone: string, label: string }} days < 0 = เลยกำหนด
 */
export function paymentDueState(row, now = new Date()) {
  if (!row?.paymentDueDate || !PURCHASE_UNPAID_STATUSES.includes(row.status)) return null;
  const today = new Date(new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10) + 'T00:00:00Z');
  const due = new Date(new Date(row.paymentDueDate).toISOString().slice(0, 10) + 'T00:00:00Z');
  const days = Math.round((due - today) / 86_400_000);
  if (days < 0) return { days, tone: 'badge-danger', label: `เลยกำหนดจ่าย ${Math.abs(days)} วัน` };
  if (days === 0) return { days, tone: 'badge-danger', label: 'ถึงกำหนดจ่ายวันนี้' };
  if (days <= PURCHASE_DUE_WARN_DAYS) return { days, tone: 'badge-warn', label: `อีก ${days} วันถึงกำหนดจ่าย` };
  return { days, tone: 'badge-neutral', label: `กำหนดจ่ายอีก ${days} วัน` };
}

/**
 * การกระทำที่ทำได้จากแต่ละสถานะ
 *   permission — สิทธิ์ที่ต้องมี
 *   requiresReason — บังคับกรอกเหตุผล
 *   byRequester — เจ้าของใบทำเองได้ (ไม่ต้องมีสิทธิ์อนุมัติ)
 */
export const PURCHASE_ACTIONS = {
  submit: {
    label: 'ส่งขออนุมัติ',
    from: ['draft'],
    to: 'pending',
    permission: 'purchase.create',
    byRequester: true,
    requiresReason: false,
  },
  approve: {
    label: 'อนุมัติ',
    from: ['pending'],
    to: 'approved',
    permission: 'purchase.approve',
    requiresReason: false,
  },
  reject: {
    label: 'ไม่อนุมัติ',
    from: ['pending'],
    to: 'rejected',
    permission: 'purchase.approve',
    requiresReason: true,
  },
  /// ถอนอนุมัติกลับมาเป็นรออนุมัติ — ตามที่ผู้ใช้ต้องการ "ยกเลิกกลับได้ พร้อมแนบเหตุผล"
  revert: {
    label: 'ยกเลิกการอนุมัติ',
    from: ['approved', 'rejected'],
    to: 'pending',
    permission: 'purchase.revert',
    requiresReason: true,
  },
  cancel: {
    label: 'ยกเลิกใบ',
    from: ['draft', 'pending', 'approved'],
    to: 'cancelled',
    permission: 'purchase.approve',
    byRequester: true,
    requiresReason: true,
  },
  /**
   * สั่งซื้อ = จ่ายเงินออกไปแล้ว ต้องมีสลิปโอนทุกครั้ง · รับของ ต้องมีใบเสร็จรับเงินทุกครั้ง
   *
   * เดิมกดเปลี่ยนสถานะได้เฉย ๆ ไม่มีหลักฐาน ฝ่ายบัญชีต้องตามขอสลิป/ใบเสร็จทีหลัง
   * ซึ่งมักหาไม่เจอแล้ว — `requiresFile` บอกหน้าจอให้เปิดช่องแนบ และ API ตรวจซ้ำ
   */
  order: {
    label: 'บันทึกว่าสั่งซื้อ/โอนเงินแล้ว',
    from: ['approved'],
    to: 'ordered',
    permission: 'purchase.approve',
    requiresReason: false,
    requiresFile: 'paymentSlip',
  },
  /**
   * รับของ/รับบริการ — ผู้ขอซื้อกดเองได้ (เป็นคนที่รับของจริงหน้างาน) นอกจากผู้อนุมัติ
   *
   * เดิมต้องรอผู้อนุมัติกดให้ ใบ PR จึงค้างที่ "สั่งซื้อแล้ว" ทั้งที่ของมาถึงแล้ว
   * และใบเสร็จอยู่ในมือผู้ขอ — ยังต้องแนบใบเสร็จทุกครั้งเหมือนเดิม
   */
  receive: {
    label: 'บันทึกว่ารับของ/รับบริการแล้ว',
    from: ['ordered'],
    to: 'received',
    permission: 'purchase.approve',
    byRequester: true,
    requiresReason: false,
    requiresFile: 'receipt',
  },
  /** ถอยกลับเพื่อแนบสลิปโอนใหม่/ใบที่กดสั่งซื้อไปโดยยังไม่ได้จ่าย — ล้างสลิปเดิม */
  unorder: {
    label: 'ถอยกลับ: ยังไม่ได้สั่งซื้อ',
    from: ['ordered'],
    to: 'approved',
    permission: 'purchase.approve',
    requiresReason: true,
  },
  /** ถอยกลับเพื่อแนบใบเสร็จใหม่ — ล้างใบเสร็จเดิม */
  unreceive: {
    label: 'ถอยกลับ: ยังไม่ได้รับของ',
    from: ['received'],
    to: 'ordered',
    permission: 'purchase.approve',
    requiresReason: true,
  },
};

export const PURCHASE_FILE_LABEL = {
  paymentSlip: 'สลิปการโอนเงิน',
  receipt: 'ใบเสร็จรับเงิน / ใบกำกับภาษี',
};

/** การกระทำที่ทำได้กับใบนี้ ในสถานะนี้ ด้วยสิทธิ์ที่มี */
export function availableActions({ status, role, isRequester, can }) {
  return Object.entries(PURCHASE_ACTIONS)
    .filter(([, def]) => def.from.includes(status))
    .filter(([, def]) => (def.byRequester && isRequester) || can(role, def.permission))
    .map(([key, def]) => ({ key, ...def }));
}

/** ยอดรวมของใบขอซื้อ */
/**
 * วิธีคิด VAT ของราคาที่กรอกในใบขอซื้อ
 *
 * ต้องเลือกก่อนส่งขออนุมัติเสมอ — ราคาที่ผู้ขายบอกมาว่า "1,070" ตีความได้สองแบบที่
 * ต่างกัน 70 บาท ถ้าไม่ระบุ ผู้อนุมัติจะเดาเอาเองแบบหนึ่งและฝ่ายบัญชีเดาอีกแบบหนึ่ง
 * แล้วยอดที่ตั้งเบิกจริงไม่ตรงกับที่อนุมัติไว้
 */
export const PURCHASE_VAT_MODES = {
  none: { label: 'ไม่มี VAT', hint: 'ผู้ขายไม่ได้จด VAT หรือเป็นสินค้ายกเว้นภาษี' },
  exclusive: { label: 'ยังไม่รวม VAT', hint: 'ราคาที่กรอกยังไม่รวมภาษี ระบบจะบวกให้' },
  inclusive: { label: 'รวม VAT แล้ว', hint: 'ราคาที่กรอกรวมภาษีแล้ว ระบบจะแยกส่วนภาษีออกมาให้' },
};

/**
 * ยอดรวมของใบขอซื้อ
 *
 * `vatMode` ที่ยังไม่ได้เลือก (null) คิดเหมือน 'none' ไว้ก่อน เพื่อให้หน้าจอมีตัวเลข
 * ให้ดูระหว่างกรอก — แต่ฝั่ง API จะไม่ยอมให้ส่งขออนุมัติจนกว่าจะเลือกจริง
 */
export function summarisePurchase({ items = [], vatRate = 0, vatMode = null }) {
  const lines = items.map((i) => ({
    ...i,
    lineTotal: round2(Number(i.quantity ?? 0) * Number(i.unitPrice ?? 0)),
  }));
  const entered = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
  const rate = Number(vatRate ?? 0);

  if (vatMode === 'inclusive' && rate > 0) {
    // ราคาที่กรอกรวมภาษีแล้ว — แยกส่วนภาษีออกจากยอดเดิม ไม่ใช่บวกเพิ่ม
    const vatAmount = round2(entered * (rate / (100 + rate)));
    return { lines, subtotal: round2(entered - vatAmount), vatAmount, totalAmount: entered };
  }

  if (vatMode === 'exclusive' && rate > 0) {
    const vatAmount = round2(entered * (rate / 100));
    return { lines, subtotal: entered, vatAmount, totalAmount: round2(entered + vatAmount) };
  }

  // 'none' และกรณีที่ยังไม่ได้เลือก
  return { lines, subtotal: entered, vatAmount: 0, totalAmount: entered };
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/**
 * เลขที่ใบขอซื้อถัดไป PR-2569-0001
 * นับจากใบล่าสุดของบริษัทในปีนั้น ภายในทรานแซกชันเดียวกับที่สร้างใบ
 */
export async function nextPrNumber(tx, { companyId, year, useBuddhistYear = true }) {
  const displayYear = useBuddhistYear ? year + 543 : year;
  const prefix = `PR-${displayYear}-`;

  const last = await tx.purchaseRequest.findFirst({
    where: { companyId, prNumber: { startsWith: prefix }, ...INCLUDING_DELETED },
    orderBy: { prNumber: 'desc' },
    select: { prNumber: true },
  });

  const lastSeq = last ? Number(last.prNumber.slice(prefix.length)) : 0;
  return `${prefix}${String(lastSeq + 1).padStart(4, '0')}`;
}

/** ใบขอซื้อ: ขอบเขตตามสิทธิ์ + ใบที่ตัวเองเป็นผู้ขอเสมอ (ดู withOwnRecords) */
/**
 * ใบนี้ส่งขออนุมัติได้หรือยัง — คืนข้อความบอกสิ่งที่ยังขาด หรือ null ถ้าครบแล้ว
 *
 * ร่างบันทึกได้แค่มีชื่อเรื่อง ส่วนเงื่อนไขทั้งหมดตรวจตอนส่งขออนุมัติด้วยฟังก์ชันนี้ตัวเดียว
 * ทุกทาง: สร้างแล้วส่งทันที แก้ร่างแล้วส่ง และกด "ส่งขออนุมัติ" จากหน้าใบ — เดิมทางสุดท้าย
 * ไม่ได้ตรวจอะไรเลย ร่างที่ยังไม่เลือกวิธีคิด VAT จึงหลุดไปถึงผู้อนุมัติได้
 *
 * ใช้ได้ทั้งฝั่งเบราว์เซอร์และเซิร์ฟเวอร์ ข้อความที่ผู้ขอเห็นในฟอร์มจึงตรงกับที่ API ตอบ
 *
 * @param {{ title?: string, items?: {name?: string, inventoryItemId?: string|null}[],
 *           category?: string|null, businessLine?: string|null, vatMode?: string|null }} pr
 */
export function purchaseSubmitProblem({ title, items = [], category, businessLine, vatMode }) {
  if (!String(title ?? '').trim()) return 'กรุณากรอกชื่อรายการที่ขอซื้อ';
  const named = items.filter((i) => String(i?.name ?? '').trim());
  if (named.length === 0) return 'กรุณาเพิ่มรายการที่ต้องการซื้ออย่างน้อย 1 รายการ';
  const cat = PURCHASE_CATEGORIES[category];
  if (!cat) return 'กรุณาเลือกหมวดของที่ขอซื้อ';
  if (!isCostCenter(businessLine)) return 'กรุณาเลือกว่าค่าใช้จ่ายนี้เป็นของธุรกิจไหน หรือเป็นค่าใช้จ่ายทั่วไปของออฟฟิศ';
  // "1,070" ที่ผู้ขายบอกมาตีความได้สองแบบต่างกัน 70 บาท — ต้องเลือกให้ชัดก่อนถึงมือผู้อนุมัติ
  if (!PURCHASE_VAT_MODES[vatMode]) return 'กรุณาเลือกว่าราคาที่กรอกคิด VAT อย่างไร ก่อนส่งขออนุมัติ';
  return null;
}

/**
 * ร่างเป็นของผู้ขอคนเดียว — ใส่ต่อท้าย where ของทุก query ที่ดึงใบขอซื้อมาแสดงเป็นรายการ
 *
 * ร่างคือใบที่ยังเขียนไม่เสร็จ ผู้อนุมัติและแอดมินไม่ควรเห็นหรือกดอะไรกับมันได้
 * (เดิมแอดมินที่มีสิทธิ์อนุมัติเห็นร่างของทุกคนในบริษัท และกดยกเลิกให้ได้ด้วย)
 */
export function hideOthersDrafts(session) {
  return session?.employeeId
    ? { OR: [{ status: { not: 'draft' } }, { requesterId: session.employeeId }] }
    : { status: { not: 'draft' } };
}

/** ร่างของคนอื่น — ใช้ตรวจตอนเปิดใบทีละใบ (คู่กับ hideOthersDrafts ที่ใช้กับรายการ) */
export function isOthersDraft(session, row) {
  return row?.status === 'draft' && (!session?.employeeId || session.employeeId !== row.requesterId);
}

export function withOwnRequests(scopeWhere, session) {
  if (!session?.employeeId || Object.keys(scopeWhere ?? {}).length === 0) return scopeWhere ?? {};
  return { OR: [scopeWhere, { requesterId: session.employeeId }] };
}

/**
 * ใบขอซื้อที่ถือเป็นค่าใช้จ่ายแล้ว — "สั่งซื้อ/โอนเงินแล้ว" ขึ้นไป (มีสลิปโอนบังคับ)
 *
 * ใบที่แค่อนุมัติยังไม่มีเงินออก เป็นภาระที่รอจ่าย (AP) ไม่ใช่ค่าใช้จ่าย — กติกาเดียวกับ
 * ใบเบิกที่นับเมื่อจ่าย · วันที่นับคือวันสั่งซื้อ (orderedAt) ใบเก่าที่สั่งซื้อก่อนมีช่องนี้
 * ถอยไปใช้วันที่ขอ
 *
 * ใช้ร่วมกันทั้งภาพรวมการเงิน ต้นทุนรายธุรกิจ และห้องผู้ตรวจบัญชี ตัวเลขทุกหน้าจึงตรงกัน
 */
export const PURCHASE_SPENT_STATUSES = ['ordered', 'received'];

export function purchaseSpentWhere({ gte, lt, lte }) {
  const range = { gte, ...(lt ? { lt } : {}), ...(lte ? { lte } : {}) };
  return {
    deletedAt: null,
    status: { in: PURCHASE_SPENT_STATUSES },
    OR: [{ orderedAt: range }, { orderedAt: null, createdAt: range }],
  };
}

/** วันที่ที่ใบนี้ถูกนับเป็นค่าใช้จ่าย */
export function purchaseSpentDate(row) {
  return row.orderedAt ?? row.createdAt;
}
