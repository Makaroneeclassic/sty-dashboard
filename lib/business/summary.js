/**
 * รายรับ–ต้นทุนของทุกสายธุรกิจในช่วงเวลาเดียวกัน
 *
 * แต่ละธุรกิจเก็บตัวเลขคนละที่และคนละความหมาย (ทริปรถตู้ · ออเดอร์อาหาร · การจอง
 * สถานที่ · งานเอเจนซี่) การจะเทียบกันได้ต้องมีสัญญาเดียวที่ทุกธุรกิจตอบให้เหมือนกัน
 * — ไฟล์นี้คือสัญญานั้น ส่วน adapter แต่ละตัวรู้เองว่าจะไปนับจากตารางไหน
 *
 * **ธุรกิจที่ยังไม่ได้เก็บต้นทุนจะคืน cost เป็น null ไม่ใช่ 0** ความต่างนี้สำคัญมาก:
 * 0 แปลว่า "ไม่มีต้นทุน" (กำไร 100%) ส่วน null แปลว่า "ยังไม่ได้บันทึก" — การกลืน
 * สองอย่างนี้เป็นเลขเดียวกันทำให้ภาพรวมโกหกว่าธุรกิจนั้นกำไรดีที่สุด
 */

// นำเข้าด้วยเส้นทางสัมพัทธ์พร้อมนามสกุล เพื่อให้สคริปต์ตรวจสอบ (node ล้วน ไม่มี
// ตัวแปลง alias ของ Next) import ไฟล์นี้มาทดสอบตรรกะการรวมตัวเลขได้โดยไม่ต้องยิงหน้าเว็บ
import { prisma } from '../db.js';
import { listBusinessLines } from './registry.js';
import { EXCLUDE_REIMBURSEMENT } from '../advance-reimbursement.js';
import { OFFICE } from '../cost-center.js';
import { purchaseSpentWhere } from '../purchase.js';
import { accrualRevenue } from '../revenue.js';

/** ต้นเดือนถึงตอนนี้ — ช่วงตั้งต้นของการ์ดภาพรวม */
export function currentMonthRange(now = new Date()) {
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
  return { from, to };
}

/**
 * ตัวนับของแต่ละสายธุรกิจ — คีย์เป็น adapter ที่ประกาศไว้ในตาราง business_lines
 *
 * แยกจาก adapters/ เดิมเพราะที่นั่นตอบ KPI สำหรับ "การ์ดของธุรกิจนั้น" ซึ่งแต่ละ
 * ธุรกิจเลือกตัวเลขที่ตัวเองสนใจไม่เหมือนกัน ส่วนที่นี่ต้องเทียบข้ามธุรกิจได้
 */
/**
 * เงื่อนไขบริษัทของตัวนับ
 *
 * ธุรกิจหนึ่งสายอาจมีงานที่เปิดในนามหลายนิติบุคคลในเครือ — ทริปรถตู้ถูกเปิดในนาม
 * บริษัทที่ออกใบให้ลูกค้า ไม่ใช่บริษัทที่จดสายธุรกิจไว้ ถ้านับเฉพาะบริษัทของสาย
 * งานที่เปิดในนามอีกบริษัทจะหายไปจากภาพรวมทั้งหมด
 * (เจอจริง: thenext vip ขึ้นศูนย์ทั้งที่มีทริปปิดงานแล้ว เพราะทริปอยู่ในนาม รวย3000ล้าน
 * ส่วนสายธุรกิจจดไว้ที่ ออร์บิท)
 *
 * จึงนับตามบริษัทที่ "คนดูมองเห็นได้" ซึ่งเป็นขอบเขตเดียวกับที่หน้าอื่นใช้ —
 * ไม่ได้ทำให้เห็นข้ามสิทธิ์ เพราะรายการนี้ถูกกรองด้วย companyIds มาแล้ว
 */
function scopeOfCompanies(companyIds) {
  /**
   * `undefined` = ผู้ดูเห็นได้ทุกบริษัท (สิทธิ์ dashboard.view ระดับ all) จึงไม่กรองเลย
   *
   * เดิมกรณีนี้ถอยไปใช้บริษัทของสายธุรกิจ ซึ่งกลับกันกับความหมายของมัน — คนที่เห็น
   * ได้ทั้งเครือกลายเป็นเห็นแคบที่สุด แล้วงานที่เปิดในนามอีกบริษัทหายไปทั้งหมด
   */
  if (companyIds == null) return {};
  const list = [].concat(companyIds).filter(Boolean);
  // ระบุมาเป็นรายการว่าง = ไม่มีบริษัทให้ดู ต้องได้ศูนย์ ไม่ใช่ได้ทั้งหมด
  return { companyId: { in: list } };
}

const COUNTERS = {
  /** รถตู้ — นับจากทริปที่ปิดงานแล้ว ต้นทุนคำนวณไว้ในแถวตั้งแต่ตอนรีวิวงาน */
  async van({ companyIds, from, to }) {
    const trips = await prisma.vanTrip.findMany({
      where: {
        ...scopeOfCompanies(companyIds),
        completedAt: { gte: from, lte: to },
        status: { not: 'CANCELLED' },
      },
      select: { quotedTotal: true, netProfit: true },
    });
    const revenue = trips.reduce((s, t) => s + Number(t.quotedTotal ?? 0), 0);
    const profit = trips.reduce((s, t) => s + Number(t.netProfit ?? 0), 0);
    return { revenue, cost: revenue - profit, jobs: trips.length };
  },

  /** หม้อโปรด — นับตามวันที่ต้องส่งอาหาร ให้ตรงกับรายงานยอดขายรายเมนู */
  async catering({ companyIds, from, to }) {
    const orders = await prisma.ctrOrder.findMany({
      where: {
        ...scopeOfCompanies(companyIds),
        deletedAt: null,
        cancelledAt: null,
        eventDate: { gte: from, lte: to },
      },
      select: { totalAmount: true, totalActualCost: true, estimatedMaterialCost: true },
    });
    const revenue = orders.reduce((s, o) => s + Number(o.totalAmount ?? 0), 0);
    // ใช้ต้นทุนจริงหลังปิดงานก่อน ถ้ายังไม่ปิดงานใช้ต้นทุนวัตถุดิบที่ประเมินไว้
    const cost = orders.reduce(
      (s, o) => s + Number(o.totalActualCost ?? 0 ? o.totalActualCost : (o.estimatedMaterialCost ?? 0)),
      0
    );
    return { revenue, cost, jobs: orders.length };
  },

  /**
   * ฟิล์มดอทคอม — รายได้จากเอกสารขายสายฟิล์มตามเกณฑ์คงค้าง (สูตรเดียวกับรายงานการเงิน)
   * ต้นทุนจากใบประเมินของเครื่องคำนวณที่ผูกกับใบนั้นหรือใบต้นทาง · ใบที่ไม่ได้ออกจาก
   * เครื่องคำนวณไม่รู้ต้นทุน — ถ้ามีใบแบบนี้ ต้นทุนของสายนี้ทั้งก้อนเป็น null (ไม่ครบ)
   */
  async film({ companyIds, from, to }) {
    const until = new Date(to.getTime() + 1);
    const rows = (await accrualRevenue(scopeOfCompanies(companyIds), { from, until })).filter((r) => r.businessLine === 'film');
    const revenue = rows.reduce((s, r) => s + r.amount, 0);
    if (rows.length === 0) return { revenue: 0, cost: 0, jobs: 0 };

    const docs = await prisma.salesDocument.findMany({
      where: { id: { in: rows.map((r) => r.docId) } },
      select: { id: true, convertedFromId: true, convertedFrom: { select: { convertedFromId: true } } },
    });
    const chainOf = new Map(docs.map((d) => [d.id, [d.id, d.convertedFromId, d.convertedFrom?.convertedFromId].filter(Boolean)]));
    const estimates = await prisma.filmEstimate.findMany({
      where: { documentId: { in: [...new Set([...chainOf.values()].flat())] } },
      select: { documentId: true, netCost: true },
    });
    const costByDoc = new Map(estimates.map((e) => [e.documentId, Number(e.netCost)]));

    let cost = 0;
    let complete = true;
    for (const r of rows) {
      const hit = (chainOf.get(r.docId) ?? []).find((id) => costByDoc.has(id));
      if (hit) cost += r.amount < 0 ? 0 : costByDoc.get(hit);
      else if (r.amount > 0) complete = false;
    }
    return { revenue, cost: complete ? cost : null, jobs: rows.filter((r) => r.amount > 0).length };
  },

  /** ให้เช่าสถานที่ — ระบบยังไม่ได้เก็บต้นทุนของการจอง จึงตอบว่ายังไม่มีข้อมูล */
  async venue({ companyIds, from, to }) {
    const rows = await prisma.venueBooking.aggregate({
      where: {
        ...scopeOfCompanies(companyIds),
        startAt: { gte: from, lte: to },
        status: { not: 'cancelled' },
      },
      _sum: { quotedAmount: true },
      _count: { _all: true },
    });
    return { revenue: Number(rows._sum.quotedAmount ?? 0), cost: null, jobs: rows._count._all };
  },
};

/**
 * ค่าใช้จ่ายที่ระบุธุรกิจไว้ (ใบเบิกจ่าย · เงินทดรอง · ใบขอซื้อ) ของช่วง [from, to]
 *
 * เกณฑ์วันที่และยอดเหมือน lib/financial.js ทุกประการ — ใบเบิกนับเมื่อจ่าย เงินทดรองนับ
 * เมื่อโอน (ใช้ยอดใช้จริงถ้าเคลียร์แล้ว) ใบขอซื้อนับเมื่อสั่งซื้อ/โอนเงิน · ผลรวมของทุกสาย +
 * ออฟฟิศ + ยังไม่ระบุ จึงเท่ากับค่าใช้จ่ายสามหมวดนี้ในหน้าภาพรวมการเงินเสมอ
 *
 * @returns {Promise<{byLine: Map<string, number>, office: number, unassigned: number}>}
 */
export async function allocatedCosts({ companyIds, from, to }) {
  const where = scopeOfCompanies(companyIds);
  const [claims, advances, purchases] = await Promise.all([
    prisma.expenseClaim.groupBy({
      by: ['businessLine'],
      where: { ...where, ...EXCLUDE_REIMBURSEMENT, status: 'paid', paidAt: { gte: from, lte: to } },
      _sum: { amount: true },
    }),
    prisma.cashAdvance.findMany({
      where: { ...where, paidAt: { gte: from, lte: to }, status: { notIn: ['rejected', 'cancelled'] } },
      select: { businessLine: true, status: true, requestedAmount: true, spentAmount: true },
    }),
    prisma.purchaseRequest.groupBy({
      by: ['businessLine'],
      where: { ...where, ...purchaseSpentWhere({ gte: from, lte: to }) },
      _sum: { totalAmount: true },
    }),
  ]);

  const totals = new Map();
  const add = (key, amount) => totals.set(key ?? null, (totals.get(key ?? null) ?? 0) + Number(amount ?? 0));
  for (const c of claims) add(c.businessLine, c._sum.amount);
  for (const a of advances) add(a.businessLine, a.status === 'completed' ? a.spentAmount : a.requestedAmount);
  for (const p of purchases) add(p.businessLine, p._sum.totalAmount);

  const office = totals.get(OFFICE) ?? 0;
  const unassigned = totals.get(null) ?? 0;
  totals.delete(OFFICE);
  totals.delete(null);
  return { byLine: totals, office, unassigned };
}

/** ธุรกิจที่เก็บงานในตาราง business_jobs ของระบบนี้เอง (เช่น เอเจนซี่การตลาด) */
async function internalCounter({ lineId, from, to }) {
  const jobs = await prisma.businessJob.findMany({
    where: { businessLineId: lineId, deletedAt: null, status: { not: 'cancelled' }, startAt: { gte: from, lte: to } },
    select: { amount: true, cost: true },
  });
  const revenue = jobs.reduce((s, j) => s + Number(j.amount ?? 0), 0);
  const hasCost = jobs.some((j) => j.cost != null);
  return {
    revenue,
    cost: hasCost ? jobs.reduce((s, j) => s + Number(j.cost ?? 0), 0) : null,
    jobs: jobs.length,
  };
}

/**
 * รายรับ–ต้นทุนของทุกสายธุรกิจที่เปิดใช้งาน
 *
 * ธุรกิจหนึ่งพังไม่ทำให้ทั้งการ์ดหาย — ตัวที่นับไม่ได้จะถูกทำเครื่องหมายไว้แล้วแสดง
 * ต่อไปพร้อมเหตุผล เพราะภาพรวมที่หายทั้งใบเพราะธุรกิจเดียวมีปัญหาคือสิ่งที่แย่กว่า
 *
 * @param {{companyIds?: string|string[], from: Date, to: Date}} options
 */
export async function businessFinancials({ companyIds, from, to }) {
  const [lines, allocated] = await Promise.all([
    listBusinessLines(companyIds),
    allocatedCosts({ companyIds, from, to }).catch((err) => {
      console.warn('[business] อ่านค่าใช้จ่ายที่ระบุธุรกิจไม่สำเร็จ:', err?.message);
      return { byLine: new Map(), office: 0, unassigned: 0 };
    }),
  ]);

  const rows = await Promise.all(
    lines.map(async (line) => {
      try {
        const counter = COUNTERS[line.adapter];
        const figures = withAllocated(
          counter ? await counter({ companyIds, from, to }) : await internalCounter({ lineId: line.id, from, to }),
          allocated.byLine.get(line.slug) ?? 0
        );

        return {
          slug: line.slug,
          name: shortName(line.name),
          colorHex: line.colorHex,
          icon: line.icon,
          href: line.config?.href ?? null,
          ...figures,
          profit: figures.cost == null ? null : figures.revenue - figures.cost,
          margin:
            figures.cost == null || figures.revenue <= 0
              ? null
              : Math.round(((figures.revenue - figures.cost) / figures.revenue) * 1000) / 10,
        };
      } catch (err) {
        console.warn(`[business] นับรายรับ–ต้นทุนของ ${line.slug} ไม่สำเร็จ:`, err?.message);
        return {
          slug: line.slug,
          name: shortName(line.name),
          colorHex: line.colorHex,
          icon: line.icon,
          href: line.config?.href ?? null,
          revenue: 0,
          cost: null,
          profit: null,
          margin: null,
          jobs: 0,
          error: 'อ่านข้อมูลไม่สำเร็จ',
        };
      }
    })
  );

  const totals = rows.reduce(
    (acc, r) => ({
      revenue: acc.revenue + r.revenue,
      // รวมเฉพาะธุรกิจที่มีต้นทุนจริง — บวก null เป็น 0 จะทำให้กำไรรวมสูงเกินจริง
      cost: acc.cost + (r.cost ?? 0),
      jobs: acc.jobs + r.jobs,
      costComplete: acc.costComplete && r.cost != null,
    }),
    { revenue: 0, cost: 0, jobs: 0, costComplete: true }
  );

  return {
    rows: rows.sort((a, b) => b.revenue - a.revenue),
    totals: { ...totals, profit: totals.revenue - totals.cost },
    /**
     * ค่าใช้จ่ายที่ไม่ได้เป็นของสายใด — ไม่ปันลงสายธุรกิจ (ไม่มีเกณฑ์ปันที่ตกลงกันไว้)
     * แสดงแยกให้เห็นว่ากำไรรวมของทุกสายยังต้องหักก้อนนี้ก่อนเป็นกำไรของบริษัท
     */
    overhead: {
      office: Math.round(allocated.office * 100) / 100,
      unassigned: Math.round(allocated.unassigned * 100) / 100,
    },
  };
}

/**
 * ตัวเลขรายเดือนของสายธุรกิจเดียว — มุมมอง "เลือกธุรกิจแยก" ของหน้าวิเคราะห์
 *
 * ใช้ตัวนับตัวเดียวกับ businessFinancials ทีละเดือน ตัวเลขรวมของทุกเดือนจึงเท่ากับ
 * ยอดของช่วงที่หน้าอื่นแสดงเสมอ
 *
 * @param {{line: object, companyIds?: string|string[], periods: Array<{key, fullLabel, start, end}>}} options
 */
export async function businessLineTrend({ line, companyIds, periods }) {
  const counter = COUNTERS[line.adapter];
  return Promise.all(
    periods.map(async (p) => {
      const to = new Date(p.end.getTime() - 1);
      const [own, allocated] = await Promise.all([
        counter ? counter({ companyIds, from: p.start, to }) : internalCounter({ lineId: line.id, from: p.start, to }),
        allocatedCosts({ companyIds, from: p.start, to }),
      ]);
      const figures = withAllocated(own, allocated.byLine.get(line.slug) ?? 0);
      return {
        key: p.key,
        label: p.fullLabel,
        revenue: Math.round(figures.revenue * 100) / 100,
        cost: figures.cost == null ? null : Math.round(figures.cost * 100) / 100,
        profit: figures.cost == null ? null : Math.round((figures.revenue - figures.cost) * 100) / 100,
        jobs: figures.jobs,
      };
    })
  );
}

/**
 * รวมค่าใช้จ่ายที่เบิกในนามสายธุรกิจเข้ากับต้นทุนที่โมดูลเก็บเอง
 *
 * สายที่โมดูลไม่ได้เก็บต้นทุน (cost = null เช่นสถานที่ให้เช่า) แต่มีใบเบิกในนามสายนั้น
 * จะได้ต้นทุนเท่ากับยอดเบิก — ยังไม่ครบ 100% แต่ดีกว่าขึ้นว่า "ไม่มีต้นทุน" ทั้งที่มีจริง
 */
function withAllocated(figures, allocated) {
  const extra = Math.round(Number(allocated ?? 0) * 100) / 100;
  if (!extra) return { ...figures, directCost: figures.cost, allocatedCost: 0 };
  return {
    ...figures,
    directCost: figures.cost,
    allocatedCost: extra,
    cost: (figures.cost ?? 0) + extra,
  };
}

/** "หม้อโปรด (ขายอาหารปิ่นโตออนไลน์)" -> "หม้อโปรด" */
function shortName(name) {
  return String(name).replace(/\s*\(.*\)\s*$/, '').trim();
}
