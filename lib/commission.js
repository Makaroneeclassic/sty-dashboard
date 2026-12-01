/**
 * ค่าคอมมิชชั่นของเซล — ใช้ได้กับเอกสารขายทุกสายธุรกิจ
 *
 * กติกา:
 *   - ค่าคอมเกิดเมื่อลูกค้า "ชำระครบ" (status = paid) — งานที่ยังเก็บเงินไม่ได้ไม่จ่ายค่าคอม
 *   - ฐานคือยอดก่อน VAT (grandTotal − vatAmount) ฐานเดียวกับที่รายงานนับเป็นรายได้
 *     (lib/revenue.js) — VAT เป็นเงินของรัฐ ไม่ใช่ยอดขายของเซล
 *   - % ตรึงไว้บนเอกสารตอนผูกเซล (commissionPercent) ไม่มีจึงใช้เรทของเซล แล้วถอยไปเรท
 *     มาตรฐานของบริษัทตามประเภทเซล
 *   - หนึ่งงานจ่ายครั้งเดียว: นับที่ใบปลายสายของการแปลง (ใบเสนอราคา → ใบแจ้งหนี้ → ใบเสร็จ)
 *     และกันซ้ำด้วย chainRootId — ใบแจ้งหนี้ที่จ่ายค่าคอมไปแล้ว ออกใบเสร็จต่อทีหลังก็ไม่จ่ายอีก
 *
 * ค่าคอมที่ยังไม่ตัดจ่ายไม่มีแถวในฐานข้อมูล — คำนวณสดทุกครั้ง (pendingCommissions)
 * แถว SalesCommission เกิดตอนตัดจ่ายเท่านั้น: พนักงาน = ตอนคำนวณรอบเงินเดือน ·
 * คนนอก = ตอนกด "บันทึกจ่ายแล้ว"
 */

import { prisma } from './db.js';
import { agentTiers, flatAgentRate, normaliseMode, tierPercent } from './commission-tiers.js';

export const AGENT_TYPES = {
  internal: { label: 'เซลภายใน (พนักงาน)', short: 'ภายใน' },
  external: { label: 'เซลภายนอก', short: 'ภายนอก' },
};

/** หัก ณ ที่จ่ายค่านายหน้าของบุคคลภายนอกตามปกติ (ภ.ง.ด.3) */
export const DEFAULT_EXTERNAL_WHT = 3;

/** ชื่อรายการในสลิปเงินเดือน */
export const COMMISSION_LINE_LABEL = 'ค่าคอมมิชชั่น';
export const COMMISSION_SOURCE = 'commission';

const PAYABLE_DOC_TYPES = ['invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice'];

const num = (v) => Number(v ?? 0);
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * เรทอัตราเดียวที่เซลคนนี้ได้ (%) — เรทเฉพาะตัวชนะเรทมาตรฐานของบริษัท
 * คืน null เมื่อเซลคิดแบบขั้นบันได (lib/commission-tiers.js) — % รู้ตอนลูกค้าชำระครบ
 * จากลำดับของงานในเดือน ใบที่ผูกเซลแบบนี้จึงไม่ตรึง % ไว้ (เว้นแต่ตกลงพิเศษรายใบ)
 */
export function agentRate(agent, company, mode) {
  return flatAgentRate(agent, company, mode);
}

/** เดือน "YYYY-MM" ตามเวลาไทย */
const thaiMonth = (d) => new Date(new Date(d).getTime() + 7 * 3600_000).toISOString().slice(0, 7);

/** % หัก ณ ที่จ่ายตอนจ่ายเซลคนนี้ — พนักงานไม่หักแยก (รวมเป็นเงินได้ในสลิป) */
export function agentWithholding(agent) {
  if (!agent || agent.type !== 'external') return 0;
  return agent.withholdingPercent != null ? num(agent.withholdingPercent) : DEFAULT_EXTERNAL_WHT;
}

const AGENT_SELECT = {
  id: true,
  type: true,
  name: true,
  employeeId: true,
  ratePercent: true,
  closedRatePercent: true,
  withholdingPercent: true,
  companyId: true,
  company: {
    select: {
      commissionInternalPercent: true,
      commissionExternalPercent: true,
      commissionExternalClosedPercent: true,
      commissionInternalTiers: true,
    },
  },
  employee: { select: { id: true, companyId: true, employeeCode: true, firstName: true, lastName: true } },
};

const LINK_SELECT = { id: true, convertedFromId: true, salesAgentId: true, commissionPercent: true, commissionMode: true };

/**
 * ค่าคอมที่ถึงกำหนดแต่ยังไม่ตัดจ่าย
 *
 * @param {object}   opts
 * @param {object}   [opts.agentWhere]   กรองเซล เช่น { type: 'internal', employeeId: { in: [...] } }
 * @param {Date}     [opts.until]        นับเฉพาะใบที่ชำระครบไม่เกินเวลานี้ (วันตัดรอบเงินเดือน)
 * @param {string[]} [opts.reopenPayslipIds] สลิปที่กำลังคำนวณใหม่ — ค่าคอมที่เคยตัดเข้าสลิปพวกนี้
 *                   นับเป็นค้างจ่ายอีกครั้ง (รอบที่ยังเปิดอยู่ถูกคิดใหม่ทั้งก้อน)
 * @returns {Promise<Array<{document, agent, chainRootId, baseAmount, ratePercent, amount, withholdingAmount, earnedAt}>>}
 */
export async function pendingCommissions({ agentWhere = {}, until, reopenPayslipIds = [] } = {}, db = prisma) {
  const agents = await db.salesAgent.findMany({ where: agentWhere, select: AGENT_SELECT });
  if (agents.length === 0) return [];
  const agentIds = agents.map((a) => a.id);
  const agentById = new Map(agents.map((a) => [a.id, a]));

  // เซลผูกไว้ที่ใบไหนของสายก็ได้ — ใบเก่าก่อนมีระบบนี้มักผูกไว้ที่ใบเสนอราคาใบแรก
  const hasAgent = { salesAgentId: { in: agentIds } };
  const docs = await db.salesDocument.findMany({
    where: {
      deletedAt: null,
      docType: { in: PAYABLE_DOC_TYPES },
      status: 'paid',
      ...(until ? { paidAt: { lte: until } } : {}),
      convertedTo: { none: { deletedAt: null, status: { not: 'cancelled' } } },
      OR: [hasAgent, { convertedFrom: hasAgent }, { convertedFrom: { convertedFrom: hasAgent } }],
    },
    select: {
      ...LINK_SELECT,
      companyId: true,
      docNumber: true,
      docType: true,
      customerName: true,
      businessLine: true,
      grandTotal: true,
      vatAmount: true,
      paidAt: true,
      issueDate: true,
      convertedFrom: { select: { ...LINK_SELECT, convertedFrom: { select: LINK_SELECT } } },
    },
    orderBy: { paidAt: 'asc' },
  });

  const jobs = [];
  for (const d of docs) {
    // ใบใกล้ปลายสายที่สุดที่ผูกเซลไว้ชนะ — คนแก้เซลที่ใบเสร็จคือการตัดสินใจล่าสุด
    const chain = [d, d.convertedFrom, d.convertedFrom?.convertedFrom].filter(Boolean);
    const owner = chain.find((c) => c.salesAgentId && agentById.has(c.salesAgentId));
    if (!owner) continue;
    jobs.push({ d, owner, agent: agentById.get(owner.salesAgentId), root: chain[chain.length - 1], earnedAt: d.paidAt ?? d.issueDate });
  }

  /**
   * ลำดับของงานในเดือน (สำหรับขั้นบันได) — นับจาก **ทุกงานที่ชำระครบ** ของเซลในเดือนนั้น
   * รวมงานที่ตัดจ่ายไปแล้วและงานที่ได้ 0% ด้วย ไม่ใช่นับเฉพาะแถวค่าคอม — งานขั้น 0% ไม่มี
   * แถวค่าคอม ถ้านับจากแถว งานที่ 4 จะถูกนับเป็นงานแรกทุกครั้งที่คำนวณรอบใหม่
   * งานที่ตกลง % พิเศษรายใบยังนับเป็นหนึ่งงานในลำดับ
   */
  const rank = new Map();
  const groups = new Map();
  for (const j of jobs) {
    if (!agentTiers(j.agent)) continue;
    const key = `${j.agent.id}:${thaiMonth(j.earnedAt)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(j);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => new Date(a.earnedAt) - new Date(b.earnedAt) || String(a.d.id).localeCompare(String(b.d.id)));
    list.forEach((j, i) => rank.set(j.d.id, i + 1));
  }

  const candidates = [];
  for (const { d, owner, agent, root, earnedAt } of jobs) {
    const baseAmount = round2(num(d.grandTotal) - num(d.vatAmount));
    const tiers = agentTiers(agent);
    const jobRank = rank.get(d.id) ?? null;
    // เซลภายนอก: แบบของงานที่บริษัทเลือกไว้บนใบ (ไม่ได้เลือก = ส่งงานให้บริษัทปิดเอง)
    const mode = normaliseMode(agent, owner.commissionMode);
    const ratePercent =
      owner.commissionPercent != null
        ? num(owner.commissionPercent)
        : tiers
          ? tierPercent(tiers, jobRank)
          : num(flatAgentRate(agent, agent.company, mode));
    const amount = round2((baseAmount * ratePercent) / 100);
    if (amount <= 0) continue;

    candidates.push({
      document: d,
      agent,
      chainRootId: root.id,
      baseAmount,
      ratePercent,
      amount,
      withholdingAmount: round2((amount * agentWithholding(agent)) / 100),
      earnedAt,
      // งานที่เท่าไรของเดือน (เฉพาะเซลขั้นบันได) — แสดงบนหน้าค่าคอมให้เซลตรวจเองได้
      tierRank: tiers ? jobRank : null,
      mode,
      // ใบที่ถือการตั้งค่าเซล — ปุ่มเปลี่ยนแบบงานบนหน้าค่าคอมแก้ที่ใบนี้
      ownerDocumentId: owner.id,
    });
  }
  if (candidates.length === 0) return [];

  const settled = await db.salesCommission.findMany({
    where: { chainRootId: { in: candidates.map((c) => c.chainRootId) } },
    select: { chainRootId: true, payslipId: true },
  });
  const reopen = new Set(reopenPayslipIds);
  const taken = new Set(settled.filter((s) => !(s.payslipId && reopen.has(s.payslipId))).map((s) => s.chainRootId));
  return candidates.filter((c) => !taken.has(c.chainRootId));
}

/** รวมค่าคอมรายเซล */
export function groupByAgent(rows) {
  const map = new Map();
  for (const r of rows) {
    const key = r.agent?.id ?? r.agentId;
    const g = map.get(key) ?? { agent: r.agent, docs: 0, baseAmount: 0, amount: 0, withholdingAmount: 0, rows: [] };
    g.docs += 1;
    g.baseAmount = round2(g.baseAmount + num(r.baseAmount));
    g.amount = round2(g.amount + num(r.amount));
    g.withholdingAmount = round2(g.withholdingAmount + num(r.withholdingAmount));
    g.rows.push(r);
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}

/** ข้อความใต้รายการในสลิป — บอกว่ามาจากใบไหน พนักงานตรวจเองได้ */
export function commissionLineLabel(rows) {
  if (rows.length === 1) return `${COMMISSION_LINE_LABEL} ${rows[0].document.docNumber}`;
  return `${COMMISSION_LINE_LABEL} (${rows.length} ใบ)`;
}

/**
 * เซลที่ผู้ใช้คนนี้เห็นได้ ตามขอบเขตของสิทธิ์ commission.view
 *   all  = ทุกบริษัท · own = เซลของบริษัทตัวเอง · self = เฉพาะตัวเอง (พนักงานขาย)
 */
export function agentScope(session, scope) {
  if (scope === 'all') return {};
  if (scope === 'own') return { companyId: session.companyId };
  return { employeeId: session.employeeId ?? '00000000-0000-0000-0000-000000000000' };
}

/** ตรวจค่า % ที่ส่งมา — คืน null เมื่อเว้นว่าง, สตริง = ข้อความผิดพลาด */
export function parsePercent(value, label = 'เรท') {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) return `${label}ต้องอยู่ระหว่าง 0–100%`;
  return Math.round(n * 100) / 100;
}
