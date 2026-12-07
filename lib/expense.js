/**
 * ใบเบิกจ่าย (Expense Claim) — สถานะ การเปลี่ยนสถานะ และเลขที่เอกสาร
 *
 * โครงเดียวกับใบขอซื้อใน lib/purchase.js โดยตั้งใจ: ตารางการเปลี่ยนสถานะอยู่ที่นี่
 * ที่เดียว ทั้ง UI (ปุ่มไหนโผล่) และ API (อนุญาตหรือไม่) อ่านจากตารางเดียวกัน
 * ปุ่มที่ผู้ใช้กดได้จึงไม่มีทางถูก API ปฏิเสธ
 *
 * ต่างจากใบขอซื้อสองเรื่อง:
 *   1. มี "จ่ายเงินแล้ว" เป็นสถานะปลายทาง — เงินออกจากบริษัทจริงตรงจุดนี้
 *      จึงต้องบันทึกวิธีจ่ายและเลขอ้างอิงไว้กระทบยอดกับบัญชี
 *   2. ต้องแนบใบเสร็จก่อนส่งขออนุมัติ ผู้อนุมัติจะได้ไม่ต้องเดินไปถามหาเอกสาร
 */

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

export const EXPENSE_STATUS_LABEL = {
  draft: 'ร่าง',
  pending: 'รออนุมัติ',
  approved: 'อนุมัติแล้ว',
  rejected: 'ไม่อนุมัติ',
  paid: 'จ่ายแล้ว',
  cancelled: 'ยกเลิก',
};

/** หมวดค่าใช้จ่าย — ตรงกับคอลัมน์ category ของ expense_claims */
export const EXPENSE_CATEGORY = {
  travel: { label: 'เดินทาง', icon: 'Car', hint: 'ค่าแท็กซี่ ค่ารถ ค่าเครื่องบิน ที่พัก' },
  fuel: { label: 'ค่าน้ำมัน', icon: 'Fuel', hint: 'เติมน้ำมันรถบริษัทหรือรถตัวเองที่ใช้ทำงาน' },
  maintenance: {
    label: 'ซ่อมบำรุง',
    icon: 'Wrench',
    hint: 'ค่าซ่อม เปลี่ยนอะไหล่ เช็คระยะ ยาง แบตเตอรี่ — ระบุทะเบียนรถและเลขไมล์ในคำอธิบาย',
  },
  meal: { label: 'ค่าอาหาร', icon: 'UtensilsCrossed', hint: 'เลี้ยงรับรองลูกค้า อาหารทีมตอนทำ OT' },
  equipment: { label: 'อุปกรณ์', icon: 'Package', hint: 'ของที่ซื้อเองไปก่อนแล้วมาเบิกคืน' },
  supplies: { label: 'วัสดุสิ้นเปลือง', icon: 'Boxes', hint: 'เครื่องเขียน ของใช้สำนักงาน' },
  /**
   * ค่าจ้าง/พาร์ทไทม์ — จ่ายให้บุคคลธรรมดา ไม่ใช่ร้านค้า
   *
   * แยกหมวดเพราะบัญชีต้องใช้เลขบัตรประชาชนทำ ภ.ง.ด. และมักมีหักภาษี ณ ที่จ่าย
   * เลือกหมวดนี้แล้วระบบเปิดชุดข้อมูลบุคคลธรรมดาให้เอง (ดู INDIVIDUAL_PAY_CATEGORIES)
   */
  wage: {
    label: 'ค่าจ้าง / พาร์ทไทม์',
    icon: 'HandCoins',
    hint: 'จ่ายให้บุคคลธรรมดา — ต้องมีเลขบัตรประชาชนสำหรับทำ ภ.ง.ด.',
  },
  // ---- หัวข้อรายจ่ายประจำของร้าน (เพิ่ม ธ.ค. 2569) ----
  utilities: { label: 'ค่าน้ำ - ค่าไฟ', icon: 'Zap', hint: 'ค่าน้ำประปา ค่าไฟฟ้า — ระบุเดือนของบิลในคำอธิบาย' },
  staff_insurance: {
    label: 'ค่าประกันอุบัติเหตุพนักงาน',
    icon: 'ShieldPlus',
    hint: 'เบี้ยประกันอุบัติเหตุกลุ่มของพนักงาน — ระบุบริษัทประกันและงวดในคำอธิบาย',
  },
  social_security: {
    label: 'ประกันสังคม เบี้ยสมทบ',
    icon: 'Landmark',
    hint: 'เงินสมทบประกันสังคมที่นำส่งประจำเดือน (ส่วนของบริษัท + ที่หักจากพนักงาน)',
  },
  /**
   * ค่าจ้างฟรีแลนซ์ — จ่ายบุคคลธรรมดาเหมือนหมวด wage จึงเปิดชุดข้อมูล ภ.ง.ด. ให้ด้วย
   * (แยกจาก wage เพื่อสรุปยอดงานจ้างภายนอกได้ต่างหาก)
   */
  freelance: {
    label: 'ค่าจ้างฟรีแลนซ์',
    icon: 'BriefcaseBusiness',
    hint: 'จ้างงานรายชิ้นจากบุคคลภายนอก — ต้องมีเลขบัตรประชาชน มักหัก ณ ที่จ่าย 3%',
  },
  shipping: { label: 'ค่าขนส่ง', icon: 'Truck', hint: 'ค่าส่งของ ค่าขนส่งสินค้า ค่าไปรษณีย์ — ระบุเลขพัสดุถ้ามี' },
  other: { label: 'อื่นๆ', icon: 'Receipt', hint: 'ระบุรายละเอียดให้ชัดในช่องคำอธิบาย' },
};

export const PAY_METHOD_LABEL = {
  transfer: 'โอนเข้าบัญชี',
  // โอนผ่านแอปธนาคารแล้ว ไม่ได้เก็บสลิป — ใช้กับการจ่ายเงินเดือนที่ไม่ต้องแนบหลักฐาน
  bank_app: 'โอนผ่านแอปธนาคาร (ไม่แนบสลิป)',
  cash: 'เงินสด',
  payroll: 'จ่ายพร้อมเงินเดือน',
};

/**
 * การกระทำที่ทำได้จากแต่ละสถานะ
 *   permission     — สิทธิ์ที่ต้องมี
 *   requiresReason — บังคับกรอกเหตุผล
 *   byOwner        — เจ้าของใบทำเองได้ (ไม่ต้องมีสิทธิ์อนุมัติ)
 */
export const EXPENSE_ACTIONS = {
  submit: {
    label: 'ส่งขออนุมัติ',
    from: ['draft'],
    to: 'pending',
    permission: 'expense.create',
    byOwner: true,
    requiresReason: false,
  },
  approve: {
    label: 'อนุมัติ',
    from: ['pending'],
    to: 'approved',
    permission: 'expense.approve',
    requiresReason: false,
  },
  reject: {
    label: 'ไม่อนุมัติ',
    from: ['pending'],
    to: 'rejected',
    permission: 'expense.approve',
    requiresReason: true,
  },
  /// ถอนอนุมัติกลับเป็นรออนุมัติ — เหมือนใบขอซื้อ ต้องมีเหตุผลเสมอ
  /// ทำได้เฉพาะก่อนจ่ายเงิน เพราะหลังจ่ายแล้วต้องตั้งเรื่องคืนเงินแทน
  revert: {
    label: 'ยกเลิกการอนุมัติ',
    from: ['approved', 'rejected'],
    to: 'pending',
    permission: 'expense.approve',
    requiresReason: true,
  },
  pay: {
    label: 'บันทึกการจ่ายเงิน',
    from: ['approved'],
    to: 'paid',
    permission: 'expense.approve',
    requiresReason: false,
  },
  cancel: {
    label: 'ยกเลิกใบ',
    from: ['draft', 'pending'],
    to: 'cancelled',
    permission: 'expense.approve',
    byOwner: true,
    requiresReason: true,
  },
};

/**
 * สถานะที่ยัง "แก้ไขได้"
 *
 * เจ้าของใบแก้ได้จนกว่าจะถูกอนุมัติ — ยื่นไปแล้วแต่ยังไม่มีใครอนุมัติ ยังเป็นแค่
 * คำขอที่รอคิวอยู่ การบังคับให้ยกเลิกแล้วทำใบใหม่เพียงเพราะพิมพ์ยอดผิดหนึ่งหลัก
 * ทำให้เลขที่ใบเดินโดยเปล่าประโยชน์และประวัติอ่านยาก
 *
 * หลังอนุมัติแล้วแก้ไม่ได้ — ตัวเลขนั้นถูกใช้ตัดสินใจไปแล้ว ต้องถอนอนุมัติก่อน
 * (ปุ่ม "ยกเลิกการอนุมัติ") ซึ่งบังคับให้ระบุเหตุผลและทิ้งร่องรอยไว้
 */
export const EDITABLE_STATUSES = ['draft', 'pending', 'rejected'];

/**
 * ใบนี้แก้ไขได้ไหม — คืน { ok } หรือ { ok: false, reason }
 *
 * ใช้ทั้งฝั่งหน้าจอ (ปุ่มแก้ไขโผล่ไหม) และฝั่ง API (ยอมรับไหม) จากที่เดียวกัน
 * ปุ่มที่กดได้จึงไม่มีทางโดนปฏิเสธ
 */
export function editability(claim, { isOwner, canApprove }) {
  if (!claim) return { ok: false, reason: 'ไม่พบใบเบิกจ่าย' };
  if (!EDITABLE_STATUSES.includes(claim.status)) {
    return {
      ok: false,
      reason:
        claim.status === 'paid'
          ? 'ใบที่จ่ายเงินไปแล้วแก้ไม่ได้'
          : 'ใบที่อนุมัติแล้วแก้ไม่ได้ — กด "ยกเลิกการอนุมัติ" ก่อนถ้าต้องแก้จริง',
    };
  }
  // ผู้อนุมัติแก้ให้ได้ด้วย เพราะบ่อยครั้งคนเบิกกรอกหมวดผิดแล้วฝ่ายบัญชีเห็นก่อน
  if (!isOwner && !canApprove) return { ok: false, reason: 'แก้ได้เฉพาะเจ้าของใบและผู้อนุมัติ' };
  return { ok: true };
}

/** การกระทำที่ทำได้กับใบนี้ ในสถานะนี้ ด้วยสิทธิ์ที่มี */
export function availableActions({ status, role, isOwner, can }) {
  return Object.entries(EXPENSE_ACTIONS)
    .filter(([, def]) => def.from.includes(status))
    .filter(([, def]) => (def.byOwner && isOwner) || can(role, def.permission))
    .map(([key, def]) => ({ key, ...def }));
}

/**
 * เลขที่ใบเบิกถัดไป EX-2569-0001
 *
 * นับจากใบล่าสุดของบริษัทในปีนั้น ต้องเรียกภายในทรานแซกชันเดียวกับที่สร้างใบ
 * ไม่งั้นสองคนกดพร้อมกันจะได้เลขซ้ำแล้วชน unique key
 */
export async function nextClaimNo(tx, { companyId, year, useBuddhistYear = true }) {
  const displayYear = useBuddhistYear ? year + 543 : year;
  const prefix = `EX-${displayYear}-`;

  const last = await tx.expenseClaim.findFirst({
    where: { companyId, claimNo: { startsWith: prefix }, ...INCLUDING_DELETED },
    orderBy: { claimNo: 'desc' },
    select: { claimNo: true },
  });

  const lastSeq = last ? Number(last.claimNo.slice(prefix.length)) : 0;
  return `${prefix}${String(lastSeq + 1).padStart(4, '0')}`;
}

/**
 * ตรวจใบเบิกก่อนบันทึก คืนข้อความผิดพลาดข้อแรกที่เจอ หรือ null ถ้าผ่าน
 *
 * ใช้ทั้งฝั่ง client (กันไม่ให้กดส่งทั้งที่รู้อยู่แล้วว่าไม่ผ่าน) และฝั่ง API
 * (กันคนที่ยิงตรงข้าม UI) — กติกาชุดเดียวกันทั้งสองฝั่ง
 */
export function validateClaim(input, { requireReceipt = true } = {}) {
  if (!input?.title?.trim()) return 'กรุณากรอกรายการที่ขอเบิก';
  if (!EXPENSE_CATEGORY[input.category]) return 'กรุณาเลือกหมวดค่าใช้จ่าย';

  /**
   * ตรวจรายการย่อยก่อนตรวจยอดเงิน
   *
   * ยอดของหลักฐานชนิดนี้คิดจากผลรวมรายการ ไม่ได้พิมพ์เอง — ถ้ายังไม่ได้ลงรายการ
   * ยอดย่อมเป็น 0 การทักว่า "กรอกจำนวนเงินให้ถูกต้อง" จึงชี้ไปผิดช่อง คนกรอกจะไป
   * งมหาช่องที่แก้ไม่ได้อยู่ดี
   */
  if (EVIDENCE_TYPES[input.evidenceType]?.requiresItems) {
    const bad = validateCashItems(input.cashItems);
    if (bad) return bad;
  }

  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) return 'กรุณากรอกจำนวนเงินให้ถูกต้อง';
  if (amount > 10_000_000) return 'จำนวนเงินสูงผิดปกติ กรุณาตรวจสอบอีกครั้ง';

  if (!input.claimDate) return 'กรุณาระบุวันที่เกิดค่าใช้จ่าย';
  const claimDate = new Date(`${input.claimDate}T00:00:00.000Z`);
  if (Number.isNaN(claimDate.getTime())) return 'วันที่ไม่ถูกต้อง';

  // เผื่อความต่างของโซนเวลาไว้หนึ่งวัน เครื่องผู้ใช้อาจนำหน้าเซิร์ฟเวอร์อยู่
  const tomorrow = new Date(Date.now() + 86_400_000);
  if (claimDate > tomorrow) return 'วันที่เกิดค่าใช้จ่ายเป็นวันในอนาคตไม่ได้';

  /**
   * การบังคับแนบมาจากชนิดหลักฐาน ไม่ใช่บังคับทุกใบเหมือนเดิม
   *
   * `requireReceipt` ยังใช้แยกร่างกับใบที่ส่งขออนุมัติ — ร่างยังไม่ต้องครบ
   * แต่ใบที่ส่งจริงต้องผ่านกติกาของชนิดหลักฐานที่เลือก
   */
  const evidence = EVIDENCE_TYPES[input.evidenceType ?? 'cash_receipt'];
  if (!evidence) return 'กรุณาเลือกประเภทหลักฐานการจ่ายเงิน';

  if (requireReceipt) {
    if (evidence.requiresFile && !input.receiptKey) return `กรุณา${evidence.fileLabel}ก่อนส่งขออนุมัติ`;
    if (evidence.requiresNote && !String(input.description ?? input.note ?? '').trim()) {
      return 'รายการที่ไม่มีบิลต้องอธิบายรายละเอียด — ซื้อจากใคร ที่ไหน ทำไมไม่มีบิล';
    }
    if (input.payeeIsIndividual && !isCitizenId(input.payeeCitizenId)) {
      return 'กรุณากรอกเลขประจำตัวประชาชน 13 หลักของผู้รับเงินให้ถูกต้อง — บัญชีใช้ทำ ภ.ง.ด.';
    }
  }

  const rate = Number(input.whtRate);
  if (input.whtRate != null && input.whtRate !== '' && (!Number.isFinite(rate) || rate < 0 || rate > 100)) {
    return 'อัตราภาษีหัก ณ ที่จ่ายต้องอยู่ระหว่าง 0–100%';
  }
  return null;
}

/** สรุปยอดตามสถานะ สำหรับการ์ดสถิติด้านบนหน้าเบิกจ่าย */
export function summariseClaims(groups) {
  const pick = (status) => groups.find((g) => g.status === status);
  const out = {};
  for (const status of Object.keys(EXPENSE_STATUS_LABEL)) {
    const row = pick(status);
    out[status] = {
      count: row?._count?._all ?? 0,
      amount: Number(row?._sum?.amount ?? 0),
    };
  }
  return out;
}

/**
 * ประเภทหลักฐานการจ่ายเงิน
 *
 * ของจริงจ่ายกันหลายแบบและไม่ได้มีบิลทุกครั้ง — ซื้อของสดในตลาด จ่ายค่าแรงพาร์ทไทม์
 * จ่ายค่าบริการรายย่อย บังคับแนบใบเสร็จทุกใบทำให้พนักงานทำรายการจริงไม่ได้ แล้วไป
 * ลงท้ายที่การกรอกมั่วหรือไม่เคลียร์เลย ซึ่งแย่กว่าการยอมรับว่าบางรายการไม่มีบิล
 *
 * `requiresFile`  — บังคับแนบไฟล์ไหม
 * `requiresNote`  — บังคับกรอกคำอธิบายไหม (รายการที่ไม่มีบิลต้องอธิบายเสมอ)
 * `requiresItems` — บังคับลงรายการย่อยไหม (ใช้แทนไฟล์เมื่อไม่มีบิลเลย)
 * `hidesFile`     — ซ่อนช่องแนบไฟล์ไปเลย ไม่ใช่แค่ไม่บังคับ
 * `fileLabel`     — ป้ายช่องแนบไฟล์ เปลี่ยนตามชนิดหลักฐานเพื่อไม่ให้แนบผิดอย่าง
 */
export const EVIDENCE_TYPES = {
  tax_invoice: {
    label: 'ใบกำกับภาษีเต็มรูป',
    fileLabel: 'แนบใบกำกับภาษี',
    hint: 'มีเลขประจำตัวผู้เสียภาษีของผู้ขายและคำว่า "ใบกำกับภาษี" — บัญชีขอคืน VAT ได้',
    requiresFile: true,
    requiresNote: false,
  },
  cash_receipt: {
    label: 'บิลเงินสด / ใบเสร็จรับเงิน',
    fileLabel: 'แนบรูปบิล / ใบเสร็จ',
    hint: 'บิลจากร้านค้าทั่วไปที่ไม่ได้จดทะเบียน VAT',
    requiresFile: true,
    requiresNote: false,
  },
  bank_slip: {
    label: 'สลิปโอนเงินธนาคาร',
    fileLabel: 'แนบสลิปโอนเงิน',
    hint: 'ใช้เมื่อจ่ายด้วยการโอน — สลิปคือหลักฐานว่าเงินออกจริง',
    requiresFile: true,
    requiresNote: false,
  },
  /**
   * จ่ายสดโดยไม่มีบิลเลย — ลงรายการที่ซื้อแทน
   *
   * ซื้อของสดในตลาดคือการจ่ายหลายรายการย่อยในครั้งเดียว (ไข่ 1 แผง 120 · ผัก 80 ·
   * หมู 250) ร้านไม่ออกบิลสักร้าน การให้กรอกเป็นก้อนเดียวว่า "ค่าวัตถุดิบ 450"
   * ทำให้ตรวจย้อนหลังไม่ได้เลยว่าเงินไปไหนบ้าง — รายการย่อยจึงทำหน้าที่แทนบิล
   *
   * ยอดของบิลใบนี้คิดจากผลรวมรายการย่อยเสมอ ไม่ให้พิมพ์เองซ้อนเข้ามา ไม่งั้นยอดรวม
   * กับรายการที่ลงไว้จะไม่ตรงกันโดยไม่มีใครรู้
   */
  cash_itemized: {
    label: 'จ่ายด้วยเงินสด (ไม่มีบิล)',
    fileLabel: null,
    hint: 'ร้านไม่ออกบิล เช่นซื้อของสดในตลาด — ลงรายการที่จ่ายแทนการแนบรูป',
    requiresFile: false,
    requiresNote: false,
    requiresItems: true,
    hidesFile: true,
  },
  certificate: {
    label: 'ใบรับรองแทนใบเสร็จรับเงิน',
    fileLabel: 'แนบรูปถ่ายสินค้า/หน้างาน หรือเอกสารใบรับรอง',
    hint: 'กรณีไม่มีบิลใดๆ เช่น ซื้อของสดในตลาด — ต้องอธิบายรายละเอียดให้ชัดแทน',
    /**
     * ไม่บังคับแนบ — บางกรณีถ่ายรูปไม่ทันหรือไม่มีอะไรให้ถ่าย
     * ตัวที่แทนหลักฐานคือคำอธิบายซึ่งบังคับกรอกแทน
     */
    requiresFile: false,
    requiresNote: true,
  },
};

/**
 * ล้างรายการย่อยให้เหลือเฉพาะแถวที่กรอกจริง
 *
 * ฟอร์มมีแถวว่างค้างไว้ให้พิมพ์ต่อได้เสมอ แถวเปล่าจึงไม่ควรถูกบันทึกหรือถูกนับ
 * เป็นความผิดพลาดตอนตรวจ
 */
export function normaliseCashItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((r) => ({ name: String(r?.name ?? '').trim().slice(0, 200), amount: Number(r?.amount) }))
    .filter((r) => r.name !== '' || (Number.isFinite(r.amount) && r.amount > 0))
    .slice(0, 100);
}

/** ผลรวมของรายการย่อย — ยอดของบิลทั้งใบคิดจากตัวนี้ */
export function sumCashItems(items) {
  const total = normaliseCashItems(items).reduce(
    (sum, r) => sum + (Number.isFinite(r.amount) ? r.amount : 0),
    0
  );
  return Math.round((total + Number.EPSILON) * 100) / 100;
}

/** ตรวจรายการย่อย คืนข้อความผิดพลาดข้อแรก หรือ null เมื่อผ่าน */
export function validateCashItems(items) {
  const rows = normaliseCashItems(items);
  if (rows.length === 0) return 'กรุณาลงรายการที่จ่ายอย่างน้อย 1 รายการ';
  for (const [i, r] of rows.entries()) {
    if (!r.name) return `รายการที่ ${i + 1}: กรุณากรอกชื่อรายการ`;
    if (!Number.isFinite(r.amount) || r.amount <= 0) {
      return `รายการที่ ${i + 1} (${r.name}): กรุณากรอกจำนวนเงินให้ถูกต้อง`;
    }
  }
  return null;
}

/** หมวดค่าใช้จ่ายที่มักจ่ายให้บุคคลธรรมดา — เปิดชุดข้อมูล ภ.ง.ด. ให้อัตโนมัติ */
export const INDIVIDUAL_PAY_CATEGORIES = ['wage', 'freelance'];

/**
 * ยอดค่าใช้จ่าย (gross) กับเงินที่จ่ายออกไปจริง (net) ไม่เท่ากันเมื่อมีหัก ณ ที่จ่าย
 *
 * ยอดหักล้างเงินทดรองต้องใช้ "เงินสดที่ออกจากมือจริง" ไม่ใช่ยอดค่าใช้จ่าย —
 * จ้างงาน 10,000 หัก 3% จ่ายจริง 9,700 เงินทดรองจึงลดไป 9,700 ไม่ใช่ 10,000
 * ส่วนอีก 300 บริษัทเป็นคนนำส่งสรรพากรทีหลัง
 */
export function splitWithholding({ amount, whtRate, whtAmount, whtBorneByCompany = false }) {
  const entered = Number(amount) || 0;
  const explicit = Number(whtAmount);
  const rate = Number(whtRate);
  const hasRate = Number.isFinite(rate) && rate > 0;
  const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

  /**
   * บริษัทออกภาษีให้ (gross-up) — ผู้รับได้เต็มตามที่ตกลง
   *
   * ตกลงจ่ายค่าแรง 1,000 แล้วบริษัทออกภาษีให้ = ผู้รับได้ 1,000 เต็ม ส่วนบริษัท
   * ต้องนำส่งสรรพากรเพิ่ม ยอดที่ลงเป็นค่าใช้จ่ายจึงไม่ใช่ 1,000
   *
   * สูตรคือ gross = net ÷ (1 − อัตรา) ไม่ใช่ net × (1 + อัตรา) — เพราะภาษีคิดจาก
   * "ยอดก่อนหัก" ไม่ใช่จากยอดที่ผู้รับได้ 1,000 ÷ 0.97 = 1,030.93 ซึ่งหัก 3%
   * แล้วเหลือ 1,000 พอดี ส่วน 1,000 × 1.03 = 1,030 หัก 3% แล้วเหลือ 999.10 (ขาดไป)
   * ตัวเลขที่นำส่งสรรพากรต้องตรงกับที่หักจริง จึงใช้สูตรหาร
   */
  if (whtBorneByCompany && hasRate && rate < 100) {
    const gross = round(entered / (1 - rate / 100));
    const wht = round(gross - entered);
    return { gross, wht, netPaid: entered, borneByCompany: true };
  }

  const gross = entered;
  const wht = Number.isFinite(explicit) && explicit > 0
    ? explicit
    : hasRate
      ? round(gross * (rate / 100))
      : 0;

  return {
    gross,
    wht: Math.min(wht, gross),
    netPaid: round(gross - Math.min(wht, gross)),
    borneByCompany: false,
  };
}

/** เลขบัตรประชาชนไทย 13 หลัก — ตรวจหลักตรวจสอบ (checksum) ตัวสุดท้ายด้วย */
export function isCitizenId(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length !== 13) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(digits[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(digits[12]);
}

/**
 * จ่ายบุคคลธรรมดาไหม — ผู้ใช้ติ๊ก/เอาติ๊กออกเองชนะ ถ้ายังไม่ได้แตะ (null) ใช้หมวดตัดสิน
 *
 * เดิมฟอร์มตั้งค่าเริ่มเป็น false ตายตัว เลือกหมวด "ค่าจ้าง/พาร์ทไทม์" แล้วจึงไม่ติ๊กให้
 * และเลขบัตรประชาชนก็ไม่ถูกบังคับทั้งที่เป็นการจ่ายบุคคล
 */
export function resolveIndividual({ payeeIsIndividual, category }) {
  if (payeeIsIndividual === true || payeeIsIndividual === false) return payeeIsIndividual;
  return INDIVIDUAL_PAY_CATEGORIES.includes(category);
}
