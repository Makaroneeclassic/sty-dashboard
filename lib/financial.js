/**
 * ภาพรวมการเงิน — รวมตัวเลขจากทุกโมดูลให้เป็นชุดเดียว
 *
 * ระบบเก็บเงินไว้หลายที่ตามลักษณะงาน (เอกสารขาย · ใบเบิกจ่าย · เงินทดรอง · ใบขอซื้อ ·
 * เงินเดือน · ทริปรถตู้ · การจองสถานที่) ไฟล์นี้เป็นที่เดียวที่รู้ว่าจะรวมยังไง
 * หน้าจอทั้งหน้าแรกและหน้าการเงินอ่านจากผลลัพธ์ชุดเดียวกัน ตัวเลขจึงไม่มีทางขัดกัน
 *
 * สามเรื่องที่ต้องเข้าใจก่อนอ่านตัวเลข:
 *
 *   1. **รายได้นับตามเกณฑ์คงค้าง** — นับในเดือนที่ให้บริการ/ส่งมอบงาน ไม่ใช่เดือนที่ได้เงิน
 *      (ดู lib/revenue.js) มูลค่าก่อน VAT · มัดจำที่รับก่อนวันงานเป็น "เงินรับล่วงหน้า"
 *      (หนี้สิน) ไม่ใช่รายได้ · เงินสดรับจริงรายเดือนยังมีให้ดูแยกที่ trend[].cashIn
 *
 *   2. **ค่าใช้จ่ายนับตอนเงินออก** — ใบเบิกจ่ายนับเมื่อ paid, เงินทดรองนับเมื่อโอน, ใบขอซื้อนับเมื่อสั่งซื้อ/โอนเงิน,
 *      เงินเดือนนับเมื่อปิดรอบ ใบที่รออนุมัติยังไม่ถือเป็นค่าใช้จ่าย
 *
 *   3. **ไม่มีระบบบัญชีคู่** — นี่คือรายงานบริหารจากข้อมูลปฏิบัติการ ไม่ใช่งบการเงิน
 *      ตัวเลขใช้ดูแนวโน้มและตัดสินใจ ไม่ใช่ตัวเลขที่ยื่นสรรพากร
 */

// นามสกุลเต็ม เพื่อให้สคริปต์ตรวจสอบ (node ล้วน ไม่มีตัวแปลง alias ของ Next)
// import ไฟล์นี้มาทดสอบตรรกะการรวมตัวเลขได้โดยไม่ต้องยิงหน้าเว็บ
import { prisma } from './db.js';
import { MONTHS_TH } from './thai.js';
import { EXCLUDE_REIMBURSEMENT } from './advance-reimbursement.js';
import { purchaseSpentWhere, purchaseSpentDate } from './purchase.js';
import { accrualRevenue, bookingsWithSalesDocs, customerDeposits } from './revenue.js';

/** เอกสารที่ถือว่าเป็นการขายจริง — ใบเสนอราคายังไม่ใช่รายได้ */
const REVENUE_DOC_TYPES = ['invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice'];

/**
 * หมวดค่าใช้จ่ายที่แสดงในกราฟวงกลม เรียงตามที่มักใหญ่ที่สุดไปเล็กสุด
 *
 * คีย์ทุกตัวห้ามชนกับชื่อฟิลด์สรุปของแถวรายเดือน (revenue/expense/profit/margin)
 * เพราะแถวถูกประกอบด้วยการ spread หมวดทับลงไป — คีย์ที่ชนกันจะเขียนทับยอดรวมเงียบ ๆ
 * (เคยเกิดจริงตอนตั้งชื่อหมวดใบเบิกพนักงานว่า `expense`)
 */
export const EXPENSE_CATEGORIES = [
  { key: 'payroll', label: 'เงินเดือนและ OT', color: '#1D4ED8' },
  { key: 'purchase', label: 'จัดซื้อ', color: '#0891B2' },
  { key: 'advance', label: 'เงินทดรองจ่าย', color: '#7C3AED' },
  { key: 'staffExpense', label: 'เบิกจ่ายพนักงาน', color: '#EA580C' },
  { key: 'vanCost', label: 'ต้นทุนเดินรถ', color: '#16A34A' },
  { key: 'materials', label: 'วัตถุดิบและคลัง', color: '#DC2626' },
];

/** ช่วงเวลาย้อนหลัง N เดือน พร้อมขอบเขตของแต่ละเดือน */
export function monthRange(months = 12, today = new Date()) {
  const out = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const start = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const end = new Date(today.getFullYear(), today.getMonth() - i + 1, 1);
    out.push({
      key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`,
      label: MONTHS_TH[start.getMonth()].slice(0, 3),
      fullLabel: `${MONTHS_TH[start.getMonth()]} ${start.getFullYear() + 543}`,
      start,
      end,
    });
  }
  return out;
}

/** "YYYY-MM" -> วันที่ 1 ของเดือนนั้น (เวลาท้องถิ่น) · รูปแบบผิดคืน null */
export function monthKeyToDate(key) {
  const m = /^(\d{4})-(\d{2})$/.exec(key ?? '');
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, 1);
}

/**
 * ช่วงเดือนที่ผู้ใช้ขอ -> { months, end } ที่ใช้ได้จริง
 *
 * end เป็น null เมื่อหมายถึงเดือนปัจจุบัน (หรือเดือนในอนาคต) — มุมมอง "ล่าสุด"
 * จึงมีรูปเดียว ลิงก์เก่าที่ไม่มี end กับลิงก์ที่ end = เดือนนี้ได้ผลชุดเดียวกัน
 */
export const MAX_RANGE_MONTHS = 36;
export function normaliseMonthRange({ months, end } = {}, fallbackMonths = 12) {
  const n = Math.round(Number(months));
  const span = Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_RANGE_MONTHS) : fallbackMonths;
  const now = new Date();
  const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const valid = monthKeyToDate(end) ? end : null;
  return { months: span, end: valid && valid < current ? valid : null };
}

const num = (v) => Number(v ?? 0);
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** จัดยอดลงถังรายเดือน — คืน Map ของ key เดือน -> ยอดรวม */
function bucketByMonth(rows, dateKey, amountKey, months) {
  const buckets = new Map(months.map((m) => [m.key, 0]));
  for (const row of rows) {
    const date = row[dateKey];
    if (!date) continue;
    const d = new Date(date);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (buckets.has(key)) buckets.set(key, buckets.get(key) + num(row[amountKey]));
  }
  return buckets;
}

/**
 * ประกอบถังรายเดือนทั้งหมดเป็นแถวแนวโน้ม
 *
 * แยกออกมาเป็นฟังก์ชันเพราะถูกเรียกสองที่: ครั้งเดียวสำหรับยอดรวมทั้งขอบเขต และ
 * อีกครั้งต่อบริษัทตอนทำงบแยกนิติบุคคล — ใช้ตัวเดียวกันทั้งสองทางจึงไม่มีทางที่
 * "ผลรวมของงบแยก" กับ "งบรวม" จะคิดด้วยสูตรต่างกันแล้วออกมาไม่เท่ากัน
 */
function composeTrend(buckets, periods) {
  const {
    salesRevenue, vanRevenue, venueRevenue, cashIn,
    payrollCost, purchaseCost, advanceCost, expenseCost, vanCost, materialCost,
  } = buckets;

  return periods.map((m) => {
    const revenue = round2(
      salesRevenue.get(m.key) + vanRevenue.get(m.key) + venueRevenue.get(m.key)
    );
    const categories = {
      payroll: round2(payrollCost.get(m.key)),
      purchase: round2(purchaseCost.get(m.key)),
      advance: round2(advanceCost.get(m.key)),
      staffExpense: round2(expenseCost.get(m.key)),
      vanCost: round2(vanCost.get(m.key)),
      materials: round2(materialCost.get(m.key)),
    };
    const expense = round2(Object.values(categories).reduce((s, v) => s + v, 0));

    return {
      // หมวดถูก spread ก่อน แล้วยอดสรุปทับทีหลัง — เรียงแบบนี้ยอดรวมชนะเสมอ
      // แม้จะมีใครเผลอตั้งชื่อหมวดชนกับชื่อฟิลด์สรุปในอนาคต
      ...categories,
      key: m.key,
      label: m.label,
      fullLabel: m.fullLabel,
      revenue,
      expense,
      profit: round2(revenue - expense),
      margin: revenue > 0 ? round2(((revenue - expense) / revenue) * 100) : null,
      sales: round2(salesRevenue.get(m.key)),
      van: round2(vanRevenue.get(m.key)),
      venue: round2(venueRevenue.get(m.key)),
      // เงินสดที่ลูกค้าจ่ายเข้ามาจริงในเดือนนี้ (เกณฑ์เงินสด) — ไว้ดูสภาพคล่อง ไม่ใช่รายได้
      cashIn: round2(cashIn.get(m.key)),
    };
  });
}

/**
 * แปลงแถวดิบทุกชุดเป็นถังรายเดือน — ขั้นเดียวก่อนส่งเข้า composeTrend()
 *
 * รับแถวที่กรองแล้ว จึงใช้ได้ทั้งกับทุกบริษัทรวมกันและกับบริษัทเดียว
 */
function bucketAll(
  { salesDocs, recognized, expenses, advances, purchases, payslips, vanTrips, vanTripsUnbilled, bookings, stockOut },
  periods
) {
  return {
    // เกณฑ์คงค้าง — วันรับรู้รายได้ของแต่ละใบคิดไว้แล้วใน lib/revenue.js
    salesRevenue: bucketByMonth(recognized, 'date', 'amount', periods),
    // ทริปที่มีเอกสารขายผูกอยู่ไม่นับซ้ำ รายได้ของมันอยู่ใน salesRevenue แล้ว
    vanRevenue: bucketByMonth(vanTripsUnbilled, 'completedAt', 'quotedTotal', periods),
    cashIn: bucketByMonth(salesDocs.filter((d) => d.paidAt), 'paidAt', 'paidAmount', periods),
    venueRevenue: bucketByMonth(bookings, 'startAt', 'quotedAmount', periods),

    expenseCost: bucketByMonth(expenses, 'paidAt', 'amount', periods),
    purchaseCost: bucketByMonth(
      purchases.map((p) => ({ date: purchaseSpentDate(p), totalAmount: p.totalAmount })),
      'date',
      'totalAmount',
      periods
    ),
    vanCost: bucketByMonth(vanTrips, 'completedAt', 'actualTotalCost', periods),

    // เงินทดรอง: ที่เคลียร์แล้วนับยอดใช้จริง ที่ยังไม่เคลียร์นับยอดที่โอนออกไป
    // — เงินออกจากบริษัทไปแล้วทั้งคู่ ต่างกันแค่รู้ยอดจริงหรือยัง
    advanceCost: bucketByMonth(
      advances.map((a) => ({
        paidAt: a.paidAt,
        amount: a.status === 'completed' ? num(a.spentAmount) : num(a.requestedAmount),
      })),
      'paidAt',
      'amount',
      periods
    ),

    // ต้นทุนของที่เบิกออกจากคลัง — quantity ติดลบเมื่อของออก จึงต้องกลับเครื่องหมาย
    materialCost: bucketByMonth(
      stockOut.map((m) => ({
        createdAt: m.createdAt,
        amount: Math.abs(num(m.quantity)) * num(m.unitCostAtMove),
      })),
      'createdAt',
      'amount',
      periods
    ),

    // เงินเดือนผูกกับรอบ ไม่ใช่วันที่ — ใช้วันจ่ายถ้ามี ไม่งั้นใช้วันสิ้นรอบ
    payrollCost: bucketByMonth(
      payslips.map((p) => ({
        date: p.period.payDate ?? p.period.periodEnd,
        amount: num(p.grossPay),
      })),
      'date',
      'amount',
      periods
    ),
  };
}

/**
 * ข้อมูลการเงินทั้งชุด
 *
 * @param {object} scope  where ของบริษัทที่มองเห็นได้ (จาก companyScope)
 * @param {{months?:number, byCompany?:boolean}} opts
 *   byCompany — เพิ่มชุด `companies` ที่แยกตัวเลขทีละนิติบุคคล (ดู §แยกตามบริษัท)
 */
export async function financialOverview(scope, { months = 12, byCompany = false, end = null } = {}) {
  // end = เดือนสุดท้ายของช่วง "YYYY-MM" — ไม่ส่ง = ถึงเดือนปัจจุบัน
  const periods = monthRange(months, monthKeyToDate(end) ?? new Date());
  const from = periods[0].start;
  // ขอบบนของช่วง — ไม่กันไว้ รายการหลังเดือนที่เลือกจะไหลเข้ายอดลูกค้า/ลูกหนี้
  const until = periods.at(-1).end;
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [
    salesDocs,
    expenses,
    advances,
    purchases,
    payslips,
    vanTrips,
    bookings,
    stockOut,
    recognized,
    billedBookings,
    deposits,
  ] = await Promise.all([
    prisma.salesDocument.findMany({
      // ออกในช่วง (ลูกหนี้) หรือรับเงินในช่วง (เงินสดรับ) — ใบที่ออกก่อนช่วงแต่จ่ายในช่วงต้องนับเงินสดด้วย
      where: {
        ...scope,
        docType: { in: REVENUE_DOC_TYPES },
        deletedAt: null,
        OR: [{ issueDate: { gte: from, lt: until } }, { paidAt: { gte: from, lt: until } }],
      },
      select: {
        id: true,
        companyId: true,
        docNumber: true,
        docType: true,
        status: true,
        customerName: true,
        issueDate: true,
        dueDate: true,
        grandTotal: true,
        paidAmount: true,
        paidAt: true,
      },
    }),
    prisma.expenseClaim.findMany({
      /**
       * กันใบเบิกชดเชยส่วนเกินเงินทดรองออก (sourceAdvanceId)
       *
       * รายงานนี้นับทั้งใบเบิกจ่ายและยอดใช้จริงของเงินทดรองเป็นค่าใช้จ่าย — ส่วนที่
       * พนักงานออกเกินถูกนับอยู่ใน spentAmount ของเงินทดรองแล้ว ใบชดเชยเป็นแค่
       * เอกสารสั่งจ่ายเงินคืน ถ้านับด้วยจะกลายเป็นค่าใช้จ่ายสองรอบของเงินก้อนเดียว
       */
      where: { ...scope, ...EXCLUDE_REIMBURSEMENT, status: 'paid', paidAt: { gte: from, lt: until } },
      select: { companyId: true, amount: true, paidAt: true, category: true },
    }),
    prisma.cashAdvance.findMany({
      where: { ...scope, paidAt: { gte: from, lt: until }, status: { notIn: ['rejected', 'cancelled'] } },
      select: { companyId: true, requestedAmount: true, spentAmount: true, paidAt: true, status: true },
    }),
    prisma.purchaseRequest.findMany({
      // ค่าใช้จ่ายเมื่อสั่งซื้อ/โอนเงินแล้ว (ดู purchaseSpentWhere) — ใบที่แค่อนุมัติอยู่ใน AP
      where: { ...scope, ...purchaseSpentWhere({ gte: from, lt: until }) },
      select: { companyId: true, totalAmount: true, createdAt: true, orderedAt: true, status: true, prNumber: true, title: true },
    }),
    prisma.payslip.findMany({
      where: { ...scope, period: { status: { in: ['locked', 'paid'] } } },
      select: { companyId: true, grossPay: true, period: { select: { period: true, payDate: true, periodEnd: true } } },
    }),
    // ทริปรถตู้ใช้ completedAt เป็นวันที่รับรู้รายได้ — ทริปที่ยังไม่ปิดงานยังไม่นับ
    prisma.vanTrip.findMany({
      where: { ...scope, status: 'COMPLETED', completedAt: { gte: from, lt: until } },
      select: { companyId: true, bookingId: true, completedAt: true, quotedTotal: true, actualTotalCost: true, netProfit: true },
    }),
    prisma.venueBooking.findMany({
      where: { ...scope, status: { in: ['confirmed', 'completed'] }, startAt: { gte: from, lt: until } },
      select: { companyId: true, startAt: true, quotedAmount: true },
    }),
    prisma.stockMovement.findMany({
      where: { ...scope, movement: { in: ['issue', 'waste'] }, createdAt: { gte: from, lt: until } },
      select: { companyId: true, createdAt: true, quantity: true, unitCostAtMove: true },
    }),
    accrualRevenue(scope, { from, until }),
    bookingsWithSalesDocs(scope),
    // ยอดคงเหลือ ณ สิ้นช่วง (หรือวันนี้ ถ้าช่วงยังไม่จบ)
    customerDeposits(scope, new Date(Math.min(until.getTime() - 1, now.getTime()))),
  ]);
  const vanTripsUnbilled = vanTrips.filter((t) => !billedBookings.has(t.bookingId));

  // ---- จัดทุกชุดลงถังรายเดือน ----
  const raw = { salesDocs, recognized, expenses, advances, purchases, payslips, vanTrips, vanTripsUnbilled, bookings, stockOut };
  const buckets = bucketAll(raw, periods);


  // ---- ประกอบเป็นชุดข้อมูลรายเดือน ----
  const trend = composeTrend(buckets, periods);

  // ---- ยอดสะสมและการเทียบ ----
  const sum = (key, rows = trend) => round2(rows.reduce((s, r) => s + r[key], 0));
  const thisMonth = trend.at(-1) ?? { revenue: 0, expense: 0, profit: 0 };
  const lastMonth = trend.at(-2) ?? { revenue: 0, expense: 0, profit: 0 };

  const totalRevenue = sum('revenue');
  const totalExpense = sum('expense');

  // ---- ลูกหนี้การค้า (AR) — ใบที่ออกแล้วแต่ยังเก็บเงินไม่ครบ ----
  const openInvoices = salesDocs
    .filter((d) => num(d.grandTotal) - num(d.paidAmount) > 0.5 && d.status !== 'cancelled')
    .map((d) => {
      const outstanding = round2(num(d.grandTotal) - num(d.paidAmount));
      const due = d.dueDate ? new Date(d.dueDate) : null;
      const overdueDays = due ? Math.floor((now - due) / 86_400_000) : 0;
      return {
        id: d.id,
        docNumber: d.docNumber,
        customerName: d.customerName,
        issueDate: d.issueDate,
        dueDate: d.dueDate,
        grandTotal: num(d.grandTotal),
        paidAmount: num(d.paidAmount),
        outstanding,
        overdueDays: overdueDays > 0 ? overdueDays : 0,
      };
    })
    .sort((a, b) => b.outstanding - a.outstanding);

  const ar = {
    total: round2(openInvoices.reduce((s, d) => s + d.outstanding, 0)),
    count: openInvoices.length,
    overdue: round2(openInvoices.filter((d) => d.overdueDays > 0).reduce((s, d) => s + d.outstanding, 0)),
    overdueCount: openInvoices.filter((d) => d.overdueDays > 0).length,
    aging: agingBuckets(openInvoices),
    top: openInvoices.slice(0, 8),
  };

  // ---- เจ้าหนี้ / ภาระผูกพัน (AP) — อนุมัติแล้วแต่ยังไม่จ่าย ----
  const [pendingExpense, pendingAdvance, approvedPurchase, supplierBills] = await Promise.all([
    prisma.expenseClaim.aggregate({
      where: { ...scope, status: 'approved' },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.cashAdvance.aggregate({
      where: { ...scope, status: 'pending_payment' },
      _sum: { requestedAmount: true },
      _count: { _all: true },
    }),
    prisma.purchaseRequest.aggregate({
      // อนุมัติแล้วแต่ยังไม่สั่งซื้อ = ยังไม่จ่ายเงิน · สั่งซื้อแล้วถือว่าจ่ายแล้ว (มีสลิปโอน)
      where: { ...scope, status: 'approved', deletedAt: null },
      _sum: { totalAmount: true },
      _count: { _all: true },
    }),
    // บิลผู้จำหน่ายที่รับของแล้วแต่ยังจ่ายไม่ครบ (หน้ารับสินค้า / เจ้าหนี้)
    prisma.purchaseDocument.aggregate({
      where: { ...scope, status: { in: ['received', 'partial'] } },
      _sum: { grandTotal: true, paidAmount: true },
      _count: { _all: true },
    }),
  ]);

  const ap = {
    expense: { amount: num(pendingExpense._sum.amount), count: pendingExpense._count._all },
    advance: { amount: num(pendingAdvance._sum.requestedAmount), count: pendingAdvance._count._all },
    purchase: { amount: num(approvedPurchase._sum.totalAmount), count: approvedPurchase._count._all },
    supplier: { amount: round2(num(supplierBills._sum.grandTotal) - num(supplierBills._sum.paidAmount)), count: supplierBills._count._all },
  };
  ap.total = round2(ap.expense.amount + ap.advance.amount + ap.purchase.amount + ap.supplier.amount);
  ap.count = ap.expense.count + ap.advance.count + ap.purchase.count + ap.supplier.count;

  // ---- รายได้แยกตามสายธุรกิจ ----
  const byBusiness = [
    { key: 'sales', label: 'เอกสารขาย', value: sum('sales'), color: '#1D4ED8' },
    { key: 'van', label: 'รถตู้ (thenext vip)', value: sum('van'), color: '#0891B2' },
    { key: 'venue', label: 'เช่าสถานที่', value: sum('venue'), color: '#7C3AED' },
  ].filter((b) => b.value > 0);

  // ---- ค่าใช้จ่ายแยกหมวด ----
  const byCategory = EXPENSE_CATEGORIES.map((c) => ({
    ...c,
    value: sum(c.key),
  })).filter((c) => c.value > 0);

  // ---- ลูกค้าที่จ่ายมากที่สุด ----
  const customerTotals = new Map();
  // ตามรายได้ที่รับรู้ในช่วง (เกณฑ์คงค้าง) ชุดเดียวกับยอดรวม
  for (const r of recognized) {
    const key = r.customerName || 'ไม่ระบุลูกค้า';
    customerTotals.set(key, (customerTotals.get(key) ?? 0) + r.amount);
  }
  const topCustomers = [...customerTotals.entries()]
    .map(([name, value]) => ({ name, value: round2(value) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);

  /**
   * ---- §แยกตามบริษัท — งบของแต่ละนิติบุคคล ----
   *
   * คนถือหลายบริษัทต้องตอบได้ว่า "บริษัทไหนทำกำไร บริษัทไหนขาดทุน" ไม่ใช่แค่
   * กำไรรวมของเครือ — ยอดรวมกลบกันได้ บริษัทที่ขาดทุนจึงหายไปในก้อนเดียว
   * และสำคัญเป็นพิเศษเมื่อแต่ละบริษัทจด VAT ไม่เหมือนกัน ภาระภาษีคนละแบบ
   *
   * คิดจากแถวชุดเดียวกับยอดรวม แค่กรองด้วย companyId ก่อนเข้าถัง — ผลรวมของ
   * ทุกบริษัทจึงเท่ากับยอดรวมเสมอโดยไม่ต้อง query ซ้ำ
   */
  const companies = byCompany ? await buildCompanyBreakdown(raw, periods, scope) : null;

  return {
    generatedAt: now.toISOString(),
    months,
    range: { from: periods[0].key, to: periods.at(-1).key, fromLabel: periods[0].fullLabel, toLabel: periods.at(-1).fullLabel },
    trend,
    summary: {
      revenue: totalRevenue,
      expense: totalExpense,
      profit: round2(totalRevenue - totalExpense),
      margin: totalRevenue > 0 ? round2(((totalRevenue - totalExpense) / totalRevenue) * 100) : null,
      thisMonth: {
        revenue: thisMonth.revenue,
        expense: thisMonth.expense,
        profit: thisMonth.profit,
        margin: thisMonth.margin,
      },
      change: {
        revenue: percentChange(lastMonth.revenue, thisMonth.revenue),
        expense: percentChange(lastMonth.expense, thisMonth.expense),
        profit: percentChange(lastMonth.profit, thisMonth.profit),
      },
    },
    byBusiness,
    byCategory,
    topCustomers,
    companies,
    basis: 'accrual',
    /** เงินรับล่วงหน้าจากลูกค้า (มัดจำของงานที่ยังไม่เกิด) — หนี้สิน ไม่ใช่รายได้ */
    deposits: { total: deposits.total, count: deposits.count, items: deposits.items.slice(0, 10) },
    ar,
    ap,
    alerts: buildAlerts({ trend, ar, ap, thisMonth, lastMonth }),
  };
}

/**
 * งบแยกทีละนิติบุคคล
 *
 * กรองแถวที่ดึงมาแล้วด้วย companyId แล้วส่งเข้าสูตรเดียวกับยอดรวม — ไม่ query ซ้ำ
 * และรับประกันว่าผลรวมของทุกบริษัทเท่ากับยอดรวมของทั้งขอบเขต
 *
 * แสดงทุกบริษัทที่มองเห็นได้ **รวมบริษัทที่ยังไม่มีรายการเลย** — บริษัทที่หายไป
 * จากตารางตีความได้สองแบบคือ "ไม่มีรายรับ" หรือ "ลืมใส่" ซึ่งต่างกันมากสำหรับ
 * คนที่กำลังดูว่าธุรกิจไหนยังไม่เดิน การแสดงเป็นศูนย์ตอบได้ชัดกว่าการไม่แสดง
 */
async function buildCompanyBreakdown(raw, periods, scope) {
  const companyRows = await prisma.company.findMany({
    where: { isActive: true, ...(scope?.companyId ? { id: scope.companyId } : {}) },
    select: { id: true, code: true, name: true, colorHex: true, vatRegistered: true },
    orderBy: { code: 'asc' },
  });

  // บริษัทเดียวไม่ต้องแยก — ตารางเทียบที่มีแถวเดียวไม่ได้บอกอะไรเพิ่มจากยอดรวม
  if (companyRows.length < 2) return null;

  const pick = (rows, id) => rows.filter((r) => r.companyId === id);

  const rows = companyRows.map((c) => {
    const trend = composeTrend(
      bucketAll(
        {
          salesDocs: pick(raw.salesDocs, c.id),
          recognized: pick(raw.recognized, c.id),
          vanTripsUnbilled: pick(raw.vanTripsUnbilled, c.id),
          expenses: pick(raw.expenses, c.id),
          advances: pick(raw.advances, c.id),
          purchases: pick(raw.purchases, c.id),
          payslips: pick(raw.payslips, c.id),
          vanTrips: pick(raw.vanTrips, c.id),
          bookings: pick(raw.bookings, c.id),
          stockOut: pick(raw.stockOut, c.id),
        },
        periods
      ),
      periods
    );

    const total = (key) => round2(trend.reduce((s, r) => s + r[key], 0));
    const revenue = total('revenue');
    const expense = total('expense');
    const thisMonth = trend.at(-1) ?? { revenue: 0, expense: 0, profit: 0 };
    const lastMonth = trend.at(-2) ?? { revenue: 0, expense: 0, profit: 0 };

    return {
      id: c.id,
      code: c.code,
      name: c.name,
      colorHex: c.colorHex,
      vatRegistered: c.vatRegistered,
      trend,
      revenue,
      expense,
      profit: round2(revenue - expense),
      margin: revenue > 0 ? round2(((revenue - expense) / revenue) * 100) : null,
      thisMonth: {
        revenue: thisMonth.revenue,
        expense: thisMonth.expense,
        profit: thisMonth.profit,
        margin: thisMonth.margin,
      },
      change: {
        revenue: percentChange(lastMonth.revenue, thisMonth.revenue),
        profit: percentChange(lastMonth.profit, thisMonth.profit),
      },
      byCategory: EXPENSE_CATEGORIES.map((cat) => ({
        ...cat,
        value: total(cat.key),
      })).filter((cat) => cat.value > 0),
    };
  });

  const totals = rows.reduce(
    (acc, r) => ({
      revenue: round2(acc.revenue + r.revenue),
      expense: round2(acc.expense + r.expense),
      profit: round2(acc.profit + r.profit),
    }),
    { revenue: 0, expense: 0, profit: 0 }
  );

  return {
    // เรียงตามกำไรมากไปน้อย — บริษัทที่ขาดทุนจึงอยู่ล่างสุดและเห็นได้ทันที
    rows: rows.sort((a, b) => b.profit - a.profit),
    totals: {
      ...totals,
      margin: totals.revenue > 0 ? round2((totals.profit / totals.revenue) * 100) : null,
    },
  };
}

/** เปอร์เซ็นต์การเปลี่ยนแปลง — null เมื่อฐานเป็นศูนย์ (หารไม่ได้ ไม่ใช่ว่าโต 0%) */
function percentChange(before, after) {
  const b = num(before);
  if (b === 0) return null;
  return round2(((num(after) - b) / Math.abs(b)) * 100);
}

/** อายุหนี้ตามช่วงมาตรฐานที่ฝ่ายบัญชีใช้ */
function agingBuckets(invoices) {
  const buckets = [
    { key: 'current', label: 'ยังไม่ครบกำหนด', max: 0, value: 0, count: 0, color: '#16A34A' },
    { key: '1-30', label: 'เกิน 1–30 วัน', max: 30, value: 0, count: 0, color: '#FBBF24' },
    { key: '31-60', label: 'เกิน 31–60 วัน', max: 60, value: 0, count: 0, color: '#EA580C' },
    { key: '61-90', label: 'เกิน 61–90 วัน', max: 90, value: 0, count: 0, color: '#DC2626' },
    { key: '90+', label: 'เกิน 90 วัน', max: Infinity, value: 0, count: 0, color: '#991B1B' },
  ];

  for (const inv of invoices) {
    const bucket =
      inv.overdueDays <= 0
        ? buckets[0]
        : buckets.find((b) => b.key !== 'current' && inv.overdueDays <= b.max) ?? buckets.at(-1);
    bucket.value = round2(bucket.value + inv.outstanding);
    bucket.count += 1;
  }
  return buckets.filter((b) => b.count > 0);
}

/**
 * เรื่องที่ควรรู้ก่อนใครมาถาม
 * เรียงตามความเร่งด่วน — หนี้ค้างนานสุดขึ้นก่อนเสมอ
 */
function buildAlerts({ trend, ar, ap, thisMonth, lastMonth }) {
  const alerts = [];

  if (ar.overdue > 0) {
    alerts.push({
      tone: 'danger',
      icon: 'TriangleAlert',
      title: 'ลูกหนี้เลยกำหนดชำระ',
      detail: `${ar.overdueCount} ใบ รวม ${ar.overdue.toLocaleString('th-TH')} บาท — ควรติดตามทวงถาม`,
    });
  }

  if (thisMonth.profit < 0) {
    alerts.push({
      tone: 'danger',
      icon: 'TrendingDown',
      title: 'เดือนนี้ขาดทุน',
      detail: `รายจ่ายมากกว่ารายรับ ${Math.abs(thisMonth.profit).toLocaleString('th-TH')} บาท`,
    });
  }

  if (lastMonth.revenue > 0 && thisMonth.revenue < lastMonth.revenue * 0.8) {
    alerts.push({
      tone: 'warn',
      icon: 'ChartNoAxesCombined',
      title: 'รายได้ลดลงมากกว่า 20%',
      detail: `เทียบกับเดือนก่อน (${lastMonth.revenue.toLocaleString('th-TH')} → ${thisMonth.revenue.toLocaleString('th-TH')} บาท)`,
    });
  }

  if (ap.total > 0) {
    alerts.push({
      tone: 'info',
      icon: 'Wallet',
      title: 'ภาระที่อนุมัติแล้วแต่ยังไม่จ่าย',
      detail: `${ap.count} รายการ รวม ${ap.total.toLocaleString('th-TH')} บาท (บิลผู้จำหน่าย · เบิกจ่าย · เงินทดรอง · จัดซื้อ)`,
    });
  }

  const monthsWithRevenue = trend.filter((t) => t.revenue > 0).length;
  if (monthsWithRevenue < 3) {
    alerts.push({
      tone: 'info',
      icon: 'Info',
      title: 'ข้อมูลยังน้อย',
      detail: 'มีรายได้บันทึกไว้ไม่ถึง 3 เดือน กราฟแนวโน้มจึงยังบอกทิศทางได้ไม่ชัด',
    });
  }

  return alerts;
}
