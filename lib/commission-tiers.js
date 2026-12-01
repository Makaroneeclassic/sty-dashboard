/**
 * ค่าคอมพนักงานแบบขั้นบันไดตามจำนวนงานต่อเดือน (ใช้ได้ทั้งเบราว์เซอร์และเซิร์ฟเวอร์)
 *
 *   [{ from: 1, percent: 0 }, { from: 4, percent: 2 }, { from: 7, percent: 3 }, { from: 11, percent: 5 }]
 *   = งานที่ 1–3 ไม่ได้ค่าคอม · งานที่ 4–6 ได้ 2% · 7–10 ได้ 3% · ตั้งแต่งานที่ 11 ได้ 5% (สูงสุด)
 *
 * คิดทีละงานตามลำดับในเดือน (ขั้นบันไดแบบสะสม) — งานที่ 4 ได้ 2% ส่วนสามงานแรกยังเป็น 0%
 * ไม่ย้อนไปปรับงานก่อนหน้า · "งาน" = เอกสารที่ลูกค้าชำระครบ นับตามเดือนของวันชำระ (เวลาไทย)
 * ห้าม import prisma
 */

/** ทำความสะอาดค่าที่บันทึกไว้ → เรียงตาม from · from ไม่ซ้ำ · ผิดรูปแบบ = [] */
export function normaliseTiers(raw) {
  if (!Array.isArray(raw)) return [];
  const byFrom = new Map();
  for (const t of raw) {
    const from = Math.floor(Number(t?.from));
    const percent = Number(t?.percent);
    if (!Number.isFinite(from) || from < 1 || from > 10_000) continue;
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) continue;
    byFrom.set(from, Math.round(percent * 100) / 100);
  }
  const tiers = [...byFrom.entries()].sort((a, b) => a[0] - b[0]).map(([from, percent]) => ({ from, percent }));
  // งานก่อนขั้นแรก (เช่นขั้นแรกเริ่มที่งานที่ 4) = 0% — เติมให้ชัดเพื่อให้อ่านตารางง่าย
  if (tiers.length && tiers[0].from > 1) tiers.unshift({ from: 1, percent: 0 });
  return tiers;
}

/** % ของงานลำดับที่ n ในเดือน */
export function tierPercent(tiers, n) {
  let percent = 0;
  for (const t of tiers) if (n >= t.from) percent = t.percent;
  return percent;
}

export function maxTierPercent(tiers) {
  return tiers.reduce((m, t) => Math.max(m, t.percent), 0);
}

/** ข้อความสั้น: "งาน 1–3: 0% · 4–6: 2% · 11+: 5%" */
export function describeTiers(tiers) {
  return tiers
    .map((t, i) => {
      const next = tiers[i + 1];
      const range = next ? (next.from - 1 === t.from ? `${t.from}` : `${t.from}–${next.from - 1}`) : `${t.from}+`;
      return `${i === 0 ? 'งาน ' : ''}${range}: ${t.percent}%`;
    })
    .join(' · ');
}

/** เซลคนนี้คิดค่าคอมแบบขั้นบันไดไหม — เฉพาะพนักงานที่ไม่ได้ตั้งเรทเฉพาะตัว */
export function agentTiers(agent, company = agent?.company) {
  if (!agent || agent.type !== 'internal' || agent.ratePercent != null) return null;
  const tiers = normaliseTiers(company?.commissionInternalTiers);
  return tiers.length ? tiers : null;
}

// ---------------------------------------------------------------------------
// เซลภายนอก: สองแบบของงาน เลือกรายงาน
// ---------------------------------------------------------------------------

/**
 * referral = เซลส่งงาน/ลูกค้ามาให้ แล้วบริษัทเจรจาปิดเอง (ตั้งต้น 10%)
 * closed   = เซลเจรจาปิดราคามาให้เรียบร้อย (ตั้งต้น 15%)
 * เซลคนเดียวกันเป็นได้ทั้งสองแบบ — บริษัทเลือกให้ตอนผูกเซลกับใบ หรือก่อนกดบันทึกจ่าย
 */
export const EXTERNAL_MODES = {
  referral: { label: 'ส่งงานให้บริษัทปิดเอง', short: 'ส่งงาน' },
  closed: { label: 'เซลปิดราคามาเอง', short: 'ปิดเอง' },
};
export const DEFAULT_EXTERNAL_MODE = 'referral';

export function normaliseMode(agent, mode) {
  if (agent?.type !== 'external') return null;
  return EXTERNAL_MODES[mode] ? mode : DEFAULT_EXTERNAL_MODE;
}

/** % ของเซลภายนอกตามแบบของงาน — เรทเฉพาะตัวชนะมาตรฐานของบริษัท */
export function externalModeRate(agent, mode, company = agent?.company) {
  if (normaliseMode(agent, mode) === 'closed') {
    if (agent.closedRatePercent != null) return Number(agent.closedRatePercent);
    return company?.commissionExternalClosedPercent != null ? Number(company.commissionExternalClosedPercent) : 15;
  }
  if (agent.ratePercent != null) return Number(agent.ratePercent);
  return company?.commissionExternalPercent != null ? Number(company.commissionExternalPercent) : 10;
}

/**
 * % อัตราเดียวของเซล (null = คิดตามขั้นบันได)
 * เซลภายนอกส่ง `mode` มาด้วย (ไม่ส่ง = แบบส่งงานให้บริษัทปิดเอง)
 */
export function flatAgentRate(agent, company = agent?.company, mode) {
  if (!agent) return 0;
  if (agent.type === 'external') return externalModeRate(agent, mode, company);
  if (agent.ratePercent != null) return Number(agent.ratePercent);
  if (agentTiers(agent, company)) return null;
  if (!company) return 0;
  return Number(company.commissionInternalPercent) || 0;
}

/**
 * % ที่ใช้ตั้งราคา (เครื่องคำนวณฟิล์ม) — ขั้นบันไดยังไม่รู้ว่างานนี้จะเป็นงานที่เท่าไรของเดือน
 * จึงใช้ขั้นสูงสุด ราคาที่ได้คุ้มค่าคอมทุกกรณี
 */
export function pricingAgentRate(agent, company = agent?.company) {
  const tiers = agentTiers(agent, company);
  if (tiers) return maxTierPercent(tiers);
  // เซลภายนอกยังไม่รู้ว่างานนี้จะเป็นแบบไหน — ตั้งราคาเผื่อแบบที่เรทสูงกว่า
  if (agent?.type === 'external') return Math.max(externalModeRate(agent, 'referral', company), externalModeRate(agent, 'closed', company));
  return flatAgentRate(agent, company);
}

/** ป้ายเรทของเซลบนหน้าจอ */
export function agentRateLabel(agent, company = agent?.company) {
  if (agent?.type === 'external') {
    return `ส่งงาน ${externalModeRate(agent, 'referral', company)}% / ปิดเอง ${externalModeRate(agent, 'closed', company)}%`;
  }
  const tiers = agentTiers(agent, company);
  return tiers ? `ขั้นบันได (สูงสุด ${maxTierPercent(tiers)}%)` : `${flatAgentRate(agent, company)}%`;
}
