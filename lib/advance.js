/**
 * เงินทดรองจ่ายและการเคลียร์บิล (Cash Advance & Clearing)
 *
 * ลำดับของเงินต่างจากใบเบิกจ่ายใน lib/expense.js:
 *   ใบเบิกจ่าย    — พนักงานออกเงินไปก่อน แล้วเบิกคืน จบในขั้นตอนเดียว
 *   เงินทดรองจ่าย — บริษัทโอนให้ก่อน ใช้จ่าย แล้วกลับมาเคลียร์ จบเมื่อส่วนต่างเป็นศูนย์
 *
 * ผู้เกี่ยวข้องสามฝ่ายตามข้อกำหนด แมพเข้ากับสิทธิ์ในระบบดังนี้:
 *   Requester (ผู้เบิก)      -> advance.create  ทุกคนที่มีข้อมูลพนักงาน
 *   Approver  (หัวหน้างาน)   -> advance.approve อนุมัติการเบิก และตรวจบิลตอนเคลียร์
 *   Finance   (ฝ่ายการเงิน)  -> advance.pay     โอนเงินทดรอง และกระทบยอดส่วนต่าง
 *
 * แยกสองสิทธิ์หลังออกจากกันเพื่อให้บริษัทที่มีคนคนละคนทำได้จริง ถ้าเป็นบริษัทเล็ก
 * คนเดียวถือทั้งสองสิทธิ์ก็ทำงานได้ตามปกติ แต่ประวัติจะยังบันทึกแยกว่าใครทำขั้นไหน
 */

// หมวดค่าใช้จ่ายใช้ชุดเดียวกับใบเบิกจ่าย — บิลใบเดียวกันไม่ควรมีชื่อหมวดสองแบบ
// import แยกจาก export เพราะ `export ... from` ไม่ได้ผูกชื่อไว้ในไฟล์นี้
// ซึ่ง validateItem() ด้านล่างต้องใช้
import {
  EXPENSE_CATEGORY,
  EVIDENCE_TYPES,
  isCitizenId,
  splitWithholding,
  validateCashItems,
} from './expense.js';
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

export { EXPENSE_CATEGORY, EXPENSE_CATEGORY as ADVANCE_CATEGORY };

export const ADVANCE_STATUS = {
  draft: { label: 'ร่าง', tone: 'draft', short: 'ร่าง' },
  pending_advance_approval: { label: 'รอหัวหน้าอนุมัติการเบิก', tone: 'pending', short: 'รออนุมัติ' },
  pending_payment: { label: 'รอการเงินโอนเงิน', tone: 'pending', short: 'รอโอนเงิน' },
  advance_paid: { label: 'รับเงินแล้ว — รอเคลียร์บิล', tone: 'confirmed', short: 'รอเคลียร์บิล' },
  pending_clearing_approval: { label: 'ส่งบิลแล้ว รอตรวจสอบ', tone: 'pending', short: 'รอตรวจบิล' },
  /**
   * ใช้เกินวงเงิน — แยกสถานะออกจาก "รอตรวจบิล" ธรรมดา
   *
   * พนักงานควักเงินตัวเองไปก่อนแล้ว การเห็นสถานะเดียวกับใบที่ใช้ไม่เกินทำให้ไม่รู้ว่า
   * เงินส่วนตัวของตัวเองค้างอยู่ขั้นไหน และผู้อนุมัติก็ไม่รู้ว่าใบไหนต้องรีบดูก่อน
   */
  pending_excess_approval: {
    label: 'ใช้เกินวงเงิน — รออนุมัติส่วนเกิน',
    tone: 'tentative',
    short: 'รออนุมัติส่วนเกิน',
  },
  pending_reconcile: { label: 'รอจัดการส่วนต่าง', tone: 'tentative', short: 'รอเคลียร์ส่วนต่าง' },
  /** ผู้เคลียร์บิลแนบสลิปคืนเงินแล้ว — การเงินต้องเช็คว่าเงินเข้าจริงก่อนปิด */
  pending_refund_verify: {
    label: 'โอนคืนบริษัทแล้ว — รอการเงินตรวจรับ',
    tone: 'processing',
    short: 'รอตรวจรับเงินคืน',
  },
  /** อนุมัติส่วนเกินแล้ว เหลือแค่การเงินโอนเงินคืน — ปลายทางของเงินที่พนักงานสำรองไป */
  pending_reimbursement: {
    label: 'อนุมัติแล้ว — รอโอนเงินคืนพนักงาน',
    tone: 'processing',
    short: 'รอโอนคืนพนักงาน',
  },
  completed: { label: 'ปิดรายการเรียบร้อย', tone: 'completed', short: 'เสร็จสิ้น' },
  rejected: { label: 'ถูกปฏิเสธ', tone: 'rejected', short: 'ปฏิเสธ' },
  cancelled: { label: 'ยกเลิก', tone: 'cancelled', short: 'ยกเลิก' },
};

export const PAY_METHOD_LABEL = {
  transfer: 'โอนเข้าบัญชี',
  cash: 'เงินสด',
};

/**
 * ตารางการเปลี่ยนสถานะ
 *
 *   permission     สิทธิ์ที่ต้องมี
 *   byOwner        ผู้เบิกทำเองได้โดยไม่ต้องมีสิทธิ์นั้น
 *   requiresReason บังคับกรอกเหตุผล
 *   requiresSlip   บังคับแนบหลักฐานการโอน
 *   to             สถานะปลายทาง (null = คำนวณตอนรัน ดู resolveClearingTarget)
 */
export const ADVANCE_ACTIONS = {
  submit: {
    label: 'ส่งขออนุมัติ',
    from: ['draft'],
    to: 'pending_advance_approval',
    permission: 'advance.create',
    byOwner: true,
  },
  approve: {
    label: 'อนุมัติการเบิก',
    from: ['pending_advance_approval'],
    to: 'pending_payment',
    permission: 'advance.approve',
  },
  reject: {
    label: 'ปฏิเสธคำขอ',
    from: ['pending_advance_approval', 'pending_clearing_approval', 'pending_excess_approval'],
    to: 'rejected',
    permission: 'advance.approve',
    requiresReason: true,
  },
  pay: {
    label: 'บันทึกการโอนเงินทดรอง',
    from: ['pending_payment'],
    to: 'advance_paid',
    permission: 'advance.pay',
    requiresSlip: true,
  },
  submitClearing: {
    label: 'ส่งบิลเคลียร์ยอด',
    from: ['advance_paid'],
    // null = คิดตอนรัน — ใช้เกินวงเงินไปเข้าคิว "รออนุมัติส่วนเกิน" (ดู resolveSubmitTarget)
    to: null,
    permission: 'advance.create',
    byOwner: true,
  },
  /// ตีบิลกลับให้ผู้เบิกแก้ — ไม่ใช่การปฏิเสธทั้งรายการ เงินยังอยู่ที่พนักงาน
  returnClearing: {
    label: 'ตีกลับให้แก้บิล',
    from: ['pending_clearing_approval', 'pending_excess_approval'],
    to: 'advance_paid',
    permission: 'advance.approve',
    requiresReason: true,
  },
  approveClearing: {
    label: 'อนุมัติการเคลียร์บิล',
    from: ['pending_clearing_approval', 'pending_excess_approval'],
    to: null, // คิดตอนรันจากส่วนต่าง (ดู resolveClearingTarget)
    permission: 'advance.approve',
  },
  /**
   * ผู้เคลียร์บิลโอนเงินที่ใช้ไม่หมดคืนบริษัท แล้วแนบสลิปเอง
   *
   * เดิมมีแต่การเงินที่กด "บันทึกการกระทบยอด" ได้ คนที่ต้องคืนเงินจึงไม่มีปุ่มให้กด
   * ต้องส่งสลิปทางแชทแล้วรอให้คนอื่นมาแนบแทน — รายการค้างอยู่เพราะไม่มีใครรู้ว่าเป็นตาใคร
   * ไม่ปิดรายการทันที: สลิปเป็นแค่คำยืนยันของผู้โอน การเงินต้องเห็นเงินเข้าก่อน
   */
  returnRefund: {
    label: 'แนบสลิปและยืนยันคืนเงินแล้ว',
    from: ['pending_reconcile'],
    to: 'pending_refund_verify',
    permission: 'advance.pay',
    byOwner: true,
    requiresSlip: true,
  },
  confirmRefund: {
    label: 'ยืนยันได้รับเงินคืนแล้ว',
    from: ['pending_refund_verify'],
    to: 'completed',
    permission: 'advance.pay',
  },
  rejectRefund: {
    label: 'สลิปไม่ถูกต้อง — ให้แนบใหม่',
    from: ['pending_refund_verify'],
    to: 'pending_reconcile',
    permission: 'advance.pay',
    requiresReason: true,
  },
  settle: {
    label: 'บันทึกการกระทบยอด',
    from: ['pending_reconcile', 'pending_reimbursement'],
    to: 'completed',
    permission: 'advance.pay',
    requiresSlip: true,
  },
  cancel: {
    label: 'ยกเลิกรายการ',
    from: ['draft', 'pending_advance_approval', 'pending_payment'],
    to: 'cancelled',
    permission: 'advance.approve',
    byOwner: true,
    requiresReason: true,
  },
};

/** การกระทำที่ทำได้กับรายการนี้ ในสถานะนี้ ด้วยสิทธิ์ที่มี */
export function availableActions({ status, role, isOwner, can }) {
  return Object.entries(ADVANCE_ACTIONS)
    .filter(([, def]) => def.from.includes(status))
    .filter(([, def]) => (def.byOwner && isOwner) || can(role, def.permission))
    .map(([key, def]) => ({ key, ...def }));
}

/**
 * ส่วนต่างและความหมายของมัน — หัวใจของขั้นกระทบยอด
 *
 * เป็นบวก  พนักงานใช้ไม่หมด ต้องโอนคืนบริษัท
 * เป็นลบ   พนักงานออกเงินเกิน บริษัทต้องจ่ายชดเชย
 * เป็นศูนย์ ปิดรายการได้เลย ไม่ต้องโอนอะไรกัน
 *
 * เทียบกันที่ระดับสตางค์ — ผลรวมทศนิยมจากหลายบิลอาจคลาดกันเศษหนึ่งสตางค์
 * ซึ่งไม่ควรทำให้ต้องเปิดขั้นตอนโอนเงินเพิ่ม
 */
export function reconcile({ requestedAmount, spentAmount }) {
  const requested = round2(Number(requestedAmount ?? 0));
  const spent = round2(Number(spentAmount ?? 0));
  const difference = round2(requested - spent);

  if (Math.abs(difference) < 0.01) {
    return {
      difference: 0,
      kind: 'match',
      label: 'ยอดตรงพอดี',
      detail: 'ไม่ต้องโอนเงินเพิ่ม ปิดรายการได้เลย',
      settlementBy: null,
    };
  }
  if (difference > 0) {
    return {
      difference,
      kind: 'refund',
      label: 'พนักงานต้องคืนบริษัท',
      detail: `ใช้ไม่หมด ${formatAmount(difference)} บาท — โอนคืนบริษัทแล้วแนบสลิป`,
      settlementBy: 'employee',
    };
  }
  return {
    difference,
    kind: 'reimburse',
    label: 'บริษัทต้องจ่ายชดเชย',
    detail: `ออกเงินเกินไป ${formatAmount(Math.abs(difference))} บาท — การเงินโอนคืนแล้วแนบสลิป`,
    settlementBy: 'company',
  };
}

/**
 * สถานะปลายทางของ approveClearing ขึ้นกับส่วนต่าง
 *
 *   ยอดตรง      ปิดรายการได้เลย
 *   ใช้ไม่หมด   รอพนักงานโอนคืนบริษัท (pending_reconcile)
 *   ใช้เกิน     รอการเงินโอนคืนพนักงาน (pending_reimbursement)
 */
export function resolveClearingTarget(summary) {
  if (summary.kind === 'match') return 'completed';
  return summary.kind === 'reimburse' ? 'pending_reimbursement' : 'pending_reconcile';
}

/**
 * สถานะปลายทางของ submitClearing
 *
 * ใบที่ใช้เกินวงเงินเข้าคิวแยก เพราะเป็นเรื่องที่ต้องตัดสินใจเพิ่ม (จะจ่ายคืนเท่าไร
 * ยอมรับเหตุผลที่เกินไหม) ไม่ใช่แค่ตรวจว่าบิลครบ
 */
export function resolveSubmitTarget(summary) {
  return summary.kind === 'reimburse' ? 'pending_excess_approval' : 'pending_clearing_approval';
}

/** ใช้เกินวงเงินไหม — ตัวเดียวกันทั้งฝั่งหน้าจอและฝั่ง API */
export function isOverspent(advance) {
  return reconcile(advance).kind === 'reimburse';
}

/** ตรวจเหตุผลที่ใช้เกินวงเงิน คืนข้อความผิดพลาด หรือ null เมื่อผ่าน */
export function validateOverspendReason(value) {
  const text = String(value ?? '').trim();
  if (text.length < 10) {
    return 'กรุณาอธิบายเหตุผลที่ใช้เกินวงเงินอย่างน้อย 10 ตัวอักษร — ผู้อนุมัติใช้ข้อความนี้ตัดสินใจจ่ายคืน';
  }
  return null;
}

/** ตรวจคำขอเบิกก่อนบันทึก คืนข้อความผิดพลาดข้อแรก หรือ null ถ้าผ่าน */
export function validateRequest(input) {
  if (!input?.purpose?.trim()) return 'กรุณาระบุวัตถุประสงค์การใช้เงิน';
  if (input.purpose.trim().length < 10) {
    return 'กรุณาอธิบายวัตถุประสงค์อย่างน้อย 10 ตัวอักษร — ผู้อนุมัติใช้ข้อความนี้ตัดสินใจ';
  }

  const amount = Number(input.requestedAmount);
  if (!Number.isFinite(amount) || amount <= 0) return 'กรุณากรอกจำนวนเงินที่ขอเบิกให้ถูกต้อง';
  if (amount > 5_000_000) return 'จำนวนเงินสูงผิดปกติ กรุณาตรวจสอบอีกครั้ง';

  if (!input.expectedUseDate) return 'กรุณาระบุวันที่คาดว่าจะใช้เงิน';
  const date = new Date(`${input.expectedUseDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return 'วันที่ไม่ถูกต้อง';

  return null;
}


/** ตรวจบิลหนึ่งใบก่อนบันทึก */
export function validateItem(input) {
  if (!input?.title?.trim()) return 'กรุณากรอกรายการของบิลนี้';
  if (!EXPENSE_CATEGORY[input.category]) return 'กรุณาเลือกหมวดค่าใช้จ่าย';

  /**
   * ตรวจรายการย่อยก่อนตรวจยอดเงิน — ยอดของหลักฐานชนิดนี้คิดจากผลรวมรายการ
   * ยังไม่ลงรายการยอดย่อมเป็น 0 การทักเรื่องยอดเงินจึงชี้ไปผิดช่อง
   */
  if (EVIDENCE_TYPES[input.evidenceType]?.requiresItems) {
    const bad = validateCashItems(input.cashItems);
    if (bad) return bad;
  }

  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) return 'กรุณากรอกยอดเงินในบิลให้ถูกต้อง';

  if (!input.spentDate) return 'กรุณาระบุวันที่ในบิล';
  const date = new Date(`${input.spentDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return 'วันที่ในบิลไม่ถูกต้อง';
  if (date > new Date(Date.now() + 86_400_000)) return 'วันที่ในบิลเป็นวันในอนาคตไม่ได้';

  const evidence = EVIDENCE_TYPES[input.evidenceType ?? 'cash_receipt'];
  if (!evidence) return 'กรุณาเลือกประเภทหลักฐานการจ่ายเงิน';

  if (evidence.requiresFile && !input.receiptKey) return `กรุณา${evidence.fileLabel}`;
  if (evidence.requiresNote && !input.note?.trim()) {
    return 'รายการที่ไม่มีบิลต้องอธิบายรายละเอียด — ซื้อจากใคร ที่ไหน ทำไมไม่มีบิล';
  }

  // ---- จ่ายบุคคลธรรมดา ----
  if (input.payeeIsIndividual) {
    if (!isCitizenId(input.payeeCitizenId)) {
      return 'กรุณากรอกเลขประจำตัวประชาชน 13 หลักของผู้รับเงินให้ถูกต้อง — บัญชีใช้ทำ ภ.ง.ด.';
    }
  }

  // ---- หัก ณ ที่จ่าย ----
  const rate = Number(input.whtRate);
  if (input.whtRate != null && input.whtRate !== '' && (!Number.isFinite(rate) || rate < 0 || rate > 100)) {
    return 'อัตราภาษีหัก ณ ที่จ่ายต้องอยู่ระหว่าง 0–100%';
  }
  const split = splitWithholding(input);
  if (split.wht > split.gross) return 'ยอดหัก ณ ที่จ่ายมากกว่ายอดค่าใช้จ่าย';

  return null;
}

/**
 * ผลการตรวจบิลรายใบ
 *
 * แยกจากสถานะของคำขอทั้งก้อน — คำขอหนึ่งมีบิลหลายสิบใบ การตีกลับทั้งก้อนเพราะ
 * บิลใบเดียวไม่ผ่านทำให้ผู้เบิกต้องไล่หาเองว่าใบไหนมีปัญหา และบิลที่ตรวจผ่านแล้ว
 * ก็ถูกตรวจซ้ำทุกรอบ
 */
export const REVIEW_STATUS = {
  pending: { label: 'ยังไม่ตรวจ', short: 'รอตรวจ', tone: 'badge-neutral' },
  approved: { label: 'ตรวจผ่าน', short: 'ผ่าน', tone: 'badge-ok' },
  rejected: { label: 'ไม่ผ่าน — ต้องแก้ไข', short: 'ไม่ผ่าน', tone: 'badge-danger' },
};

/** ตรวจข้อมูลก่อนบันทึกผลตรวจ คืนข้อความผิดพลาด หรือ null เมื่อผ่าน */
export function validateReview({ decision, note }) {
  if (!REVIEW_STATUS[decision] || decision === 'pending') {
    return 'กรุณาเลือกผลการตรวจ (ผ่าน หรือ ไม่ผ่าน)';
  }
  if (decision === 'rejected' && String(note ?? '').trim().length < 5) {
    return 'กรุณาระบุเหตุผลที่ไม่ผ่านอย่างน้อย 5 ตัวอักษร — ผู้เบิกต้องรู้ว่าต้องแก้อะไร';
  }
  return null;
}

/** สรุปผลตรวจของทั้งคำขอ — ใช้บอกว่าเหลือบิลต้องแก้กี่ใบ */
export function summariseReviews(items = []) {
  const out = { pending: 0, approved: 0, rejected: 0 };
  for (const i of items) out[i.reviewStatus ?? 'pending'] += 1;
  return { ...out, total: items.length, hasRejected: out.rejected > 0 };
}

/** กำหนดเคลียร์บิล = วันที่โอน + จำนวนวันที่บริษัทตั้งไว้ */
export function clearingDueDate(paidAt, clearingDays = 7) {
  const due = new Date(paidAt);
  due.setDate(due.getDate() + Number(clearingDays || 7));
  due.setHours(23, 59, 59, 999);
  return due;
}

/**
 * สถานะการเลยกำหนดเคลียร์
 * @returns {{overdue:boolean, days:number, label:string}|null}
 */
export function clearingStatus(advance, now = new Date()) {
  if (advance.status !== 'advance_paid' || !advance.clearingDueAt) return null;

  const due = new Date(advance.clearingDueAt);
  const days = Math.ceil((due - now) / 86_400_000);

  if (days < 0) return { overdue: true, days: Math.abs(days), label: `เลยกำหนด ${Math.abs(days)} วัน` };
  if (days === 0) return { overdue: false, days: 0, label: 'ครบกำหนดวันนี้' };
  return { overdue: false, days, label: `เหลืออีก ${days} วัน` };
}

/**
 * เลขที่รายการถัดไป CA-2569-0001
 * ต้องเรียกในทรานแซกชันเดียวกับที่สร้างรายการ ไม่งั้นสองคนกดพร้อมกันได้เลขซ้ำ
 */
export async function nextRequestNo(tx, { companyId, year, useBuddhistYear = true }) {
  const displayYear = useBuddhistYear ? year + 543 : year;
  const prefix = `CA-${displayYear}-`;

  const last = await tx.cashAdvance.findFirst({
    where: { companyId, requestNo: { startsWith: prefix }, ...INCLUDING_DELETED },
    orderBy: { requestNo: 'desc' },
    select: { requestNo: true },
  });

  const lastSeq = last ? Number(last.requestNo.slice(prefix.length)) : 0;
  return `${prefix}${String(lastSeq + 1).padStart(4, '0')}`;
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function formatAmount(n) {
  return Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
