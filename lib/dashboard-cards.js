/**
 * นิยามการ์ดสรุปบนหน้าแรก — เลือกตามสิทธิ์ของผู้ใช้
 *
 * หน้าแรกเดิมแสดงการ์ดชุดเดียวกันกับทุกคน ผลคือพนักงานทั่วไปเห็น "เบิกจ่ายรออนุมัติ
 * ทั้งบริษัท" ซึ่งไม่ใช่เรื่องของเขา และเปิดเข้าไปก็เจอ 403 ส่วนฝ่ายบุคคลกลับไม่เห็น
 * ตัวเลขที่ต้องดูทุกเช้าอย่างจำนวนคนที่ยังไม่เช็คอิน
 *
 * ที่นี่จึงประกาศการ์ดเป็นตาราง โดยแต่ละใบบอกว่า
 *   - ต้องมีสิทธิ์อะไรจึงจะเห็น (`permission`)
 *   - ต้องมีขอบเขตกว้างแค่ไหน (`minScope`) เช่น ตัวเลขทั้งบริษัทไม่ควรโผล่ให้คนที่
 *     มีสิทธิ์แค่ระดับ 'self'
 *   - ดึงตัวเลขยังไง (`load`)
 *
 * query จะถูกยิงเฉพาะการ์ดที่ผู้ใช้เห็นเท่านั้น หน้าแรกของพนักงานทั่วไปจึงเบากว่า
 * ของผู้บริหารโดยอัตโนมัติ ไม่ใช่ดึงทุกอย่างมาแล้วค่อยซ่อนตอนแสดงผล
 *
 * ไฟล์นี้ไม่ import prisma เอง แต่รับมาทาง context (`db`) — ทำให้สคริปต์ตรวจสิทธิ์
 * โหลดไฟล์นี้ตรง ๆ ด้วย node ได้โดยไม่ต้องต่อฐานข้อมูล ส่วนการต่อจริงอยู่ใน
 * lib/dashboard.js ซึ่งเป็นตัวเรียกใช้
 */

// เขียนนามสกุล .js ครบ เพื่อให้ node โหลดไฟล์นี้ตรง ๆ ได้ (สคริปต์ตรวจสิทธิ์ใช้อยู่)
// — ตัว bundler ของ Next รับได้ทั้งสองแบบ แต่ node ESM ต้องมีนามสกุลเสมอ
import { can, scopeOf } from './rbac.js';
import { workDateOf } from './attendance.js';
import { formatBaht, formatCompact } from './thai.js';

const SCOPE_RANK = { self: 1, own: 2, all: 3 };

/** uuid ที่ไม่มีวันตรงกับแถวไหน — ใช้แทน "ไม่ให้เห็นอะไรเลย" */
const NO_SUCH_ID = '00000000-0000-0000-0000-000000000000';

/**
 * นิยามการ์ดทั้งหมด เรียงตามลำดับที่อยากให้เห็น
 *
 * การ์ดที่ `load` คืน null จะถูกตัดทิ้ง — ใช้กับกรณีที่มีสิทธิ์แต่ไม่มีข้อมูล เช่น
 * บัญชีที่ยังไม่ได้ผูกกับพนักงานย่อมไม่มีสถานะเช็คอินของตัวเอง
 */
const CARDS = [
  {
    key: 'attendance.self',
    permission: 'attendance.checkIn',
    // การ์ดของตัวเอง — คนที่ดูได้ทั้งบริษัทจะเห็นการ์ดรวม (attendance.team) แทน
    // เทียบจากสิทธิ์ "ดูประวัติ" ไม่ใช่ "ลงเวลา" เพราะทุกตำแหน่งลงเวลาได้แค่ของตัวเอง
    skipIf: ({ session }) => scopeOf(session, 'attendance.view') !== 'self',
    async load({ db, session }) {
      if (!session.employeeId) return null;
      // คนที่ไม่ต้องลงเวลา การ์ด "ยังไม่เช็คอิน" เป็นแค่เสียงรบกวนทุกเช้า
      const me = await db.employee.findUnique({
        where: { id: session.employeeId },
        select: { attendanceExempt: true },
      });
      if (me?.attendanceExempt) return null;
      const row = await db.attendance.findUnique({
        where: {
          employeeId_workDate: {
            employeeId: session.employeeId,
            workDate: new Date(`${workDateOf()}T00:00:00.000Z`),
          },
        },
        select: { checkInAt: true, status: true, lateMinutes: true },
      });

      return {
        label: 'ลงเวลาวันนี้',
        value: row ? timeText(row.checkInAt) : 'ยังไม่เช็คอิน',
        sub: row
          ? row.status === 'late'
            ? `สาย ${row.lateMinutes} นาที`
            : 'ตรงเวลา'
          : 'กดเพื่อเช็คอินเข้างาน',
        icon: 'Fingerprint',
        tone: row ? (row.status === 'late' ? 'warn' : 'ok') : 'warn',
        href: '/attendance',
      };
    },
  },
  {
    key: 'attendance.team',
    permission: 'attendance.view',
    minScope: 'own',
    async load({ db, companyWhere }) {
      const workDate = new Date(`${workDateOf()}T00:00:00.000Z`);
      const [checkedIn, late, headcount] = await Promise.all([
        // นับเฉพาะคนที่ต้องลงเวลา — ไม่งั้นคนที่ยกเว้นทำให้ดูเหมือนมีคนขาดทุกวัน
        db.attendance.count({ where: { ...companyWhere, workDate, employee: { attendanceExempt: false } } }),
        db.attendance.count({ where: { ...companyWhere, workDate, status: 'late', employee: { attendanceExempt: false } } }),
        db.employee.count({ where: { ...companyWhere, isActive: true, attendanceExempt: false } }),
      ]);

      return {
        label: 'เช็คอินแล้ววันนี้',
        value: `${checkedIn}/${headcount}`,
        sub: late > 0 ? `สาย ${late} คน` : 'ยังไม่มีคนมาสาย',
        icon: 'Fingerprint',
        tone: late > 0 ? 'warn' : 'ok',
        href: '/attendance',
      };
    },
  },
  {
    key: 'leave.pending',
    permission: 'leave.view',
    async load({ db, session, companyWhere, isApprover }) {
      const count = await db.leaveRequest.count({
        where: {
          status: 'pending',
          ...(isApprover ? companyWhere : { employeeId: session.employeeId ?? NO_SUCH_ID }),
        },
      });

      return {
        label: isApprover ? 'ใบลารออนุมัติ' : 'ใบลาของฉันที่รออนุมัติ',
        value: count,
        sub: isApprover ? 'กดเพื่อเปิดคิวอนุมัติ' : 'ติดตามสถานะได้ที่หน้าวันลา',
        icon: 'ClipboardCheck',
        tone: count > 0 ? 'warn' : 'ok',
        href: '/leave?status=pending',
      };
    },
  },
  {
    key: 'leave.today',
    permission: 'leave.view',
    minScope: 'own',
    async load({ db, companyWhere, todayIso }) {
      const count = await db.leaveRequest.count({
        where: {
          ...companyWhere,
          status: 'approved',
          startDate: { lte: new Date(`${todayIso}T23:59:59`) },
          endDate: { gte: new Date(`${todayIso}T00:00:00`) },
        },
      });

      return {
        label: 'พนักงานลาวันนี้',
        value: count,
        sub: 'นับเฉพาะใบลาที่อนุมัติแล้ว',
        icon: 'Palmtree',
        tone: 'info',
        href: '/calendar',
      };
    },
  },
  {
    key: 'expense.approve',
    permission: 'expense.approve',
    async load({ db, companyWhere }) {
      const agg = await db.expenseClaim.aggregate({
        where: { ...companyWhere, status: 'pending' },
        _sum: { amount: true },
        _count: { _all: true },
      });

      return {
        label: 'เบิกจ่ายรออนุมัติ',
        value: formatBaht(agg._sum.amount ?? 0, { decimals: 0 }),
        sub: `${agg._count._all} รายการ`,
        icon: 'Wallet',
        tone: agg._count._all > 0 ? 'warn' : 'ok',
        href: '/finance',
      };
    },
  },
  {
    key: 'expense.self',
    permission: 'expense.create',
    // คนที่อนุมัติได้เห็นการ์ดของทั้งบริษัทข้างบนแทน ไม่ต้องมีสองใบซ้อนกัน
    skipIf: ({ session }) => can(session, 'expense.approve'),
    async load({ db, session }) {
      if (!session.employeeId) return null;
      const agg = await db.expenseClaim.aggregate({
        where: { employeeId: session.employeeId, status: 'pending' },
        _sum: { amount: true },
        _count: { _all: true },
      });

      return {
        label: 'ใบเบิกของฉันที่รออนุมัติ',
        value: formatBaht(agg._sum.amount ?? 0, { decimals: 0 }),
        sub: `${agg._count._all} รายการ`,
        icon: 'Wallet',
        tone: agg._count._all > 0 ? 'info' : 'ok',
        href: '/finance',
      };
    },
  },
  {
    key: 'advance.clearing',
    permission: 'advance.view',
    minScope: 'own',
    async load({ db, companyWhere }) {
      const agg = await db.cashAdvance.aggregate({
        // ค่าใน enum CashAdvanceStatus เป็นตัวพิมพ์เล็กมีขีดล่าง ไม่ใช่ชื่อสถานะตามเอกสาร
        where: { ...companyWhere, status: { in: ['advance_paid', 'pending_clearing_approval'] } },
        _sum: { requestedAmount: true },
        _count: { _all: true },
      });

      return {
        label: 'เงินทดรองที่ยังไม่เคลียร์',
        value: formatBaht(agg._sum.requestedAmount ?? 0, { decimals: 0 }),
        sub: `${agg._count._all} รายการ`,
        icon: 'HandCoins',
        tone: agg._count._all > 0 ? 'warn' : 'ok',
        href: '/cash-advance',
      };
    },
  },
  {
    key: 'purchase.approve',
    permission: 'purchase.approve',
    async load({ db, companyWhere }) {
      const count = await db.purchaseRequest.count({
        where: { ...companyWhere, status: 'pending' },
      });

      return {
        label: 'ใบขอซื้อรออนุมัติ',
        value: count,
        sub: 'กดเพื่อเปิดคิวอนุมัติ',
        icon: 'ShoppingCart',
        tone: count > 0 ? 'warn' : 'ok',
        href: '/purchase',
      };
    },
  },
  {
    key: 'sales.quotation',
    permission: 'sales.view',
    async load({ db, companyWhere }) {
      const agg = await db.salesDocument.aggregate({
        where: { ...companyWhere, docType: 'quotation', status: 'sent', deletedAt: null },
        _sum: { grandTotal: true },
        _count: { _all: true },
      });

      return {
        label: 'ใบเสนอราคารอลูกค้าตอบ',
        value: formatBaht(agg._sum.grandTotal ?? 0, { decimals: 0 }),
        sub: `${agg._count._all} ใบ`,
        icon: 'FileText',
        tone: 'brand',
        href: '/sales/quotations?status=sent',
      };
    },
  },
  {
    key: 'video.performance',
    permission: 'video.view',
    async load({ db, session, companyWhere, monthStart }) {
      // พนักงานฝ่ายตัดต่อเห็นผลงานของตัวเอง หัวหน้าเห็นของทั้งบริษัท
      const own = scopeOf(session, 'video.view') === 'self';
      const agg = await db.videoPerformance.aggregate({
        where: {
          video: {
            // คอลัมน์ผู้ตัดต่อชื่อ editorId ไม่ใช่ employeeId — คลิปหนึ่งมีเจ้าของคือคนตัด
            ...(own ? { editorId: session.employeeId ?? NO_SUCH_ID } : companyWhere),
            deletedAt: null,
          },
          postedAt: { gte: monthStart },
        },
        _sum: { views: true },
        _count: { _all: true },
        _avg: { score: true },
      });

      if (own && agg._count._all === 0) return null;

      return {
        label: own ? 'ผลงานวิดีโอของฉันเดือนนี้' : 'ผลงานวิดีโอเดือนนี้',
        value: formatCompact(Number(agg._sum.views ?? 0)),
        sub: `${agg._count._all} โพสต์ · คะแนนเฉลี่ย ${
          agg._avg.score ? Number(agg._avg.score).toFixed(1) : '-'
        }`,
        icon: 'Clapperboard',
        tone: 'violet',
        href: '/videos',
      };
    },
  },
  {
    key: 'inventory.low',
    permission: 'inventory.view',
    async load({ db, companyWhere }) {
      // Prisma เทียบคอลัมน์กับคอลัมน์ใน where ไม่ได้ จึงกรองในโค้ด
      // จำนวนรายการอยู่ระดับหลักร้อย ไม่คุ้มที่จะเขียน raw query เพื่อประหยัดตรงนี้
      const items = await db.inventoryItem.findMany({
        where: { ...companyWhere, isActive: true },
        select: { quantity: true, reorderPoint: true },
      });
      const low = items.filter((i) => Number(i.quantity) <= Number(i.reorderPoint)).length;
      if (items.length === 0) return null;

      return {
        label: 'ของใกล้หมดในคลัง',
        value: low,
        sub: `จากทั้งหมด ${items.length} รายการ`,
        icon: 'Package',
        tone: low > 0 ? 'danger' : 'ok',
        href: '/inventory?filter=low',
      };
    },
  },
];

/**
 * การ์ดที่ผู้ใช้คนนี้ควรเห็น พร้อมตัวเลขที่ดึงมาแล้ว
 *
 * การ์ดที่ดึงข้อมูลพังจะถูกตัดทิ้งเงียบ ๆ — หน้าแรกต้องขึ้นเสมอ ต่อให้โมดูลใด
 * โมดูลหนึ่งมีปัญหา คนก็ยังต้องเข้าไปทำงานส่วนอื่นได้
 *
 * @param {object} db ตัวเชื่อมฐานข้อมูล (Prisma client) — ส่งเข้ามาแทนที่จะ import
 */
/**
 * @param {object} db prisma
 * @param {object} session
 * @param {{limit?:number, companyWhere?:object}} opts
 *   companyWhere — ขอบเขตบริษัทที่หน้าเรียกคิดมาแล้ว (รวมบริษัทที่เลือกบนแถบบนสุด)
 *   ไม่ส่งมาก็คิดจาก scope เหมือนเดิม — ไฟล์นี้อ่านคุกกี้เองไม่ได้เพราะตั้งใจไม่ให้
 *   พึ่ง next/headers หรือ prisma สคริปต์ตรวจสิทธิ์จึงรันได้โดยไม่ต้องต่อฐานข้อมูล
 */
export async function loadCards(db, session, { limit = 4, companyWhere } = {}) {
  const now = new Date();
  const context = {
    db,
    session,
    isApprover: can(session, 'leave.approve'),
    companyWhere:
      companyWhere ??
      (scopeOf(session, 'dashboard.view') === 'all' ? {} : { companyId: session.companyId }),
    todayIso: workDateOf(now),
    monthStart: new Date(now.getFullYear(), now.getMonth(), 1),
  };

  const visible = CARDS.filter((card) => isVisible(card, session, context));

  const one = async (card) => {
    try {
      const data = await card.load(context);
      return data ? { key: card.key, ...data } : null;
    } catch (err) {
      console.error(`[dashboard] การ์ด ${card.key} โหลดไม่สำเร็จ`, err?.message);
      return null;
    }
  };

  /**
   * ดึงทีละชุดเท่าจำนวนที่จะแสดง แทนที่จะดึงทุกใบแล้วค่อยตัด
   *
   * เจ้าของระบบมีสิทธิ์เห็นการ์ด 9 ใบ แต่หน้าแรกแสดงแค่ 4 — โค้ดเดิมยิง query
   * ครบทั้ง 9 ใบแล้วทิ้งผลของ 5 ใบหลังไปเฉย ๆ ทุกครั้งที่เปิดหน้าแรก
   *
   * ยังคงกติกาเดิมไว้ว่าการ์ดที่ไม่มีข้อมูล (คืน null) ไม่กินที่ — จึงต้องดึงเป็นชุด
   * แล้วเติมชุดถัดไปต่อเมื่อยังไม่ครบ ไม่ใช่ตัดรายชื่อทิ้งตั้งแต่ต้น กรณีที่การ์ด
   * ต้น ๆ ไม่มีข้อมูลจะกลายเป็นสองรอบ ซึ่งยังดึงน้อยกว่าหรือเท่ากับของเดิมเสมอ
   */
  const picked = [];
  for (let i = 0; i < visible.length && picked.length < limit; i += limit) {
    const batch = await Promise.all(visible.slice(i, i + limit).map(one));
    picked.push(...batch.filter(Boolean));
  }

  return picked.slice(0, limit);
}

/** การ์ดใบนี้ตรงกับสิทธิ์ของผู้ใช้ไหม — แยกออกมาเพื่อทดสอบได้โดยไม่แตะฐานข้อมูล */
export function isVisible(card, session, context = {}) {
  if (!can(session, card.permission)) return false;
  if (card.skipIf?.({ session, ...context })) return false;

  const scope = scopeOf(session, card.permission);
  if (card.minScope && SCOPE_RANK[scope] < SCOPE_RANK[card.minScope]) return false;
  if (card.maxScope && SCOPE_RANK[scope] > SCOPE_RANK[card.maxScope]) return false;
  return true;
}

/** รายชื่อการ์ดที่ผู้ใช้คนนี้จะเห็น (ไม่ดึงข้อมูลจริง) — ใช้ทดสอบและตรวจสิทธิ์ */
export function visibleCardKeys(session) {
  const context = { session, isApprover: can(session, 'leave.approve') };
  return CARDS.filter((card) => isVisible(card, session, context)).map((card) => card.key);
}

function timeText(value) {
  return new Date(value).toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Bangkok',
  });
}
