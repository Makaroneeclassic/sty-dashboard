/**
 * ธุรกิจขายอาหารปิ่นโตออนไลน์ — หม้อโปรด
 *
 * ข้อมูลย้ายเข้ามาอยู่ใน cloud db แล้ว (ตาราง ctr_*) โมดูลนี้จึงอ่านผ่าน Prisma
 * ตรง ๆ ไม่ต้องเชื่อมต่อฐานข้อมูลของระบบเดิมอีก
 *
 * หลักการที่ระบบเดิมยึดไว้และคงไว้ที่นี่:
 *   1. ต้นทุนแม่น — บันทึกต้นทุนต่อหน่วย ณ เวลาที่ใช้ ไม่ join ล็อตย้อนหลัง
 *   2. FEFO ไม่ใช่ FIFO — ของสดถูกใช้ตามวันหมดอายุที่ใกล้ที่สุดก่อน
 *   3. สถานะเป็นตาราง เพิ่มได้โดยไม่ต้อง migrate
 */

import { prisma } from './db.js';
import { startOfThaiDay, toISODate } from './thai.js';

export const DELIVERY_LABEL = {
  pending: 'รอจัด',
  assigned: 'มอบหมายแล้ว',
  out_for_delivery: 'กำลังส่ง',
  delivered: 'ส่งแล้ว',
  failed: 'ส่งไม่สำเร็จ',
  cancelled: 'ยกเลิก',
};

export const WASTE_LABEL = {
  spoilage: 'เน่าเสีย',
  preparation: 'เตรียมวัตถุดิบ',
  cooking: 'ระหว่างปรุง',
  customer_return: 'ลูกค้าส่งคืน',
  expired: 'หมดอายุ',
  damaged: 'เสียหาย',
  other: 'อื่นๆ',
};

const scope = (companyIds) => {
  if (Array.isArray(companyIds) && companyIds.length) return { companyId: { in: companyIds } };
  if (typeof companyIds === 'string') return { companyId: companyIds };
  return {};
};

// -----------------------------------------------------------------------------
// สรุปตัวเลข
// -----------------------------------------------------------------------------

export async function getCateringKpi(companyIds) {
  const where = { ...scope(companyIds), deletedAt: null };
  /**
   * ขอบเขต "วันนี้" ต้องนับตามเวลาไทย ไม่ใช่เขตเวลาของเครื่องที่รัน
   *
   * บนเซิร์ฟเวอร์ UTC ช่วงเช้าของไทย (00:00–07:00) ระบบจะยังคิดว่าเป็นเมื่อวานอยู่
   * ทำให้การ์ด "ออเดอร์วันนี้" ของครัวว่างเปล่าทุกเช้า ทั้งที่มีงานรออยู่
   */
  const now = new Date();
  const today = startOfThaiDay(now);
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const [ty, tm] = toISODate(now).split('-');
  const monthStart = new Date(`${ty}-${tm}-01T00:00:00+07:00`);

  const [todayAgg, upcoming, active, monthAgg, outstanding, customerCount] = await Promise.all([
    prisma.ctrOrder.aggregate({
      where: { ...where, eventDate: { gte: today, lt: tomorrow } },
      _sum: { totalAmount: true },
      _count: { _all: true },
    }),
    prisma.ctrOrder.count({ where: { ...where, eventDate: { gte: tomorrow } } }),
    prisma.ctrOrder.count({ where: { ...where, currentStatus: { isTerminal: false } } }),
    prisma.ctrOrder.aggregate({
      where: { ...where, eventDate: { gte: monthStart } },
      _sum: { totalAmount: true, estimatedProfit: true },
      _count: { _all: true },
    }),
    prisma.ctrOrder.aggregate({ where, _sum: { outstandingAmount: true } }),
    prisma.ctrCustomer.count({ where: { ...scope(companyIds), deletedAt: null } }),
  ]);

  return {
    ordersToday: todayAgg._count._all,
    revenueToday: Number(todayAgg._sum.totalAmount ?? 0),
    ordersUpcoming: upcoming,
    activeOrders: active,
    monthOrders: monthAgg._count._all,
    revenueMonth: Number(monthAgg._sum.totalAmount ?? 0),
    profitMonth: Number(monthAgg._sum.estimatedProfit ?? 0),
    outstanding: Number(outstanding._sum.outstandingAmount ?? 0),
    customerCount,
  };
}

/**
 * ออเดอร์ในช่วงวันที่ — ใช้ทั้งบนปฏิทินหน้าแรกและหน้าโมดูล
 * วันที่ที่ขึ้นปฏิทินคือ `eventDate` (วันที่ลูกค้าต้องการอาหาร) ไม่ใช่วันที่สั่ง
 * เพราะนั่นคือวันที่ทีมครัวต้องเห็น
 */
export async function getOrders({ companyIds, from, to, limit = 200 } = {}) {
  const rows = await prisma.ctrOrder.findMany({
    where: {
      ...scope(companyIds),
      deletedAt: null,
      eventDate: {
        gte: from ?? new Date(Date.now() - 30 * 86_400_000),
        lte: to ?? new Date(Date.now() + 90 * 86_400_000),
      },
    },
    include: {
      customer: { select: { fullName: true, displayName: true, phone: true } },
      currentStatus: { select: { code: true, nameTh: true, colorHex: true, isTerminal: true } },
      deliveries: { select: { deliveryAddress: true }, take: 1 },
    },
    orderBy: { eventDate: 'asc' },
    take: limit,
  });

  return rows.map((o) => ({
    id: `catering-${o.id}`,
    sourceRef: String(o.id),
    orderNumber: o.orderNumber,
    title: `หม้อโปรด: ${o.customer?.displayName || o.customer?.fullName}`,
    customerName: o.customer?.displayName || o.customer?.fullName,
    customerPhone: o.customer?.phone,
    eventDate: o.eventDate,
    description: o.eventDescription,
    status: o.currentStatus?.code,
    statusName: o.currentStatus?.nameTh,
    colorHex: o.currentStatus?.colorHex,
    isTerminal: Boolean(o.currentStatus?.isTerminal),
    amount: Number(o.totalAmount),
    paid: Number(o.paidAmount),
    outstanding: Number(o.outstandingAmount),
    cost: Number(o.actualMaterialCost),
    profit: Number(o.estimatedProfit),
    location: o.deliveries[0]?.deliveryAddress ?? null,
  }));
}

/** คอลัมน์ Kanban ของครัว — จำนวนออเดอร์ต่อสถานะที่ยังไม่จบ */
export async function getKanban(companyIds) {
  const statuses = await prisma.ctrOrderStatus.findMany({
    where: { ...scope(companyIds), isTerminal: false },
    orderBy: { sortOrder: 'asc' },
  });

  const counts = await prisma.ctrOrder.groupBy({
    by: ['currentStatusId'],
    where: { ...scope(companyIds), deletedAt: null },
    _count: { _all: true },
    _sum: { totalAmount: true },
  });
  const byStatus = new Map(counts.map((c) => [c.currentStatusId, c]));

  return statuses.map((s) => {
    const c = byStatus.get(s.id);
    return {
      code: s.code,
      nameTh: s.nameTh,
      colorHex: s.colorHex,
      orderCount: c?._count._all ?? 0,
      totalAmount: Number(c?._sum.totalAmount ?? 0),
    };
  });
}

/** วัตถุดิบใกล้หมดอายุภายใน N วัน — เรียงจากที่ใกล้ที่สุดตามหลัก FEFO */
export async function getExpiryAlerts({ companyIds, days = 7, limit = 50 } = {}) {
  const until = new Date(Date.now() + days * 86_400_000);

  const lots = await prisma.ctrInventoryLot.findMany({
    where: {
      ...scope(companyIds),
      deletedAt: null,
      remainingQuantity: { gt: 0 },
      expiryDate: { not: null, lte: until },
    },
    include: { material: { select: { name: true, baseUnit: true } } },
    orderBy: { expiryDate: 'asc' },
    take: limit,
  });

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return lots.map((l) => ({
    materialName: l.material?.name,
    unitLabel: l.material?.baseUnit,
    lotNumber: l.lotNumber,
    expiryDate: l.expiryDate,
    remainingQuantity: Number(l.remainingQuantity),
    unitCost: Number(l.unitCost),
    valueAtRisk: Number(l.remainingQuantity) * Number(l.unitCost),
    daysLeft: Math.ceil((new Date(l.expiryDate) - today) / 86_400_000),
  }));
}

export async function getTopCustomers({ companyIds, limit = 10 } = {}) {
  return prisma.ctrCustomer.findMany({
    where: { ...scope(companyIds), deletedAt: null },
    orderBy: { lifetimeValue: 'desc' },
    take: limit,
  });
}

export async function getDeliveries({ companyIds, limit = 30 } = {}) {
  return prisma.ctrDelivery.findMany({
    where: { ...scope(companyIds), deliveryDate: { gte: new Date(Date.now() - 7 * 86_400_000) } },
    include: {
      order: { select: { orderNumber: true } },
      driver: { select: { fullName: true } },
      vehicle: { select: { plateNumber: true } },
    },
    orderBy: [{ deliveryDate: 'asc' }, { routeSequence: 'asc' }],
    take: limit,
  });
}

export async function getMonthlyTrend(companyIds, months = 6) {
  const since = new Date();
  since.setMonth(since.getMonth() - months, 1);
  since.setHours(0, 0, 0, 0);

  const orders = await prisma.ctrOrder.findMany({
    where: { ...scope(companyIds), deletedAt: null, eventDate: { gte: since } },
    select: { eventDate: true, totalAmount: true, estimatedProfit: true },
  });

  const byPeriod = new Map();
  for (const o of orders) {
    const d = new Date(o.eventDate);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const acc = byPeriod.get(key) ?? { period: key, orders: 0, revenue: 0, profit: 0 };
    acc.orders += 1;
    acc.revenue += Number(o.totalAmount ?? 0);
    acc.profit += Number(o.estimatedProfit ?? 0);
    byPeriod.set(key, acc);
  }

  return [...byPeriod.values()].sort((a, b) => a.period.localeCompare(b.period));
}

/** ของเสียแยกตามประเภท ในช่วง N วัน — ตัวเลขที่ครัวใช้ลดต้นทุน */
export async function getWasteSummary({ companyIds, days = 30 } = {}) {
  const since = new Date(Date.now() - days * 86_400_000);

  const rows = await prisma.ctrWasteLog.groupBy({
    by: ['wasteType'],
    where: { ...scope(companyIds), occurredAt: { gte: since } },
    _sum: { totalCost: true },
    _count: { _all: true },
  });

  return rows
    .map((r) => ({
      wasteType: r.wasteType,
      label: WASTE_LABEL[r.wasteType] ?? r.wasteType,
      count: r._count._all,
      cost: Number(r._sum.totalCost ?? 0),
    }))
    .sort((a, b) => b.cost - a.cost);
}

// -----------------------------------------------------------------------------
// ตรรกะธุรกิจที่ยกมาจากระบบเดิม
// -----------------------------------------------------------------------------

/**
 * เลือกล็อตวัตถุดิบตามหลัก FEFO (First Expired, First Out)
 *
 * ของสดต้องถูกใช้ตามวันหมดอายุที่ใกล้ที่สุดก่อน ไม่ใช่ตามลำดับที่รับเข้า
 * — ระบบเดิมยึดหลักนี้เพราะเป็นตัวชี้ขาดว่าของจะเสียทิ้งหรือถูกใช้ทัน
 *
 * คืนรายการล็อตพร้อมจำนวนที่ควรหยิบจากแต่ละล็อต และต้นทุนที่ต้องบันทึกไว้
 * (ต้นทุนถูก snapshot ณ เวลาที่ใช้ ไม่ join ล็อตย้อนหลังภายหลัง)
 */
export async function planFefoPick({ companyIds, materialId, quantity }) {
  const need = Number(quantity);
  if (!(need > 0)) return { picks: [], shortfall: 0, totalCost: 0 };

  const lots = await prisma.ctrInventoryLot.findMany({
    where: {
      ...scope(companyIds),
      materialId,
      status: 'active',
      deletedAt: null,
      remainingQuantity: { gt: 0 },
    },
    // ล็อตที่ไม่มีวันหมดอายุถูกจัดไว้ท้ายสุด — ของสดต้องถูกใช้ก่อนเสมอ
    orderBy: [{ expiryDate: { sort: 'asc', nulls: 'last' } }, { receivedDate: 'asc' }],
  });

  const picks = [];
  let remaining = need;
  let totalCost = 0;

  for (const lot of lots) {
    if (remaining <= 0) break;
    const available = Number(lot.remainingQuantity) - Number(lot.reservedQuantity);
    if (available <= 0) continue;

    const take = Math.min(available, remaining);
    const cost = take * Number(lot.unitCost);

    picks.push({
      lotId: lot.id,
      lotNumber: lot.lotNumber,
      expiryDate: lot.expiryDate,
      quantity: round3(take),
      unitCostAtUse: Number(lot.unitCost),
      cost: round2(cost),
    });

    remaining -= take;
    totalCost += cost;
  }

  return { picks, shortfall: round3(Math.max(0, remaining)), totalCost: round2(totalCost) };
}

/**
 * ยอดรวมของออเดอร์ — ใช้ทั้งตอนสร้างและตอนแก้ไข
 *
 * `vatMode` บอกว่าราคาที่กรอกมา "รวม VAT แล้วหรือยัง" ค่าเดียวกับที่เอกสารขายใช้:
 *
 *   exclusive (ค่าเริ่มต้น) ยังไม่รวม → บวก VAT เพิ่มจากราคา
 *   inclusive              รวมแล้ว   → ถอด VAT ออกจากราคา ยอดรวมเท่าเดิม
 *   none                             → ไม่มี VAT
 *
 * ที่ต้องมีโหมด inclusive เพราะออเดอร์ที่เปิดจากใบเสนอราคายกราคามาจากใบนั้นตรง ๆ
 * ซึ่งเป็นราคาที่ตกลงกับลูกค้าแล้ว การบวก 7% ทับเข้าไปอีกทำให้ยอดของออเดอร์ไม่ตรง
 * กับใบที่ลูกค้าถืออยู่ (เจอจริง: QT-2569-0357 ยอด 3,900 กลายเป็น 4,173 ในออเดอร์)
 */
export function summariseOrder({
  items = [],
  discountAmount = 0,
  vatRate = 0,
  vatMode = 'exclusive',
  paidAmount = 0,
}) {
  const lines = items.map((i) => ({
    ...i,
    lineTotal: round2(Number(i.quantity ?? 0) * Number(i.unitPrice ?? 0) - Number(i.discountAmount ?? 0)),
  }));
  const subtotal = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
  const discount = round2(Math.min(Number(discountAmount ?? 0), subtotal));
  const base = round2(subtotal - discount);
  const rate = Number(vatRate ?? 0);

  let vatAmount;
  let totalAmount;
  if (vatMode === 'none' || rate <= 0) {
    vatAmount = 0;
    totalAmount = base;
  } else if (vatMode === 'inclusive') {
    // ราคารวม VAT แล้ว — ถอดส่วนที่เป็นภาษีออกมาแสดง ยอดที่ต้องจ่ายไม่เปลี่ยน
    vatAmount = round2((base * rate) / (100 + rate));
    totalAmount = base;
  } else {
    vatAmount = round2((base * rate) / 100);
    totalAmount = round2(base + vatAmount);
  }

  const paid = round2(Number(paidAmount ?? 0));

  return {
    lines,
    subtotal,
    discountAmount: discount,
    vatRate: rate,
    vatMode,
    vatAmount,
    totalAmount,
    paidAmount: paid,
    outstandingAmount: round2(totalAmount - paid),
  };
}

/**
 * เติมยอดชำระของออเดอร์ที่เปิดจากใบเสนอราคา — อ่านจากเอกสารขาย ไม่ใช่ที่เก็บไว้ในออเดอร์
 *
 * เงินของงานที่มีใบเสนอราคาถูกรับที่หน้าเอกสารขาย (มีไทม์ไลน์และแนบหลักฐานอยู่ที่นั่น)
 * ตัวเลขในออเดอร์จึงเป็นสำเนาที่ค้างอยู่ตั้งแต่วันเปิด — ลูกค้าโอนงวดต่อมาแล้วออเดอร์
 * ยังขึ้นว่าค้างอยู่เท่าเดิม (เจอจริง: OD-202609-0001 จ่ายครบ 3,900 แต่ออเดอร์ยังโชว์
 * ชำระ 1,950 ค้าง 2,223)
 *
 * อ่านสด ณ เวลาที่แสดงผลแทนการซิงก์กลับมาเก็บ เพราะไม่มีทางที่ตัวเลขจะเพี้ยนจาก
 * การอัปเดตตกหล่น และไม่ต้องไล่แก้แถวเก่าที่ค้างอยู่แล้ว
 *
 * ออเดอร์ที่เปิดเอง (ไม่มีเอกสาร) ใช้ตัวเลขของตัวเองเหมือนเดิม
 *
 * @param {object[]} orders แถวจาก ctrOrder (ต้องมี salesDocumentId)
 * @returns {Promise<object[]>} แถวเดิม + `payment` ของใบเสนอราคาที่ผูกอยู่
 */
export async function withDocumentPayments(orders) {
  const list = Array.isArray(orders) ? orders : [orders];
  const ids = list.map((o) => o?.id).filter((v) => v != null).map(String);
  if (ids.length === 0) return orders;

  /**
   * รวมทุกใบที่ผูกกับออเดอร์ ไม่ใช่แค่ใบแรก
   *
   * งานที่เรียกเก็บหลายรอบมีใบแจ้งหนี้มากกว่าหนึ่งใบ — เดิมอ่านจาก salesDocumentId
   * ซึ่งเก็บแค่ใบแรกไว้เพื่อความเข้ากันได้ ทำให้เงินของใบที่เหลือหายไปจากยอด
   * (เจอจริง: OD-202609-0002 มีสองใบ จ่ายครบทั้งคู่รวม 15,600 แต่ระบบโชว์ค้าง 5,340
   * เพราะนับแต่ใบแรก 10,260)
   */
  const links = await prisma.salesDocumentJobLink.findMany({
    where: { jobType: 'catering_order', jobId: { in: ids } },
    select: { jobId: true, documentId: true },
  });

  // ออเดอร์เก่าที่ผูกไว้ก่อนมีตารางลิงก์ ยังมีแต่ salesDocumentId
  const byOrder = new Map();
  for (const l of links) {
    if (!byOrder.has(l.jobId)) byOrder.set(l.jobId, []);
    byOrder.get(l.jobId).push(l.documentId);
  }
  for (const o of list) {
    const key = String(o?.id);
    if (!byOrder.has(key) && o?.salesDocumentId) byOrder.set(key, [o.salesDocumentId]);
  }

  const docIds = [...new Set([...byOrder.values()].flat())];
  if (docIds.length === 0) return orders;

  const docs = await prisma.salesDocument.findMany({
    where: { id: { in: docIds } },
    select: { id: true, docNumber: true, docType: true, grandTotal: true, paidAmount: true },
  });
  const byId = new Map(docs.map((d) => [d.id, d]));

  const fill = (o) => {
    const mine = (byOrder.get(String(o?.id)) ?? []).map((id) => byId.get(id)).filter(Boolean);
    if (mine.length === 0) return o;

    const paid = mine.reduce((s, d) => s + Number(d.paidAmount ?? 0), 0);
    const total = Number(o.totalAmount ?? 0);
    return {
      ...o,
      paidAmount: paid,
      outstandingAmount: round2(Math.max(0, total - paid)),
      /** ที่มาของตัวเลข — หน้าจอใช้ทำลิงก์ไปหน้าเอกสารเพื่อรับเงินและแนบหลักฐาน */
      paymentSource: {
        documentId: mine[0].id,
        docNumber: mine.map((d) => d.docNumber).join(', '),
        docType: mine[0].docType,
        grandTotal: mine.reduce((s, d) => s + Number(d.grandTotal ?? 0), 0),
        paidAmount: paid,
        documents: mine.map((d) => ({ id: d.id, docNumber: d.docNumber })),
      },
    };
  };

  return Array.isArray(orders) ? list.map(fill) : fill(orders);
}

/** สถานะถัดไปที่เปลี่ยนได้จากสถานะปัจจุบัน — อ่านจากตาราง ไม่ได้ hard-code */
export async function allowedTransitions({ companyIds, fromStatusId }) {
  const rows = await prisma.ctrOrderStatusTransition.findMany({
    where: { ...scope(companyIds), fromStatusId },
  });
  if (rows.length === 0) return [];

  return prisma.ctrOrderStatus.findMany({
    where: { id: { in: rows.map((r) => r.toStatusId) } },
    orderBy: { sortOrder: 'asc' },
  });
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
function round3(n) {
  return Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
}

/** ตรวจสุขภาพ — ตอนนี้ข้อมูลอยู่ในฐานเดียวกับระบบ */
/** หมายเหตุ: หน้าแรกไม่ได้เรียกแล้ว ด้วยเหตุผลเดียวกับ pingVan ใน lib/van.js */
export async function pingCatering(companyIds) {
  const started = Date.now();
  try {
    const count = await prisma.ctrOrder.count({ where: { ...scope(companyIds), deletedAt: null } });
    return { ok: true, mode: 'local', latencyMs: Date.now() - started, recordCount: count };
  } catch (err) {
    return { ok: false, mode: 'local', latencyMs: Date.now() - started, error: err?.message };
  }
}
