/**
 * วิเคราะห์ธุรกิจและการเงินด้วย Gemini — ชั้นข้อมูลของหน้า /insights
 *
 * ต่อจาก lib/ai/analysis.js (วิดีโอ · กำลังคน) ด้วยรูปแบบเดียวกันคือ
 * gather → format → analyse ต่อหนึ่งโดเมน แต่ขอผลเป็น JSON มีโครงสร้าง
 * ไม่ใช่ Markdown ก้อนเดียว เพราะหน้าเว็บต้องจัดกลุ่มข้อเสนอแนะตามหมวด
 * (การดำเนินงาน · การตลาด · การลดต้นทุน · การเงิน) และเรียงตามผลกระทบ
 *
 * หลักสามข้อที่ยึด — สองข้อแรกยกมาจาก analysis.js ข้อสามเป็นของหน้านี้:
 *
 *   1. **ตัวเลขทั้งหมดมาจากฐานข้อมูล ไม่ใช่จากโมเดล** โมเดลได้รับตารางที่คำนวณ
 *      เสร็จแล้วจาก financialOverview/businessFinancials หน้าที่ของมันคือตีความ
 *      ไม่ใช่คิดเลข — ตัวเลขที่ผิดในรายงานผู้บริหารแย่กว่าไม่มีรายงาน
 *
 *   2. **ขอบเขตตามสิทธิ์ผู้เรียก** ใช้ currentCompanyView(session, 'payroll.view')
 *      เหมือนหน้า /financial ทุกตัวเลขจึงแคบตามบริษัทที่เลือกบนแถบบนสุด
 *
 *   3. **`cost: null` ไม่ใช่ `0`** businessFinancials คืน null เมื่อยังไม่ได้บันทึก
 *      ต้นทุน (venue คืน null เสมอ เพราะ VenueBooking ไม่มีคอลัมน์ต้นทุน) ถ้าปล่อย
 *      ให้โมเดลเห็น 0 มันจะรายงานว่า venue เป็นธุรกิจกำไรดีที่สุดในเครือ จึงเขียน
 *      ลงตารางตรง ๆ ว่า "ยังไม่บันทึกต้นทุน" และไม่ส่ง margin ของแถวนั้นไปเลย
 */

// นำเข้าด้วยเส้นทางสัมพัทธ์พร้อมนามสกุล เหมือน lib/financial.js และ lib/business/summary.js
// เพื่อให้สคริปต์ตรวจสอบ (node ล้วน ไม่มีตัวแปลง alias ของ Next) import ไฟล์นี้มา
// ทดสอบการประกอบ prompt ได้โดยไม่ต้องยิงหน้าเว็บ
import { currentCompanyView, viewingCompanyIds } from '../company-filter.js';
import { financialOverview, monthKeyToDate, monthRange } from '../financial.js';
import { businessFinancials, businessLineTrend } from '../business/summary.js';
import { listBusinessLines } from '../business/registry.js';
import { completeJson, JSON_MODEL } from './providers.js';
import {
  INSIGHT_SCHEMA,
  SYSTEM,
  formatGroupInsight,
  formatBusinessInsight,
  formatFinanceInsight,
} from './insight-report.js';

// ส่งต่อให้ผู้เรียกเดิมใช้ได้จากที่เดียว — หน้าเว็บไม่ต้องรู้ว่าไฟล์ถูกแยกเป็นสองไฟล์
export {
  INSIGHT_SCHEMA,
  AREA_LABELS,
  HEALTH_LABELS,
  formatGroupInsight,
  formatBusinessInsight,
  formatFinanceInsight,
} from './insight-report.js';

// ---------- gather -------------------------------------------------------------

/**
 * ตัวเลขทั้งชุดสำหรับโหมด "ภาพรวมธุรกิจ"
 *
 * ไม่ query เอง — เรียก financialOverview + businessFinancials + listBusinessLines
 * แล้วประกอบ ขอบเขตมาจาก currentCompanyView เหมือนหน้า /financial ตัวต่อตัว
 *
 * คืน null เมื่อยังไม่มีข้อมูลพอ (ไม่มีรายรับและไม่มีรายจ่ายเลยทั้งช่วง) — route
 * แปลงเป็น 422 เพราะ "ข้อมูลไม่พอ" ไม่ใช่ความล้มเหลวของโมเดล
 */
export async function gatherGroupInsight(session, { months = 12, end = null } = {}) {
  const view = await currentCompanyView(session, 'payroll.view');
  const companyIds = await viewingCompanyIds(session, 'payroll.view', undefined);

  const periods = monthsBack(months, end);
  const [financial, business, lines] = await Promise.all([
    financialOverview(view.where, {
      months,
      end,
      byCompany: view.companies.length > 1 && !view.companyId,
    }),
    businessFinancials({ companyIds, from: periods.from, to: periods.to }),
    listBusinessLines(companyIds),
  ]);

  if (!hasData(financial)) return null;

  return { view, months, financial, business, lines, range: periods };
}

/** ตัวเลขของสายธุรกิจเดียว — ยังส่งภาพรวมเครือไปด้วยเพื่อให้โมเดลเทียบสัดส่วนได้ */
export async function gatherBusinessInsight(session, { slug, months = 12, end = null } = {}) {
  const view = await currentCompanyView(session, 'payroll.view');
  const companyIds = await viewingCompanyIds(session, 'payroll.view', undefined);

  const lines = await listBusinessLines(companyIds);
  const line = lines.find((l) => l.slug === slug);
  // ไม่พบสายธุรกิจ = คำขอผิด ไม่ใช่ข้อมูลไม่พอ — แยกกันเพื่อให้ route ตอบ 400 ไม่ใช่ 422
  if (!line) return { notFound: true, lines };

  const periods = monthsBack(months, end);
  const [financial, business] = await Promise.all([
    financialOverview(view.where, {
      months,
      end,
      byCompany: view.companies.length > 1 && !view.companyId,
    }),
    businessFinancials({ companyIds, from: periods.from, to: periods.to }),
  ]);

  const row = business.rows.find((r) => r.slug === slug) ?? null;
  if (!row || (row.revenue === 0 && (row.jobs ?? 0) === 0)) return null;

  const lineTrend = await businessLineTrend({
    line,
    companyIds,
    periods: monthRange(months, monthKeyToDate(end) ?? new Date()),
  });

  return { view, months, line, row, business, financial, lines, lineTrend, range: periods };
}

/** ตัวเลขสำหรับโหมด "วิเคราะห์การเงิน" — เน้นสภาพคล่องและโครงสร้างค่าใช้จ่าย */
export async function gatherFinanceInsight(session, { months = 12, end = null } = {}) {
  const view = await currentCompanyView(session, 'payroll.view');

  const financial = await financialOverview(view.where, {
    months,
    end,
    byCompany: view.companies.length > 1 && !view.companyId,
  });

  if (!hasData(financial)) return null;

  return { view, months, financial };
}

/** ช่วงเวลาของ businessFinancials ให้ตรงกับ months ของ financialOverview */
function monthsBack(months, end) {
  const now = monthKeyToDate(end) ?? new Date();
  const from = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
  return { from, to };
}

/** มีตัวเลขพอให้วิเคราะห์ไหม — ไม่มีทั้งรายรับและรายจ่ายคือยังไม่มีอะไรให้ตีความ */
function hasData(financial) {
  const s = financial?.summary;
  return Boolean(s && (s.revenue > 0 || s.expense > 0));
}

// ---------- analyse ------------------------------------------------------------

const ASKS = {
  group:
    'วิเคราะห์ภาพรวมธุรกิจทั้งเครือจากตัวเลขข้างบน: ธุรกิจโดยรวมแข็งแรงหรือเสี่ยง ' +
    'บริษัทไหนและสายธุรกิจไหนที่ดึงผลประกอบการลง สายไหนที่ควรทุ่มต่อ ' +
    'แล้วให้ข้อเสนอแนะที่ลงมือทำได้ โดยต้องมีทั้งด้านการดำเนินงาน การตลาด การลดต้นทุน และการเงิน อย่างน้อยด้านละหนึ่งข้อถ้าตัวเลขรองรับ',
  business:
    'วิเคราะห์เฉพาะสายธุรกิจนี้จากตัวเลขข้างบน (ห้ามพูดถึงหรือเทียบกับสายธุรกิจอื่น และอ้างช่วงเวลาตามที่ระบุเท่านั้น): ' +
    'ผลประกอบการและแนวโน้มรายเดือนเป็นอย่างไร ' +
    'ควรขยาย คงไว้ หรือลดขนาด ราคาและปริมาณงานสมเหตุสมผลไหม ' +
    'แล้วให้ข้อเสนอแนะเฉพาะของสายนี้ ครอบคลุมการดำเนินงาน การตลาด การลดต้นทุน และการเงิน',
  finance:
    'วิเคราะห์การเงินจากตัวเลขข้างบน: แนวโน้มกำไรและ margin เป็นอย่างไร ' +
    'สภาพคล่องมีความเสี่ยงไหมเมื่อดูลูกหนี้ที่เลยกำหนดเทียบกับภาระที่ต้องจ่าย ' +
    'ค่าใช้จ่ายก้อนไหนใหญ่เกินสัดส่วนและลดได้อย่างไรโดยไม่กระทบรายได้ ' +
    'แล้วให้ข้อเสนอแนะด้านการเงิน การลดต้นทุน และการดำเนินงานที่เกี่ยวข้อง',
};

/**
 * เรียกโมเดลด้วย prompt ที่ประกอบแล้ว
 *
 * ไม่เรียกโมเดลเลยถ้า gather คืน null — ประหยัดค่าเรียกและตอบผู้ใช้ได้ตรงกว่าว่า
 * "ยังไม่มีข้อมูล" ไม่ใช่ปล่อยให้โมเดลเขียนรายงานจากตารางว่าง
 */
async function run({ report, ask, model, signal }) {
  const result = await completeJson({
    model: model ?? JSON_MODEL,
    system: SYSTEM,
    prompt: `${report}\n\n---\n\n${ask}`,
    schema: INSIGHT_SCHEMA,
    signal,
  });

  if (result.error) return { error: result.error };
  return { insight: result.data, model: result.model, usage: result.usage, report };
}

export async function analyseGroup(session, { months = 12, end = null, model, signal } = {}) {
  const stats = await gatherGroupInsight(session, { months, end });
  if (!stats) {
    return { error: `ยังไม่มีข้อมูลรายรับหรือรายจ่ายในช่วงเดือนที่เลือก` };
  }
  const out = await run({ report: formatGroupInsight(stats), ask: ASKS.group, model, signal });
  return out.error ? out : { ...out, stats };
}

export async function analyseBusiness(session, { businessSlug, months = 12, end = null, model, signal } = {}) {
  const stats = await gatherBusinessInsight(session, { slug: businessSlug, months, end });

  // ไม่พบสายธุรกิจ = คำขอผิด ให้ route ตอบ 400 ไม่ใช่ 422
  if (stats?.notFound) {
    return {
      badRequest: `ไม่พบสายธุรกิจ "${businessSlug}" — เลือกจาก: ${stats.lines.map((l) => l.slug).join(', ') || 'ยังไม่มีสายธุรกิจที่เปิดใช้งาน'}`,
    };
  }
  if (!stats) {
    return { error: `ยังไม่มีข้อมูลของสายธุรกิจนี้ในช่วงเดือนที่เลือก` };
  }

  const out = await run({ report: formatBusinessInsight(stats), ask: ASKS.business, model, signal });
  return out.error ? out : { ...out, stats };
}

export async function analyseFinance(session, { months = 12, end = null, model, signal } = {}) {
  const stats = await gatherFinanceInsight(session, { months, end });
  if (!stats) {
    return { error: `ยังไม่มีข้อมูลรายรับหรือรายจ่ายในช่วงเดือนที่เลือก` };
  }
  const out = await run({ report: formatFinanceInsight(stats), ask: ASKS.finance, model, signal });
  return out.error ? out : { ...out, stats };
}
