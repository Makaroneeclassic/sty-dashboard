/**
 * ลบรายการแบบกู้คืนได้ — ทะเบียนกลางของทุกฟีเจอร์
 *
 * เจ้าของระบบต้องลบของที่ผิดพลาดออกได้ทุกที่ แต่ "ลบ" ในระบบบัญชีไม่ควรแปลว่า
 * ข้อมูลหายไปจริง ๆ ด้วยสองเหตุผล:
 *
 *   1. ตัวเลขที่คิดไปแล้วอ้างถึงมันอยู่ — ลบออเดอร์ทิ้งแล้วต้นทุนวัตถุดิบที่ตัดจาก
 *      คลังไปแล้วจะกลายเป็นของกำพร้า รายงานกำไรย้อนหลังจะเพี้ยนโดยไม่มีใครรู้
 *   2. กดพลาดแล้วต้องเอากลับได้ — ไม่มีใครกู้จากไฟล์สำรองรายวันเพราะลบผิดหนึ่งแถว
 *
 * จึงเป็นการประทับเวลาไว้ที่ deletedAt แล้วให้ทุกหน้ากรองออก ข้อมูลยังอยู่ครบและ
 * กู้คืนได้ด้วยการล้างค่าเดียว
 *
 * ก่อนลบจะนับให้ก่อนว่ามีอะไรอ้างถึงรายการนี้บ้าง แล้วบอกผู้ใช้ตรง ๆ ในกล่องยืนยัน
 * — "ลบทริปนี้ = ประวัติซ่อม 3 รายการจะไม่มีที่อ้างอิง" ดีกว่าให้กดยืนยันแบบไม่รู้
 */

/**
 * ทะเบียนรายการที่ลบได้
 *
 * model      ชื่อ model ใน Prisma
 * label      ชื่อที่คนอ่านเข้าใจ ใช้ในข้อความยืนยันและบันทึกการใช้งาน
 * idType     'int' | 'uuid' — ใช้แปลงค่า id ที่รับมาจาก URL
 * title      ฟังก์ชันสร้างชื่อรายการจากแถว เพื่อให้กล่องยืนยันบอกได้ว่ากำลังลบอะไร
 * blockedIf  เงื่อนไขที่ห้ามลบเด็ดขาด พร้อมเหตุผล (คืนข้อความ = ห้ามลบ)
 * references ตารางที่ชี้มาหารายการนี้ — ใช้นับผลกระทบก่อนลบ
 * permission สิทธิ์ที่ลบชนิดนี้ได้ นอกเหนือจากเจ้าของระบบ (ไม่ใส่ = เจ้าของระบบเท่านั้น)
 */
export const DELETABLE = {
  leave_request: {
    model: 'leaveRequest',
    label: 'ใบลา',
    idType: 'uuid',
    title: (r) => `ใบลา ${r.leaveType?.nameTh ?? ''} ${r.startDate?.toISOString?.().slice(0, 10) ?? ''}`.trim(),
  },
  expense_claim: {
    model: 'expenseClaim',
    label: 'ใบเบิกจ่าย',
    idType: 'uuid',
    title: (r) => `${r.claimNo} · ${r.title}`,
  },
  cash_advance: {
    model: 'cashAdvance',
    label: 'เงินทดรองจ่าย',
    idType: 'uuid',
    title: (r) => `${r.requestNo} · ${r.purpose ?? ''}`.trim(),
    references: [
      { model: 'cashAdvanceItem', field: 'advanceId', label: 'บิลที่เคลียร์' },
      { model: 'cashAdvanceEvent', field: 'advanceId', label: 'ประวัติการอนุมัติ' },
    ],
  },
  overtime_request: {
    model: 'overtimeRequest',
    label: 'ใบเบิก OT',
    idType: 'uuid',
    title: (r) => `OT ${r.workDate?.toISOString?.().slice(0, 10) ?? ''}`,
  },
  sales_document: {
    model: 'salesDocument',
    label: 'เอกสารขาย',
    idType: 'uuid',
    title: (r) => `${r.docNumber} · ${r.customerName}`,
    references: [
      { model: 'salesPayment', field: 'documentId', label: 'การรับชำระ' },
      { model: 'ctrOrder', field: 'salesDocumentId', label: 'ออเดอร์หม้อโปรด' },
      { model: 'venueBooking', field: 'salesDocumentId', label: 'การจองสถานที่' },
      { model: 'marketingProject', field: 'salesDocumentId', label: 'โครงการเอเจนซี่' },
    ],
    // เอกสารที่รับเงินมาแล้วเป็นหลักฐานทางบัญชี ลบทิ้งไม่ได้แม้จะกู้คืนได้ก็ตาม
    blockedIf: (r) =>
      Number(r.paidAmount ?? 0) > 0
        ? 'เอกสารนี้รับเงินมาแล้ว — ยกเลิกเอกสารแทนการลบ เพื่อให้ยอดรับเงินยังตรวจย้อนได้'
        : null,
  },
  venue_booking: {
    model: 'venueBooking',
    label: 'การจองสถานที่',
    idType: 'uuid',
    title: (r) => `${r.customerName} · ${r.startAt?.toISOString?.().slice(0, 10) ?? ''}`,
  },
  marketing_project: {
    model: 'marketingProject',
    label: 'โครงการ',
    idType: 'uuid',
    title: (r) => `${r.code} · ${r.name}`,
  },
  inventory_item: {
    model: 'inventoryItem',
    label: 'รายการในคลัง',
    idType: 'uuid',
    title: (r) => `${r.sku} · ${r.name}`,
    references: [{ model: 'stockMovement', field: 'itemId', label: 'ความเคลื่อนไหวในคลัง' }],
  },
  attendance: {
    model: 'attendance',
    label: 'การลงเวลา',
    idType: 'uuid',
    title: (r) => `ลงเวลา ${r.workDate?.toISOString?.().slice(0, 10) ?? ''}`,
  },
  calendar_event: {
    model: 'calendarEvent',
    label: 'นัดหมายในปฏิทิน',
    idType: 'uuid',
    title: (r) => r.title,
  },
  document: {
    model: 'document',
    label: 'เอกสาร',
    idType: 'uuid',
    title: (r) => r.title ?? r.fileName,
  },
  video: {
    model: 'video',
    label: 'วิดีโอ',
    idType: 'uuid',
    title: (r) => r.title,
    references: [{ model: 'videoPerformance', field: 'videoId', label: 'ผลงานที่บันทึกไว้' }],
  },
  purchase_request: {
    model: 'purchaseRequest',
    label: 'ใบขอซื้อ',
    idType: 'uuid',
    title: (r) => `${r.prNumber} · ${r.title}`,
  },

  // ---- รถตู้ (id เป็นตัวเลข) ----
  van_trip: {
    model: 'vanTrip',
    label: 'ทริปรถ',
    idType: 'int',
    title: (r) => `ทริป #${r.id} · ${r.customerName ?? ''}`.trim(),
    references: [{ model: 'vanBooking', field: 'tripId', label: 'การจองที่ผูกอยู่' }],
  },
  van_booking: {
    model: 'vanBooking',
    label: 'การจองรถ',
    idType: 'int',
    title: (r) => `จอง #${r.id} · ${r.customerName ?? ''}`.trim(),
  },
  van_customer: {
    model: 'vanCustomer',
    label: 'ลูกค้ารถตู้',
    idType: 'int',
    title: (r) => r.fullName ?? r.name,
    references: [{ model: 'vanBooking', field: 'customerId', label: 'การจอง' }],
  },
  van_car: {
    model: 'vanCar',
    label: 'รถในระบบ',
    idType: 'int',
    title: (r) => r.carName,
    references: [
      { model: 'vanTrip', field: 'carId', label: 'ทริป' },
      { model: 'vanMaintenance', field: 'carId', label: 'ประวัติซ่อม' },
    ],
  },
  van_driver: {
    model: 'vanDriver',
    label: 'คนขับ',
    idType: 'int',
    title: (r) => r.fullName,
    references: [{ model: 'vanTrip', field: 'driverId', label: 'ทริป' }],
  },
  van_maintenance: {
    model: 'vanMaintenance',
    label: 'ประวัติซ่อมบำรุง',
    idType: 'int',
    title: (r) => r.description,
  },

  // ---- หม้อโปรด (id เป็นตัวเลข) ----
  ctr_order: {
    model: 'ctrOrder',
    label: 'ออเดอร์หม้อโปรด',
    idType: 'int',
    title: (r) => `${r.orderNumber}`,
    references: [
      { model: 'ctrOrderItem', field: 'orderId', label: 'รายการอาหาร' },
      { model: 'ctrPayment', field: 'orderId', label: 'การรับชำระ' },
      { model: 'ctrOrderMaterialUsage', field: 'orderId', label: 'วัตถุดิบที่เบิกไปแล้ว' },
    ],
    // เบิกวัตถุดิบไปแล้ว = ของออกจากคลังจริง ลบออเดอร์ทิ้งแล้วต้นทุนนั้นจะไม่มีที่ลง
    blockedIf: (r) =>
      Number(r.actualMaterialCost ?? 0) > 0
        ? 'ออเดอร์นี้เบิกวัตถุดิบไปแล้ว — ยกเลิกออเดอร์แทนการลบ เพื่อให้ต้นทุนที่ตัดไปยังตรวจย้อนได้'
        : null,
  },
  ctr_customer: {
    model: 'ctrCustomer',
    label: 'ลูกค้าหม้อโปรด',
    idType: 'int',
    title: (r) => r.displayName ?? r.fullName,
    references: [{ model: 'ctrOrder', field: 'customerId', label: 'ออเดอร์' }],
  },
  ctr_material: {
    model: 'ctrMaterial',
    label: 'วัตถุดิบ',
    idType: 'int',
    title: (r) => `${r.sku} · ${r.name}`,
    references: [{ model: 'ctrInventoryLot', field: 'materialId', label: 'ล็อตในคลัง' }],
    blockedIf: (r) =>
      Number(r.totalStock ?? 0) > 0
        ? 'วัตถุดิบนี้ยังมีของคงเหลือในคลัง — ตัดสต๊อกออกให้หมดก่อน หรือปิดการใช้งานแทน'
        : null,
  },
  ctr_menu: {
    model: 'ctrMenu',
    label: 'เมนู / เซตอาหาร',
    idType: 'int',
    title: (r) => r.name,
  },

  payroll_period: {
    model: 'payrollPeriod',
    label: 'รอบเงินเดือน',
    idType: 'uuid',
    title: (r) => `รอบ ${r.period}`,
    /**
     * ฝ่ายบุคคลที่คุมรอบเงินเดือนลบรอบที่สร้างผิดได้เอง ไม่ต้องรอเจ้าของระบบ —
     * เป็นงานประจำของเขา และเป็นการลบแบบกู้คืนได้ที่บันทึกไว้อยู่แล้ว
     */
    permission: 'payroll.run',
    references: [{ model: 'payslip', field: 'periodId', label: 'สลิปเงินเดือน' }],
    /**
     * รอบที่จ่ายเงินไปแล้วห้ามลบ — ตัวเลขถูกส่งให้บัญชีและประกันสังคมไปแล้ว
     * ถ้าออกรอบผิดจริงให้เปิดรอบกลับก่อน ซึ่งเป็นขั้นตอนที่ตรวจย้อนได้
     */
    blockedIf: (r) =>
      r.status === 'paid'
        ? 'รอบนี้จ่ายเงินไปแล้ว ลบไม่ได้ — ตัวเลขถูกส่งให้บัญชีและประกันสังคมไปแล้ว'
        : null,
  },
  employee: {
    model: 'employee',
    label: 'พนักงาน',
    idType: 'uuid',
    title: (r) => `${r.firstName ?? ''} ${r.lastName ?? ''}`.trim() || r.employeeCode,
    references: [
      { model: 'attendance', field: 'employeeId', label: 'การลงเวลา' },
      { model: 'leaveRequest', field: 'employeeId', label: 'ใบลา' },
      { model: 'payslip', field: 'employeeId', label: 'สลิปเงินเดือน' },
    ],
    blockedIf: (r) =>
      r.userId ? 'พนักงานคนนี้มีบัญชีเข้าระบบอยู่ — ระงับบัญชีก่อน แล้วค่อยลบข้อมูลพนักงาน' : null,
  },
};

/** ชนิดรายการทั้งหมดที่ลบได้ */
export const DELETABLE_TYPES = Object.keys(DELETABLE);

/**
 * หน้านี้ควรแสดงปุ่มลบไหม
 *
 * รวมสองเงื่อนไขไว้ที่เดียว — เป็นเจ้าของระบบ และสวิตช์ในหน้าตั้งค่าเปิดอยู่
 * ทุกหน้าเรียกตัวนี้ตัวเดียว จะได้ไม่มีหน้าไหนเช็คไม่ครบแล้วโชว์ปุ่มที่กดไม่ได้
 *
 * เป็นแค่การตัดสินใจว่าจะ "วาดปุ่ม" ไหม — การกันจริงอยู่ที่ /api/records
 */
export async function canDeleteRecords(session) {
  if (session?.role !== 'owner') return false;
  const { recordDeleteEnabled } = await import('./settings.js');
  return recordDeleteEnabled();
}

/** แปลง id จาก URL ให้ตรงชนิดของตาราง — คืน null ถ้ารูปแบบไม่ถูก */
export function parseRecordId(type, raw) {
  const spec = DELETABLE[type];
  if (!spec) return null;
  if (spec.idType === 'int') {
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(raw))
    ? String(raw)
    : null;
}

/**
 * นับว่ามีอะไรอ้างถึงรายการนี้บ้าง
 *
 * ใช้ทั้งตอนถามยืนยัน (บอกผลกระทบล่วงหน้า) และตอนบันทึกลงประวัติการใช้งาน
 * — ถ้าวันหลังต้องกู้คืน จะได้รู้ว่าตอนลบมีอะไรผูกอยู่บ้าง
 */
export async function countReferences(db, type, id) {
  const spec = DELETABLE[type];
  if (!spec?.references?.length) return [];

  const counts = await Promise.all(
    spec.references.map(async (ref) => {
      try {
        const n = await db[ref.model].count({ where: { [ref.field]: id } });
        return n > 0 ? { label: ref.label, count: n } : null;
      } catch {
        // ตารางที่ยังไม่มีในฐานข้อมูลนี้ (ฟีเจอร์ที่ยังไม่ได้เปิดใช้) ไม่ใช่ความผิดพลาด
        return null;
      }
    })
  );
  return counts.filter(Boolean);
}
