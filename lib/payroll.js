/**
 * ค่าล่วงเวลาและเงินเดือน — ตรรกะทั้งหมดอยู่ที่นี่ที่เดียว
 *
 * รอบเงินเดือนตัดยอดวันที่ 25 ของทุกเดือน (ตั้งค่าได้ต่อบริษัท):
 *
 *   ทำ OT 1–25 ส.ค. 2569  ->  รอบ "2026-08"  (จ่ายสิ้นเดือน ส.ค.)
 *   ทำ OT 26–31 ส.ค. 2569 ->  รอบ "2026-09"  (preroll ยกไปรอบหน้า)
 *
 * ทั้งฟอร์มฝั่งเบราว์เซอร์และ API เรียกฟังก์ชันชุดเดียวกัน ตัวเลขที่พนักงานเห็น
 * ตอนกรอกจึงตรงกับที่ระบบบันทึกและตรงกับที่ขึ้นในสลิปเสมอ
 *
 * ข้อจำกัดที่ตั้งใจ: ระบบไม่คำนวณภาษีหัก ณ ที่จ่าย (ภ.ง.ด.1) ให้อัตโนมัติ
 * เพราะต้องใช้ค่าลดหย่อนรายบุคคลที่ระบบยังไม่เก็บ — ช่องภาษีจึงเป็นการกรอกเอง
 */

// นามสกุลไฟล์เขียนเต็มเพื่อให้ scripts/seed.mjs ที่รันด้วย Node ตรง ๆ import ได้
import { toISODate, MONTHS_TH } from './thai.js';

export const DEFAULT_CUTOFF_DAY = 25;

/** ตัวคูณตาม พ.ร.บ. คุ้มครองแรงงาน (ปรับได้ต่อบริษัท) */
export const OVERTIME_KINDS = [
  {
    key: 'workday_ot',
    labelTh: 'OT วันทำงานปกติ',
    hint: 'ทำเกินเวลางานในวันทำงาน — 1.5 เท่าของค่าจ้างรายชั่วโมง',
    defaultMultiplier: 1.5,
  },
  {
    key: 'holiday_work',
    labelTh: 'ทำงานในวันหยุด',
    hint: 'ลูกจ้างรายเดือนได้ค่าจ้างวันหยุดอยู่แล้ว — จ่ายเพิ่ม 1 เท่า',
    defaultMultiplier: 1,
  },
  {
    key: 'holiday_ot',
    labelTh: 'OT ในวันหยุด',
    hint: 'ทำเกินเวลางานปกติในวันหยุด — 3 เท่าของค่าจ้างรายชั่วโมง',
    defaultMultiplier: 3,
  },
  {
    key: 'driving',
    labelTh: 'OT ปฏิบัติงานขับรถ',
    hint: 'คิดตามเรท OT ขับรถต่อชั่วโมงของพนักงาน — ไม่คิดจากเงินเดือนและไม่คูณตัวคูณวันหยุด',
    defaultMultiplier: 1,
  },
  {
    key: 'custom',
    labelTh: 'กำหนดเอง',
    hint: 'ใช้เมื่อมีข้อตกลงเฉพาะกับพนักงาน',
    defaultMultiplier: 1,
  },
];

export const OVERTIME_STATUS_LABEL = {
  pending: 'รอแอดมินยืนยัน',
  approved: 'ยืนยันแล้ว',
  rejected: 'ไม่อนุมัติ',
  cancelled: 'ยกเลิก',
  paid: 'จ่ายแล้ว',
};

export const PAYROLL_STATUS_LABEL = {
  open: 'รอบเปิด',
  locked: 'ปิดรอบแล้ว',
  paid: 'จ่ายแล้ว',
  cancelled: 'ยกเลิก',
};

// -----------------------------------------------------------------------------
// รอบเงินเดือน
// -----------------------------------------------------------------------------

/**
 * รอบเงินเดือนที่วันทำงานวันหนึ่งจะถูกนำไปคิด
 *
 * @param {Date|string} workDate
 * @param {number} cutoffDay วันตัดรอบ (ค่าเริ่มต้น 25)
 * @returns {{period: string, isPreroll: boolean, periodStart: Date, periodEnd: Date, label: string}}
 */
export function resolvePayrollPeriod(workDate, cutoffDay = DEFAULT_CUTOFF_DAY) {
  const d = workDate instanceof Date ? new Date(workDate) : new Date(workDate);
  d.setHours(0, 0, 0, 0);

  const day = d.getDate();
  const isPreroll = day > cutoffDay;

  // เลยวันตัดรอบ -> ยกไปรอบเดือนถัดไป
  const target = new Date(d.getFullYear(), d.getMonth() + (isPreroll ? 1 : 0), 1);
  const year = target.getFullYear();
  const month = target.getMonth(); // 0-indexed

  return {
    period: `${year}-${String(month + 1).padStart(2, '0')}`,
    isPreroll,
    ...periodBounds(year, month, cutoffDay),
    label: `${MONTHS_TH[month]} ${year + 543}`,
  };
}

/**
 * ช่วงวันที่ที่รอบหนึ่งครอบคลุม: 26 ของเดือนก่อน ถึง 25 ของเดือนนี้
 * @param {number} year
 * @param {number} month 0-indexed
 */
export function periodBounds(year, month, cutoffDay = DEFAULT_CUTOFF_DAY) {
  const periodStart = new Date(year, month - 1, cutoffDay + 1);
  const periodEnd = new Date(year, month, cutoffDay);
  periodStart.setHours(0, 0, 0, 0);
  periodEnd.setHours(23, 59, 59, 999);
  return { periodStart, periodEnd };
}

/** "2026-08" -> { year, month, label } */
export function parsePeriod(period) {
  const [y, m] = String(period).split('-').map(Number);
  if (!y || !m) return null;
  return { year: y, month: m - 1, label: `${MONTHS_TH[m - 1]} ${y + 543}` };
}

export function formatPeriodTh(period) {
  return parsePeriod(period)?.label ?? period;
}

/** รอบปัจจุบันตามวันนี้ */
export function currentPeriod(cutoffDay = DEFAULT_CUTOFF_DAY) {
  return resolvePayrollPeriod(new Date(), cutoffDay).period;
}

/** รอบย้อนหลัง/ล่วงหน้า N เดือน สำหรับ dropdown เลือกรอบ */
export function periodOptions({ count = 12, cutoffDay = DEFAULT_CUTOFF_DAY } = {}) {
  const base = parsePeriod(currentPeriod(cutoffDay));
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const d = new Date(base.year, base.month - i, 1);
    const period = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    out.push({ period, label: formatPeriodTh(period) });
  }
  return out;
}

// -----------------------------------------------------------------------------
// ค่าล่วงเวลา
// -----------------------------------------------------------------------------

/**
 * ค่าจ้างรายชั่วโมง = เงินเดือน ÷ จำนวนวันทำงานต่อเดือน ÷ ชั่วโมงทำงานต่อวัน
 * ค่าเริ่มต้น 30 วัน × 8 ชั่วโมง ตามที่ใช้กันทั่วไปกับลูกจ้างรายเดือน
 */
export function hourlyRateOf(baseSalary, { workDaysPerMonth = 30, workHoursPerDay = 8 } = {}) {
  const salary = Number(baseSalary ?? 0);
  const days = Number(workDaysPerMonth) || 30;
  const hours = Number(workHoursPerDay) || 8;
  if (salary <= 0) return 0;
  return round2(salary / days / hours);
}

/**
 * ชั่วโมงสุทธิระหว่างเวลาเริ่ม–เลิก หักเวลาพัก รองรับข้ามเที่ยงคืน
 *
 * @param {string} start "18:00"
 * @param {string} end   "01:30"
 * @param {number} breakMinutes
 * @returns {number} ชั่วโมงทศนิยม ปัดลงเป็นขั้น 0.25 (15 นาที)
 */
export function calcHours(start, end, breakMinutes = 0) {
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s == null || e == null) return 0;

  // เลิกงานเลยเที่ยงคืน — บวกไปอีกวัน
  let span = e - s;
  if (span <= 0) span += 24 * 60;

  const net = span - Math.max(0, Number(breakMinutes) || 0);
  if (net <= 0) return 0;

  // ปัดลงเป็นขั้น 15 นาที เพื่อไม่ให้เกิดเศษวินาทีที่อธิบายไม่ได้ในสลิป
  return Math.floor((net / 60) * 4) / 4;
}

function toMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** ตัวคูณของบริษัทสำหรับ OT แต่ละชนิด */
export function multiplierFor(kind, company, customMultiplier) {
  if (kind === 'custom') return Number(customMultiplier ?? 1) || 1;
  const map = {
    workday_ot: company?.otMultiplierWorkday ?? 1.5,
    holiday_work: company?.otMultiplierHolidayWork ?? 1,
    holiday_ot: company?.otMultiplierHolidayOt ?? 3,
    driving: 1,
  };
  return Number(map[kind] ?? 1);
}

/**
 * คำนวณใบเบิก OT หนึ่งใบแบบครบ — ใช้ทั้งฝั่งฟอร์มและฝั่ง API
 *
 * @returns {{hours, multiplier, hourlyRate, amount, period, isPreroll, periodLabel}}
 */
/**
 * เบี้ยเลี้ยงของใบเบิกหนึ่งใบ
 *
 * แยกออกมาเป็นฟังก์ชันของตัวเองแทนที่จะคูณตรง ๆ ในโค้ด เพื่อให้ฝั่งหน้าจอ (ที่โชว์
 * ยอดตอนกรอก) กับฝั่ง API (ที่บันทึกจริง) ใช้สูตรเดียวกัน — ตัวเลขที่ผู้ใช้เห็นตอนกด
 * ส่งจึงตรงกับที่ถูกบันทึกเสมอ
 *
 * ปัดเป็นทศนิยมสองตำแหน่ง เพราะเบี้ยเลี้ยงครึ่งวันของอัตราคี่ ๆ (เช่น 250/วัน) ได้
 * เศษสตางค์ที่ต้องปัดก่อนเข้าสลิป ไม่งั้นยอดรวมในสลิปกับผลบวกของแต่ละใบไม่ตรงกัน
 */
export function computeAllowance({ days = 0, rate = 0 } = {}) {
  const d = Number(days) || 0;
  const r = Number(rate) || 0;
  if (d <= 0 || r <= 0) return { days: Math.max(0, d), rate: Math.max(0, r), amount: 0 };
  return { days: d, rate: r, amount: Math.round((d * r + Number.EPSILON) * 100) / 100 };
}

/**
 * พนักงานคนนี้ใช้เรท OT พิเศษอยู่ไหม
 *
 * รับ employee ทั้งก้อน เพื่อให้ฝั่งหน้าจอกับฝั่ง API ตัดสินด้วยเงื่อนไขเดียวกัน
 * — เปิดสวิตช์ไว้แต่ยังไม่ใส่ราคา ถือว่ายังไม่ใช้ ไม่งั้นค่า OT จะกลายเป็นศูนย์เงียบ ๆ
 */
export function flatOtRateOf(employee) {
  if (!employee?.otFlatEnabled) return 0;
  const rate = Number(employee.otFlatRate ?? 0);
  return rate > 0 ? rate : 0;
}

export function computeOvertime({
  workDate,
  startTime,
  endTime,
  breakMinutes = 0,
  kind = 'workday_ot',
  customMultiplier,
  baseSalary,
  employee,
  company,
}) {
  const cutoffDay = Number(company?.payrollCutoffDay ?? DEFAULT_CUTOFF_DAY);
  const hours = calcHours(startTime, endTime, breakMinutes);

  /**
   * เรทพิเศษใช้เฉพาะ OT ช่วงปฏิบัติงานขับรถ (kind = driving) และไม่คูณตัวคูณวันหยุด
   * — ตัวเลขที่ตกลงกันคือ "ขับรถได้เท่านี้ต่อชั่วโมง" อยู่แล้ว (OT 3 ชม. × 100 = 300 เสมอ)
   *
   * เดิมคนที่เปิดเรทพิเศษได้เรทนี้กับ OT ทุกใบ แต่คนขับรถก็ทำ OT งานอื่นในออฟฟิศด้วย
   * งานพวกนั้นต้องคิดจากเงินเดือนตามกฎหมายเหมือนพนักงานคนอื่น ผู้ยื่นจึงต้องเลือกเอง
   * ว่าใบนี้เป็น OT ขับรถหรือ OT ทั่วไป
   */
  const flatRate = flatOtRateOf(employee);
  const useFlat = kind === 'driving';

  const multiplier = useFlat ? 1 : multiplierFor(kind, company, customMultiplier);
  const hourlyRate = useFlat
    ? flatRate
    : hourlyRateOf(baseSalary, {
        workDaysPerMonth: company?.workDaysPerMonth,
        workHoursPerDay: company?.workHoursPerDay,
      });
  const amount = round2(hours * multiplier * hourlyRate);
  const period = resolvePayrollPeriod(workDate, cutoffDay);

  return {
    hours,
    multiplier,
    hourlyRate,
    isFlatRate: useFlat,
    amount,
    period: period.period,
    periodLabel: period.label,
    isPreroll: period.isPreroll,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    cutoffDay,
  };
}

/**
 * คิดยอดใหม่ตอนผู้ตรวจแก้ใบ OT ก่อนยืนยัน
 *
 * ใช้สูตรเดียวกับตอนยื่นทุกประการ แล้วเปิดให้กำหนดชั่วโมงทับได้อีกชั้น เพราะ
 * "ช่วงเวลาที่อยู่" กับ "ชั่วโมงที่ตกลงจ่าย" ไม่ใช่เรื่องเดียวกันเสมอไป — อยู่ถึง
 * สามทุ่มครึ่งแต่ตกลงกันไว้สามชั่วโมงเป็นเรื่องปกติ ถ้าบังคับให้ตรงกัน ผู้ตรวจ
 * จะไปปลอมเวลาเลิกงานให้ได้ชั่วโมงที่ต้องการแทน แล้วเวลาที่บันทึกไว้ก็ใช้อ้างอิง
 * อะไรไม่ได้อีกเลย
 *
 * @param {number|null|undefined} hoursOverride ชั่วโมงที่ผู้ตรวจกำหนดเอง
 */
export function reviseOvertime({ hoursOverride, ...input }) {
  const computed = computeOvertime(input);
  const override = Number(hoursOverride);
  const useOverride = hoursOverride != null && hoursOverride !== '' && Number.isFinite(override) && override >= 0;
  const hours = useOverride ? round2(override) : computed.hours;

  return {
    ...computed,
    hours,
    amount: round2(hours * computed.multiplier * computed.hourlyRate),
    /** ชั่วโมงที่คิดได้จากเวลาเริ่ม–เลิก ก่อนถูกกำหนดทับ — ใช้เตือนบนหน้าจอ */
    hoursFromTime: computed.hours,
    hoursOverridden: useOverride && round2(override) !== computed.hours,
  };
}

// -----------------------------------------------------------------------------
// สลิปเงินเดือน
// -----------------------------------------------------------------------------

/**
 * เพดานฐานค่าจ้างประกันสังคม มาตรา 33 ตามกฎกระทรวงที่ทยอยปรับเป็นช่วง
 *
 *   ก่อน 2569        15,000  (หักสูงสุด 750)
 *   2569–2571        17,500  (หักสูงสุด 875)
 *   2572–2574        20,000  (หักสูงสุด 1,000)
 *   2575 เป็นต้นไป   23,000  (หักสูงสุด 1,150)
 *
 * ผูกกับเดือนของรอบ ไม่ใช่วันที่วันนี้ — คิดรอบย้อนหลังต้องได้เพดานของเดือนนั้น
 */
const SSO_LEGACY_MAX = 15000;
const SSO_CEILING_STEPS = [
  { from: '2032-01', max: 23000 },
  { from: '2029-01', max: 20000 },
  { from: '2026-01', max: 17500 },
];

/** เพดานฐานค่าจ้างตามกฎหมายของเดือน "YYYY-MM" (ไม่ส่งมา = เดือนปัจจุบัน) */
export function legalSsoMax(period) {
  const ym = /^\d{4}-\d{2}/.test(period ?? '') ? period.slice(0, 7) : new Date().toISOString().slice(0, 7);
  return SSO_CEILING_STEPS.find((step) => ym >= step.from)?.max ?? SSO_LEGACY_MAX;
}

/**
 * เพดานที่จะตรึงให้รอบใหม่ — ค่าของบริษัทต่ำกว่ากฎหมายไม่ได้
 *
 * บริษัทเดิมทุกแห่งเก็บ 15,000 ไว้ (ค่าตั้งต้นของคอลัมน์) ซึ่งเป็นแค่เพดานเก่า
 * ไม่ใช่การตั้งใจหักน้อยกว่ากฎหมาย ถ้าคัดลอกตรง ๆ สลิปตั้งแต่ปี 2569 จะหักขาด 125 บาท/คน
 */
export function ssoMaxForPeriod(period, companyMax) {
  const legal = legalSsoMax(period);
  const own = Number(companyMax);
  return Number.isFinite(own) && own > legal ? own : legal;
}

/** ค่าตั้งต้นตามกฎหมายปัจจุบัน — ใช้เมื่อไม่มีการตั้งค่าใด ๆ ส่งมา */
export const SSO_DEFAULTS = { enabled: true, rate: 5, min: 1650, max: legalSsoMax() };

/**
 * เกณฑ์ประกันสังคมที่จะใช้ เรียงตามลำดับความเฉพาะเจาะจง
 *
 *   พนักงาน (ยกเว้นรายคน)  ->  รอบเงินเดือน  ->  บริษัท  ->  ค่าตามกฎหมาย
 *
 * รอบมาก่อนบริษัทเพราะรัฐบาลปรับอัตราเป็นช่วง ๆ (เช่น ลดเหลือ 1–3% ช่วงโควิด)
 * ค่าที่ใช้จริงต้องถูกตรึงไว้กับรอบ ไม่งั้นแก้ค่าวันนี้แล้วตัวเลขในสลิปของรอบที่
 * จ่ายไปแล้วเปลี่ยนตาม ซึ่งกระทบยอดกับบัญชีไม่ได้
 *
 * ส่วนการยกเว้นรายคนอยู่บนสุดเพราะเป็นข้อเท็จจริงของตัวคน ไม่ใช่นโยบายของรอบ —
 * คนที่ไม่ได้อยู่ในระบบประกันสังคมก็ไม่ได้อยู่ ไม่ว่าบริษัทจะตั้งอัตราไว้เท่าไร
 */
export function ssoConfigOf({ period, company, employee } = {}) {
  const pick = (key, fallbackKey = key) => {
    if (period?.[key] != null) return period[key];
    if (company?.[fallbackKey] != null) return company[fallbackKey];
    return null;
  };

  if (employee?.socialSecurityExempt) return { ...SSO_DEFAULTS, enabled: false, exempt: true };

  const enabled = pick('socialSecurityEnabled');
  return {
    enabled: enabled == null ? SSO_DEFAULTS.enabled : Boolean(enabled),
    rate: Number(pick('socialSecurityRate') ?? SSO_DEFAULTS.rate),
    min: Number(pick('socialSecurityMin') ?? SSO_DEFAULTS.min),
    max: Number(pick('socialSecurityMax') ?? legalSsoMax(period?.period)),
  };
}

/**
 * ประกันสังคมตามอัตราที่กำหนด จำกัดฐานล่าง–บน
 * (ค่าปกติปี 2569: 5% ของฐาน 1,650–17,500 = ต่ำสุด 83 สูงสุด 875)
 * ปัดเศษเป็นจำนวนเต็มบาทตามที่สำนักงานประกันสังคมใช้
 *
 * ค่าจ้างต่ำกว่าฐานขั้นต่ำยังต้องหัก โดยคิดจากฐานขั้นต่ำ — เดิมคืน 0 ทำให้
 * ลูกจ้างรายได้น้อยหลุดจากการนำส่งทั้งที่ยังเป็นผู้ประกันตน
 *
 * @param {number} grossSalary
 * @param {object} config ผลจาก ssoConfigOf() หรือ object ของบริษัท/รอบ
 */
export function socialSecurityOf(grossSalary, config) {
  const c = config?.rate != null && config?.enabled != null ? config : ssoConfigOf({ company: config });
  if (!c.enabled) return 0;

  const wage = Number(grossSalary ?? 0);
  if (!(wage > 0)) return 0;
  const base = Math.min(Math.max(wage, c.min), c.max);
  return Math.round((base * c.rate) / 100);
}

/** ตรวจเกณฑ์ประกันสังคมก่อนบันทึก คืนข้อความผิดพลาดข้อแรก หรือ null ถ้าผ่าน */
export function validateSsoConfig({ rate, min, max }) {
  const r = Number(rate);
  if (!Number.isFinite(r) || r < 0 || r > 100) return 'อัตราประกันสังคมต้องอยู่ระหว่าง 0–100%';
  const lo = Number(min);
  const hi = Number(max);
  if (!Number.isFinite(lo) || lo < 0) return 'ฐานค่าจ้างขั้นต่ำต้องเป็นตัวเลขไม่ติดลบ';
  if (!Number.isFinite(hi) || hi <= 0) return 'ฐานค่าจ้างสูงสุดต้องมากกว่า 0';
  if (lo > hi) return 'ฐานค่าจ้างขั้นต่ำต้องไม่มากกว่าฐานสูงสุด';
  return null;
}

/**
 * รวมยอดสลิปหนึ่งใบจากส่วนประกอบ
 *
 * @param {{baseSalary, overtimeAmount, lines: Array<{kind, amount}>, withholdingTax,
 *          company, period, employee}} input
 * @param employee ส่งมาด้วยเสมอเมื่อรู้ว่าเป็นสลิปของใคร — ใช้ดูว่าถูกยกเว้นประกันสังคมไหม
 */
export function summarisePayslip({
  baseSalary = 0,
  overtimeAmount = 0,
  lines = [],
  withholdingTax = 0,
  company,
  period,
  employee,
}) {
  const earnings = lines.filter((l) => l.kind === 'earning').reduce((s, l) => s + Number(l.amount || 0), 0);
  const deductions = lines.filter((l) => l.kind === 'deduction').reduce((s, l) => s + Number(l.amount || 0), 0);

  const grossPay = round2(Number(baseSalary) + Number(overtimeAmount) + earnings);
  // ประกันสังคมคิดจากเงินเดือนฐาน ไม่รวม OT ตามหลักเกณฑ์ที่ใช้กันทั่วไป
  const socialSecurity = socialSecurityOf(baseSalary, ssoConfigOf({ period, company, employee }));
  const deductionTotal = round2(socialSecurity + Number(withholdingTax || 0) + deductions);

  return {
    allowanceTotal: round2(earnings),
    otherDeduction: round2(deductions),
    grossPay,
    socialSecurity,
    withholdingTax: round2(Number(withholdingTax || 0)),
    deductionTotal,
    netPay: round2(grossPay - deductionTotal),
  };
}

/**
 * รายการเงินเพิ่ม/เงินหักที่ใช้บ่อย — ใช้เป็นปุ่มลัดในหน้าต่างแก้ไขสลิป
 * คนกรอกส่วนใหญ่พิมพ์ชื่อรายการเดิมซ้ำ ๆ ทุกเดือน การให้เลือกลดทั้งเวลาและคำสะกดที่ไม่ตรงกัน
 */
export const PAYSLIP_PRESETS = {
  earning: [
    { label: 'โบนัส', hint: 'จ่ายตามผลงานหรือตามรอบ' },
    { label: 'ค่าตำแหน่ง', hint: 'ประจำตำแหน่ง' },
    { label: 'ค่าเดินทาง', hint: 'เหมาจ่ายรายเดือน' },
    { label: 'ค่าโทรศัพท์', hint: 'เหมาจ่ายรายเดือน' },
    { label: 'ค่าอาหาร', hint: 'เหมาจ่ายรายเดือน' },
    { label: 'ค่าคอมมิชชั่น', hint: 'ตามยอดขาย' },
    { label: 'เบี้ยขยัน', hint: 'ไม่ขาด ลา มาสาย' },
  ],
  deduction: [
    { label: 'ขาดงาน', hint: 'หักตามจำนวนวัน' },
    { label: 'มาสาย', hint: 'หักตามระเบียบบริษัท' },
    { label: 'ลาเกินสิทธิ์', hint: 'ลาเกินโควตาที่มี' },
    { label: 'เงินกู้/เงินยืม', hint: 'ผ่อนคืนรายเดือน' },
    { label: 'ค่าปรับ', hint: 'ตามระเบียบบริษัท' },
    { label: 'กองทุนสำรองเลี้ยงชีพ', hint: 'ส่วนของลูกจ้าง' },
  ],
};

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/** ข้อความอธิบายว่าใบนี้เข้ารอบไหน ใช้แสดงใต้ช่องเลือกวันที่ */
export function prerollNotice(workDate, cutoffDay = DEFAULT_CUTOFF_DAY) {
  if (!workDate) return null;
  const r = resolvePayrollPeriod(workDate, cutoffDay);
  return r.isPreroll
    ? `วันที่ ${toISODate(workDate)} เลยวันตัดรอบ (${cutoffDay}) — ระบบจะยกไปคิดในรอบ ${r.label}`
    : `จะเข้ารอบเงินเดือน ${r.label}`;
}
