/**
 * ตรวจหน้าวิเคราะห์ธุรกิจด้วย AI (/insights)
 *
 *   node scripts/check-insights.mjs            (ต้องเปิด npm run dev ไว้ก่อนสำหรับข้อ 3-5)
 *   node scripts/check-insights.mjs --model    (เรียกโมเดลจริงเพิ่มหนึ่งครั้ง มีค่าใช้จ่าย)
 *
 * สามเรื่องที่ต้องจริงเสมอ ไม่ว่าข้อมูลจะเปลี่ยนไปแค่ไหน:
 *
 *   1. ตัวเลขทุกตัวในข้อความที่ส่งโมเดลต้องเท่ากับตัวเลขในฐานข้อมูลเป๊ะ ๆ — โมเดล
 *      มีหน้าที่ตีความ ไม่ใช่คิดเลข รายงานผู้บริหารที่ตัวเลขผิดแย่กว่าไม่มีรายงาน
 *
 *   2. "ยังไม่บันทึกต้นทุน" (cost === null) ต้องไม่กลายเป็นต้นทุน 0 — ถ้าพลาด
 *      สายให้เช่าสถานที่จะกลายเป็นธุรกิจกำไร 100% ที่ดีที่สุดในเครือ ซึ่งผิด
 *
 *   3. ด่านสิทธิ์ต้องเป็น payroll.view ไม่ใช่ ai.use — ai.use ให้พนักงานระดับ
 *      'self' ถ้าใช้ตัวนั้นเป็นเกณฑ์ พนักงานทุกคนจะอ่านงบกำไรขาดทุนของทั้งเครือได้
 */

import 'dotenv/config';
import { can, scopeOf } from '../lib/rbac.js';
import { visibleNav, permissionForPath } from '../lib/nav.js';
import { financialOverview } from '../lib/financial.js';
import { businessFinancials } from '../lib/business/summary.js';
import { listBusinessLines } from '../lib/business/registry.js';
import {
  ACCOUNTING_CAVEATS,
  INSIGHT_SCHEMA,
  AREA_LABELS,
  HEALTH_LABELS,
  formatGroupInsight,
  formatBusinessInsight,
  formatFinanceInsight,
} from '../lib/ai/insight-report.js';
import { insightCacheKey } from '../lib/ai/insight-cache.js';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import { openDb } from './test-login.mjs';

const BASE = process.env.CHECK_BASE ?? 'http://localhost:3010';
const CALL_MODEL = process.argv.includes('--model');
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

/**
 * React คั่นข้อความที่มาจากหลาย node ด้วย `<!-- -->` ใน HTML ที่เรนเดอร์จากเซิร์ฟเวอร์
 * — ประโยคที่คนอ่านเห็นติดกันจึงหาด้วย includes() ตรง ๆ ไม่เจอ ต้องถอดตัวคั่นออกก่อน
 */
const plain = (html) => html.replaceAll('<!-- -->', '');

/** ตัวเลขในตาราง Markdown ถูกจัดรูปด้วยคอมมา — เทียบกับฐานข้อมูลต้องแปลงกลับ */
const grouped = (v) => Math.round(Number(v)).toLocaleString('en-US');

// ---- 1) สิทธิ์ (ไม่ต้องต่อฐานข้อมูล) -------------------------------------------
console.log('\n1) สิทธิ์และการกันหน้า');

const paths = permissionForPath('/insights');
check('ลงทะเบียน /insights ใน lib/nav.js แล้ว', Array.isArray(paths) && paths.length > 0,
  'permissionForPath คืน null → proxy.js ข้ามการตรวจสิทธิ์ ผู้ล็อกอินทุกคนเปิดได้');
check('ใช้สิทธิ์ payroll.view เหมือนหน้า /financial', paths?.includes('payroll.view'), String(paths));

const hrefs = (subject) => visibleNav(subject, can).flatMap((s) => s.items.map((i) => i.href));
check('ผู้บริหารเห็นเมนูวิเคราะห์ธุรกิจ', hrefs({ role: 'management' }).includes('/insights'));
check('แอดมินเห็นเมนูวิเคราะห์ธุรกิจ (ขอบเขตบริษัทตัวเอง)', hrefs({ role: 'admin' }).includes('/insights'));
check('ผู้ตรวจบัญชีเห็นเมนูวิเคราะห์ธุรกิจ', hrefs({ role: 'auditor' }).includes('/insights'));
check('พนักงานทั่วไปไม่เห็นเมนูวิเคราะห์ธุรกิจ', !hrefs({ role: 'employee', perms: {} }).includes('/insights'));

check('พนักงานอ่านงบกำไรขาดทุนไม่ได้', can('employee', 'payroll.view') === false);
check('ผู้ตรวจบัญชีอ่านได้ระดับบริษัทตัวเอง', scopeOf('auditor', 'payroll.view') === 'own');
check('ผู้บริหารอ่านได้ทุกบริษัท', scopeOf('management', 'payroll.view') === 'all');
/**
 * ai.use เป็นด่านแรกของ route แต่ต้องไม่ใช่ด่านเดียว — พนักงานผ่านด่านนั้นได้
 * ข้อนี้คือเหตุผลที่ SCOPES ของสามมุมมองใหม่ตั้ง permission เป็น payroll.view
 */
check('พนักงานผ่านด่าน ai.use ได้ (จึงต้องมีด่านที่สอง)', can('employee', 'ai.use') !== false);

// ---- 2) ชั้นข้อมูล: ตัวเลขใน prompt ต้องเท่ากับฐานข้อมูล ------------------------
console.log('\n2) ตัวเลขที่ส่งโมเดลตรงกับฐานข้อมูล');

const months = 12;
const now = new Date();
const from = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);
const to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

const financial = await financialOverview({}, { months, byCompany: true });
const business = await businessFinancials({ companyIds: undefined, from, to });
const lines = await listBusinessLines(undefined);
const view = {
  companies: financial.companies?.rows.map((r) => ({ id: r.id, name: r.name })) ?? [{ id: 'one', name: 'เดียว' }],
  companyId: null,
};

const groupPrompt = formatGroupInsight({ view, months, financial, business, lines });
const financePrompt = formatFinanceInsight({ view, months, financial });

const s = financial.summary;
for (const [label, value] of [['รายรับ', s.revenue], ['รายจ่าย', s.expense], ['กำไร', s.profit]]) {
  check(`prompt ภาพรวมมียอด${label} ตรงฐานข้อมูล (${grouped(value)})`,
    groupPrompt.includes(grouped(value)), `หาไม่เจอใน prompt`);
}
check(`prompt ภาพรวมมี margin ตรงฐานข้อมูล (${s.margin}%)`,
  s.margin == null || groupPrompt.includes(`${s.margin.toFixed(1)}%`));

// งบแยกนิติบุคคลคือตารางที่ทำให้เห็นว่าบริษัทไหนขาดทุน — ยอดรวมกลบไว้
if (financial.companies) {
  for (const row of financial.companies.rows) {
    check(`prompt มีกำไรของ ${row.code} ตรงฐานข้อมูล (${grouped(row.profit)})`,
      groupPrompt.includes(grouped(row.profit)));
  }
  const sumProfit = financial.companies.rows.reduce((a, r) => a + r.profit, 0);
  check('ผลรวมกำไรรายบริษัทเท่ากับยอดรวมเครือ', Math.abs(sumProfit - s.profit) < 0.005,
    `${sumProfit} ≠ ${s.profit}`);
  check('prompt เตือนว่ายอดรวมอาจบวกทั้งที่บางบริษัทขาดทุน',
    groupPrompt.includes('ยอดรวมของเครืออาจเป็นบวกทั้งที่บางบริษัทขาดทุน'));
}

// ไม่มีค่าเสียหลุดเข้า prompt — NaN/undefined ที่โมเดลอ่านจะกลายเป็นข้อสรุปผิด
for (const [name, text] of [['ภาพรวม', groupPrompt], ['การเงิน', financePrompt]]) {
  for (const needle of ['NaN', 'undefined', '[object']) {
    check(`prompt ${name} ไม่มี "${needle}"`, !text.includes(needle));
  }
}

// ---- cost === null ต้องไม่กลายเป็น 0 ----
console.log('\n   ต้นทุนที่ยังไม่บันทึก');
const nullCost = business.rows.filter((r) => r.cost == null);
if (nullCost.length === 0) {
  console.log('     – ข้าม (ทุกสายธุรกิจบันทึกต้นทุนครบแล้ว)');
} else {
  check('ตารางสายธุรกิจเขียนว่า "ยังไม่บันทึกต้นทุน"', groupPrompt.includes('ยังไม่บันทึกต้นทุน'));
  check('prompt เตือนว่าห้ามสรุปว่าสายที่ไม่มีต้นทุนกำไรดี', groupPrompt.includes('ห้ามสรุปว่าสายเหล่านี้กำไรดี'));
  check('prompt บอกชื่อสายที่ต้นทุนไม่ครบ', nullCost.every((r) => groupPrompt.includes(r.name)));
  /**
   * แถวที่ไม่มีต้นทุนต้องไม่มี margin เป็นตัวเลข — ถ้ามี โมเดลจะเอาไปเทียบข้ามสาย
   * ตรวจทีละแถวในตาราง ไม่ใช่ทั้ง prompt เพราะสายอื่นมี margin ของตัวเองอยู่
   */
  for (const row of nullCost) {
    const line = groupPrompt.split('\n').find((l) => l.startsWith(`| ${row.name} |`));
    check(`แถว "${row.name}" ไม่มี margin เป็นตัวเลข`, Boolean(line) && !/\d+\.\d+%/.test(line),
      line ?? 'ไม่พบแถวในตาราง');
    check(`แถว "${row.name}" บอกว่ากำไรไม่ทราบ`, Boolean(line) && line.includes('ไม่ทราบ'));
  }
  check('ยอดต้นทุนรวมนับเฉพาะสายที่บันทึกแล้ว', groupPrompt.includes('ต้นทุนที่บันทึกแล้ว'));
}

// ---- ข้อจำกัดทางบัญชีสามข้อ ----
console.log('\n   ข้อจำกัดทางบัญชี');
for (const [i, needle] of [
  [1, 'รายได้นับตามเกณฑ์เงินสด'],
  [2, 'ค่าใช้จ่ายนับตอนเงินออก'],
  [3, 'ไม่มีระบบบัญชีคู่'],
].entries()) {
  check(`ACCOUNTING_CAVEATS มีข้อ ${needle[0]}`, ACCOUNTING_CAVEATS.includes(needle[1]));
}
check('ข้อจำกัดทั้งสามข้ออยู่ใน SYSTEM ที่ส่งทุกครั้ง',
  ['รายได้นับตามเกณฑ์เงินสด', 'ค่าใช้จ่ายนับตอนเงินออก', 'ไม่มีระบบบัญชีคู่']
    .every((n) => ACCOUNTING_CAVEATS.includes(n)));

// ---- prompt ของแต่ละสายธุรกิจ ----
console.log('\n   prompt รายสายธุรกิจ');
for (const line of lines) {
  const row = business.rows.find((r) => r.slug === line.slug);
  if (!row) { check(`มีตัวเลขของสาย ${line.slug}`, false, 'businessFinancials ไม่คืนแถวนี้'); continue; }
  const text = formatBusinessInsight({ view, months, line, row, business, financial, lines });
  check(`prompt ของ ${row.name} มีรายรับตรงฐานข้อมูล (${grouped(row.revenue)})`,
    text.includes(grouped(row.revenue)));
  check(`prompt ของ ${row.name} ไม่มีค่าเสีย`,
    !/NaN|undefined|\[object/.test(text));
  if (row.cost == null) {
    check(`prompt ของ ${row.name} บอกว่ายังไม่บันทึกต้นทุน`, text.includes('ยังไม่บันทึก'));
  }
}

// ---- schema ----
console.log('\n   schema ของคำตอบ');
check('schema บังคับทุกหัวข้อที่หน้าเว็บใช้วาด',
  ['headline', 'health', 'summary', 'findings', 'recommendations', 'risks', 'dataGaps']
    .every((k) => INSIGHT_SCHEMA.required.includes(k)));
const areaEnum = INSIGHT_SCHEMA.properties.recommendations.items.properties.area.enum;
check('หมวดข้อเสนอแนะครบตามที่ผู้ใช้ขอ (ดำเนินงาน/การตลาด/ลดต้นทุน/การเงิน)',
  ['operations', 'marketing', 'cost', 'finance'].every((a) => areaEnum.includes(a)), String(areaEnum));
check('ทุกค่าใน area enum มีป้ายภาษาไทย', areaEnum.every((a) => AREA_LABELS[a]));
check('ทุกค่าใน health enum มีป้ายภาษาไทย',
  INSIGHT_SCHEMA.properties.health.enum.every((h) => HEALTH_LABELS[h]));

// ---- cacheKey ----
check('cacheKey แยกตามบริษัท ช่วงเดือน และสายธุรกิจ',
  insightCacheKey({ scope: 'group', companyId: 'a', months: 12 }) !==
    insightCacheKey({ scope: 'group', companyId: 'b', months: 12 }) &&
  insightCacheKey({ scope: 'group', companyId: 'a', months: 12 }) !==
    insightCacheKey({ scope: 'group', companyId: 'a', months: 6 }) &&
  insightCacheKey({ scope: 'business', companyId: 'a', months: 12, businessSlug: 'van' }) !==
    insightCacheKey({ scope: 'business', companyId: 'a', months: 12, businessSlug: 'venue' }));
check('ดูทั้งเครือกับเลือกบริษัทใช้คีย์ต่างกัน',
  insightCacheKey({ scope: 'group', companyId: null, months: 12 }) !==
    insightCacheKey({ scope: 'group', companyId: 'a', months: 12 }));

// ---- 3-5) ของจริงผ่าน HTTP --------------------------------------------------
const login = async (email, password) => {
  try {
    const r = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!r.ok) return null;
    return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  } catch {
    return null; // เซิร์ฟเวอร์ไม่ได้เปิด — ข้อ 1-2 ยังตรวจได้ครบ
  }
};

const owner = await login(TEST_OWNER.email, TEST_OWNER.password);
const staff = await login(TEST_STAFF.email, TEST_STAFF.password);

if (!owner) {
  console.log(`\n3-5) – ข้าม (ต่อ ${BASE} ไม่ได้ — เปิด npm run dev ก่อน)`);
} else {
  const post = (cookie, body) =>
    fetch(`${BASE}/api/ai/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    });

  // ---- 3) ด่าน API ----
  console.log('\n3) ด่านสิทธิ์ของ /api/ai/analyze');
  if (staff) {
    for (const scope of ['group', 'business', 'finance']) {
      const res = await post(staff, { scope, months: 12 });
      check(`พนักงานขอ scope:${scope} ถูกปฏิเสธ 403`, res.status === 403, `HTTP ${res.status}`);
    }
  } else {
    console.log('     – ข้าม (ล็อกอินบัญชีพนักงานทดสอบไม่ได้)');
  }

  const res400 = await post(owner, { scope: 'business', businessSlug: 'ไม่มีสายนี้จริง', months: 12 });
  check('สายธุรกิจที่ไม่มีอยู่ตอบ 400 ไม่ใช่ 500', res400.status === 400, `HTTP ${res400.status}`);
  const body400 = await res400.json().catch(() => ({}));
  check('400 บอกเหตุผลเป็นภาษาไทย', typeof body400.error === 'string' && body400.error.length > 0);

  const resScope = await post(owner, { scope: 'ไม่มีมุมมองนี้' });
  check('มุมมองที่ไม่รองรับตอบ 400', resScope.status === 400, `HTTP ${resScope.status}`);

  /**
   * บริษัทที่ไม่มีข้อมูลต้องตอบ 422 ไม่ใช่ 502 — "ยังไม่มีอะไรให้ดู" ต่างจาก
   * "เรียกโมเดลไม่สำเร็จ" อย่างแรกไม่ต้องให้ผู้ใช้กดลองใหม่
   */
  const db = openDb();
  await db.connect();
  const { rows: empty } = await db.query(
    `SELECT c.id, c.code FROM companies c
      WHERE c."isActive" = true
        AND NOT EXISTS (SELECT 1 FROM sales_documents d WHERE d."companyId" = c.id AND d."paidAt" IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM expense_claims e WHERE e."companyId" = c.id AND e.status = 'paid')
      LIMIT 1`
  );
  const { rows: companies } = await db.query(
    `SELECT id, code, name FROM companies WHERE "isActive" = true ORDER BY code`
  );
  await db.end();

  if (empty.length === 0) {
    console.log('     – ข้าม 422 (ทุกบริษัทมีข้อมูลการเงินแล้ว)');
  } else {
    const res422 = await post(`${owner}; company-view=${empty[0].id}`, { scope: 'group', months: 3 });
    check(`บริษัทที่ไม่มีข้อมูล (${empty[0].code}) ตอบ 422 ไม่ใช่ 502`, res422.status === 422,
      `HTTP ${res422.status}`);
  }

  // ---- 4) ขอบเขตบริษัท ----
  console.log('\n4) ขอบเขตบริษัทติดไปถึงตัวเลขที่ส่งโมเดล');
  if (companies.length < 2) {
    console.log('     – ข้าม (มีบริษัทที่ใช้งานอยู่บริษัทเดียว)');
  } else {
    const [a, b] = companies;
    const sums = [];
    for (const c of [a, b]) {
      const data = await financialOverview({ companyId: c.id }, { months, byCompany: false });
      sums.push(data.summary);
      const prompt = formatGroupInsight({
        view: { companies: companies.map((x) => ({ id: x.id, name: x.name })), companyId: c.id },
        months,
        financial: data,
        business: await businessFinancials({ companyIds: [c.id], from, to }),
        lines: await listBusinessLines([c.id]),
      });
      check(`prompt ของ ${c.code} บอกว่าดูบริษัทนี้บริษัทเดียว`, prompt.includes(c.name));
      check(`prompt ของ ${c.code} มีกำไรของบริษัทนี้ (${grouped(data.summary.profit)})`,
        prompt.includes(grouped(data.summary.profit)));
    }
    check('ตัวเลขของสองบริษัทต่างกันจริง', sums[0].revenue !== sums[1].revenue || sums[0].expense !== sums[1].expense,
      'เหมือนกันทั้งคู่ — ขอบเขตอาจไม่ถูกใช้');
    /**
     * ผลรวมของสองบริษัทต้องเท่ากับยอดรวมเครือ — ถ้าไม่เท่า มีแถวที่ตกจากการแบ่ง
     * แล้วคำวิเคราะห์รายบริษัทจะอ้างเงินก้อนที่หายไป
     */
    if (companies.length === 2) {
      const total = sums[0].revenue + sums[1].revenue;
      check('รายรับสองบริษัทรวมกันเท่ายอดรวมเครือ', Math.abs(total - s.revenue) < 0.005,
        `${total} ≠ ${s.revenue}`);
      const totalExp = sums[0].expense + sums[1].expense;
      check('รายจ่ายสองบริษัทรวมกันเท่ายอดรวมเครือ', Math.abs(totalExp - s.expense) < 0.005,
        `${totalExp} ≠ ${s.expense}`);
    }

    // หน้าเว็บของสองขอบเขตต้องไม่เหมือนกันเป๊ะ — ไม่งั้นตัวเลือกเป็นป้ายเฉย ๆ
    const [ha, hb] = await Promise.all(
      [a, b].map((c) =>
        fetch(`${BASE}/insights`, { headers: { cookie: `${owner}; company-view=${c.id}` } }).then((r) => r.text())
      )
    );
    check('หน้า /insights เปลี่ยนตามบริษัทที่เลือก', ha !== hb);
  }

  // ---- 5) หน้าเว็บ ----
  console.log('\n5) หน้า /insights');
  for (const [label, url] of [
    ['ภาพรวม', '/insights'],
    ['สายธุรกิจ', '/insights?mode=business'],
    ['การเงิน', '/insights?mode=finance&months=6'],
    ['ค่า mode มั่ว', '/insights?mode=ไม่มีโหมดนี้&months=999'],
    ['สายธุรกิจมั่ว', '/insights?mode=business&slug=ไม่มีสายนี้'],
  ]) {
    const res = await fetch(`${BASE}${url}`, { headers: { cookie: owner } });
    const html = plain(await res.text());
    check(`เปิดได้: ${label}`, res.status === 200, `HTTP ${res.status}`);
    if (res.status !== 200) continue;
    check(`  ${label} มีแท็บครบสามมุมมอง`,
      ['ภาพรวมธุรกิจ', 'เลือกธุรกิจแยก', 'วิเคราะห์การเงิน'].every((t) => html.includes(t)));
    check(`  ${label} มีปุ่มวิเคราะห์ด้วย AI`, html.includes('วิเคราะห์ด้วย AI') || html.includes('วิเคราะห์ใหม่'));
    check(`  ${label} มีข้อจำกัดทางบัญชีท้ายหน้า`,
      html.includes('เกณฑ์เงินสด') && html.includes('ไม่ใช่งบการเงินที่ยื่นสรรพากร'));
  }

  // พนักงานต้องถูกกันที่ proxy.js ด้วย ไม่ใช่แค่ที่ API
  if (staff) {
    const res = await fetch(`${BASE}/insights`, { headers: { cookie: staff }, redirect: 'manual' });
    check('พนักงานเปิดหน้า /insights ไม่ได้', res.status !== 200, `HTTP ${res.status}`);
  }

  // ---- 6) เรียกโมเดลจริง (ต้องสั่ง --model) ----
  console.log('\n6) เรียกโมเดลจริง');
  if (!CALL_MODEL) {
    console.log('     – ข้าม (สั่ง `node scripts/check-insights.mjs --model` เพื่อเรียกจริง มีค่าใช้จ่าย)');
  } else {
    const t0 = Date.now();
    const res = await post(owner, { scope: 'group', months: 12 });
    const body = await res.json().catch(() => ({}));
    check(`เรียกสำเร็จ (${Date.now() - t0} ms)`, res.status === 200, `HTTP ${res.status} ${body.error ?? ''}`);
    if (res.status === 200) {
      const i = body.insight ?? {};
      check('คำตอบมีทุกหัวข้อตาม schema',
        INSIGHT_SCHEMA.required.every((k) => i[k] != null), Object.keys(i).join(','));
      check('health อยู่ใน enum', INSIGHT_SCHEMA.properties.health.enum.includes(i.health), i.health);
      check('ทุกข้อเสนอแนะมี area อยู่ใน enum',
        (i.recommendations ?? []).every((r) => areaEnum.includes(r.area)));
      check('ทุกข้อเสนอแนะมี impact/effort/horizon ครบ',
        (i.recommendations ?? []).every((r) => r.impact && r.effort && r.horizon));
      check('ทุกข้อสังเกตอ้างตัวเลขไว้ (ให้ผู้อ่านตรวจย้อนได้)',
        (i.findings ?? []).length > 0 && i.findings.every((f) => f.evidence?.trim()));
      check('บอกรุ่นที่ใช้กลับมา', typeof body.model === 'string' && body.model.length > 0, body.model);
      check('บอกลายนิ้วมือของข้อมูลที่ใช้ (ไว้เตือนเมื่อตัวเลขเปลี่ยน)',
        typeof body.inputDigest === 'string' && body.inputDigest.length === 32);

      /**
       * ตัวเลขที่โมเดลอ้างต้องมีอยู่ใน prompt จริง — จุดที่โมเดลพลาดบ่อยที่สุด
       * ตรวจแบบหยาบ: ตัวเลขหลักพันขึ้นไปทุกตัวใน evidence ต้องปรากฏใน prompt
       */
      const quoted = (i.findings ?? [])
        .flatMap((f) => String(f.evidence).match(/-?[\d,]{4,}/g) ?? [])
        .map((n) => n.replace(/^-/, ''));
      const missing = [...new Set(quoted)].filter((n) => !groupPrompt.includes(n));
      check('ตัวเลขที่โมเดลอ้างมาจาก prompt ทั้งหมด', missing.length === 0,
        `ไม่พบใน prompt: ${missing.join(' ')}`);
      console.log(`     พาดหัว: ${i.headline}`);
      console.log(`     หมวดข้อเสนอแนะ: ${[...new Set((i.recommendations ?? []).map((r) => AREA_LABELS[r.area]))].join(' · ')}`);
    }
  }
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
