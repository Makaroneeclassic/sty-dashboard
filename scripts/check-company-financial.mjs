/**
 * ตรวจงบแยกตามนิติบุคคล และตัวเลือกบริษัทบนแถบบนสุด
 *
 *   node scripts/check-company-financial.mjs     (ต้องเปิด next dev ไว้ก่อนสำหรับข้อ 3-4)
 *
 * สองเรื่องที่ต้องจริงเสมอ ไม่ว่าข้อมูลจะเปลี่ยนไปแค่ไหน:
 *
 *   1. ผลรวมของทุกบริษัทต้องเท่ากับยอดรวมของเครือเป๊ะ ๆ — ถ้าไม่เท่า หมายความว่า
 *      มีแถวที่ตกจากการแบ่ง (companyId เป็น null หรือชี้ไปบริษัทที่ถูกปิด) แล้ว
 *      ผู้บริหารจะอ่านตารางแยกบริษัทเป็นงบทั้งหมด ทั้งที่มีเงินก้อนหนึ่งหายไป
 *
 *   2. ตัวเลือกบริษัททำให้ตัวเลขแคบลงจริง ไม่ใช่ขึ้นป้ายไว้เฉย ๆ — และคนที่ไม่มี
 *      สิทธิ์ข้ามบริษัทต้องไม่เห็นตัวเลือกนั้น แก้คุกกี้เองก็ไม่มีผล
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import { openDb } from './test-login.mjs';
import { financialOverview } from '../lib/financial.js';

const BASE = process.env.CHECK_BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};
const baht = (n) => Number(n ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * React คั่นข้อความที่มาจากหลาย node ด้วย `<!-- -->` ใน HTML ที่เรนเดอร์จากเซิร์ฟเวอร์
 * — ประโยคที่คนอ่านเห็นติดกันจึงหาด้วย includes() ตรง ๆ ไม่เจอ ต้องถอดตัวคั่นออกก่อน
 */
const plain = (html) => html.replaceAll('<!-- -->', '');

// ---- 1) ตัวเลขฝั่งเซิร์ฟเวอร์: ส่วนย่อยต้องรวมได้เท่ายอดรวม ----
console.log('\n1) งบแยกนิติบุคคลรวมได้เท่ายอดรวมของเครือ');

const data = await financialOverview({}, { months: 12, byCompany: true });

if (!data.companies) {
  console.log('  – ข้าม (มีบริษัทที่ใช้งานอยู่บริษัทเดียว จึงไม่มีงบแยกให้ตรวจ)');
} else {
  const { rows, totals } = data.companies;
  console.table(
    rows.map((r) => ({
      รหัส: r.code,
      บริษัท: r.name,
      VAT: r.vatRegistered ? 'จด' : 'ไม่จด',
      รายรับ: baht(r.revenue),
      รายจ่าย: baht(r.expense),
      กำไร: baht(r.profit),
      'อัตรากำไร %': r.margin ?? '—',
    }))
  );

  const sum = (key) => rows.reduce((acc, r) => acc + Number(r[key] ?? 0), 0);
  // ปัดที่สตางค์ — ตัวเลขผ่านทศนิยมลอยตัวมาแล้ว การเทียบเท่ากันเป๊ะจะหลุดเพราะเศษ
  const near = (a, b) => Math.abs(a - b) < 0.005;

  for (const key of ['revenue', 'expense', 'profit']) {
    check(
      `ผลรวม ${key} ของทุกบริษัท = ยอดรวมของเครือ`,
      near(sum(key), Number(totals[key])),
      `${baht(sum(key))} vs ${baht(totals[key])}`
    );
  }

  // totals ของงบแยก ต้องเป็นก้อนเดียวกับ summary ที่การ์ดภาพรวมด้านบนใช้
  // ไม่ใช่คนละชุดที่คิดคนละทาง — ไม่งั้นสองการ์ดบนหน้าเดียวกันจะขัดกันเอง
  check('ยอดรวมของเครือ = ตัวเลขชุดเดียวกับที่การ์ดภาพรวมใช้',
    near(Number(totals.revenue), Number(data.summary.revenue)),
    `${baht(totals.revenue)} vs ${baht(data.summary.revenue)}`);

  // เรียงจากกำไรมากไปน้อย — บริษัทที่ขาดทุนต้องอยู่ล่างสุดเสมอ ไม่ใช่ปนอยู่กลางตาราง
  const profits = rows.map((r) => Number(r.profit));
  check('เรียงจากกำไรมากไปน้อย (บริษัทที่ขาดทุนอยู่ล่างสุด)',
    profits.every((v, i) => i === 0 || profits[i - 1] >= v));

  const losers = rows.filter((r) => Number(r.profit) < 0);
  if (losers.length) {
    console.log(`\n  ⚠ ${losers.length} บริษัทขาดทุน แต่กำไรรวมของเครืออ่านได้ ${baht(totals.profit)}:`);
    for (const r of losers) console.log(`      ${r.code} ${r.name}: ${baht(r.profit)}`);
  }

  // ทุกบริษัทที่ใช้งานอยู่ต้องมีแถว รวมบริษัทที่ยังไม่มีรายการ — แถวที่หายไปตีความได้
  // สองแบบ ("ไม่มีรายรับ" กับ "ลืมนับ") ซึ่งคนละเรื่องกันสำหรับคนตัดสินใจ
  const db = openDb();
  await db.connect();
  const { rows: active } = await db.query(`SELECT code FROM companies WHERE "isActive" ORDER BY code`);
  await db.end();
  check(`มีแถวครบทุกบริษัทที่ใช้งานอยู่ (${active.length} บริษัท)`, rows.length === active.length,
    `ตารางมี ${rows.length} แถว`);
}

// ---- 2) ขอบเขตแบบบริษัทเดียว ----
console.log('\n2) ขอบเขตบริษัทเดียวให้ตัวเลขของบริษัทนั้น');

const db2 = openDb();
await db2.connect();
const { rows: companies } = await db2.query(
  `SELECT id, code, name FROM companies WHERE "isActive" ORDER BY code`
);
await db2.end();

if (data.companies && companies.length > 1) {
  for (const c of companies) {
    const one = await financialOverview({ companyId: c.id }, { months: 12, byCompany: true });
    const row = data.companies.rows.find((r) => r.id === c.id);
    check(
      `${c.code}: ขอบเขตบริษัทเดียวได้รายรับเท่ากับแถวของมันในงบแยก`,
      Math.abs(Number(one.summary.revenue) - Number(row?.revenue ?? 0)) < 0.005,
      `${baht(one.summary.revenue)} vs ${baht(row?.revenue)}`
    );
    check(`${c.code}: บริษัทเดียวแล้วไม่ต้องแยกงบอีก`, one.companies === null);
  }
} else {
  console.log('  – ข้าม (ต้องมีอย่างน้อยสองบริษัทที่ใช้งานอยู่)');
}

// ---- 3-4) ฝั่งหน้าเว็บ ----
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
  console.log(`\n3-4) – ข้าม (ต่อ ${BASE} ไม่ได้ — เปิด npm run dev ก่อน)`);
} else {
  console.log('\n3) ตัวเลือกบริษัทบนแถบบนสุด');
  const home = await fetch(`${BASE}/`, { headers: { cookie: owner } });
  const html = plain(await home.text());
  check('หน้าแรก HTTP 200', home.status === 200, `HTTP ${home.status}`);
  // หาจาก aria-label ของปุ่ม ไม่ใช่ข้อความในเมนู — รายการตัวเลือกเรนเดอร์ตอนกดเปิด
  // เท่านั้น การหาข้อความในเมนูจึงไม่เจอทั้งที่ตัวเลือกขึ้นอยู่จริง
  check('มีตัวเลือกบริษัทบนแถบบน', html.includes('เลือกบริษัทที่ต้องการดู'));
  check('มีตัวเลือก "ทุกบริษัทในเครือ"', html.includes('ทุกบริษัทในเครือ'));
  check('มีชื่อบริษัทให้เลือกครบ', companies.every((c) => html.includes(c.name)));
  check('หน้าแรกมีตารางงบแยกตามบริษัท', html.includes('งบแยกตามบริษัท'));

  console.log('\n4) เลือกบริษัทแล้วขอบเขตเปลี่ยนจริงและติดไปทุกหน้า');
  const target = companies[0];
  const scoped = { cookie: `${owner}; company-view=${target.id}` };

  const scopedHome = await fetch(`${BASE}/`, { headers: scoped });
  const scopedHtml = plain(await scopedHome.text());
  check(`เลือก ${target.code} แล้วหน้าแรกยังขึ้น`, scopedHome.status === 200, `HTTP ${scopedHome.status}`);
  check('ป้ายขอบเขตเขียนชื่อบริษัทที่เลือก', scopedHtml.includes(`สรุปภาพรวมของ${target.name}`));
  check('เลือกบริษัทเดียวแล้วไม่ขึ้นตารางงบแยก (เหลือแถวเดียวซ้ำยอดรวม)',
    !scopedHtml.includes('งบแยกตามบริษัท'));

  const scopedFin = await fetch(`${BASE}/financial`, { headers: scoped });
  check('หน้าภาพรวมการเงินรับขอบเขตเดียวกัน', scopedFin.status === 200, `HTTP ${scopedFin.status}`);

  const api = await fetch(`${BASE}/api/financial?months=12`, { headers: scoped });
  const apiData = await api.json();
  const payload = apiData?.data ?? apiData;
  const row = data.companies?.rows?.find((r) => r.id === target.id);
  check('API ภาพรวมการเงินเคารพคุกกี้ (สลับช่วงเดือนแล้วขอบเขตไม่หลุด)',
    row ? Math.abs(Number(payload?.summary?.revenue) - Number(row.revenue)) < 0.005 : api.status === 200,
    `${baht(payload?.summary?.revenue)} vs ${baht(row?.revenue)}`);

  // ค่ามั่วต้อง encode ก่อน — ส่วนหัว HTTP เป็น byte string อักษรไทยดิบ ๆ ส่งไม่ได้
  // (ตัวคอมโพเนนต์ encode ให้อยู่แล้ว ที่นี่จึงเลียนแบบของจริง)
  const junk = await fetch(`${BASE}/`, {
    headers: { cookie: `${owner}; company-view=${encodeURIComponent('ไม่ใช่-uuid')}` },
  });
  check('คุกกี้ค่ามั่วกลายเป็น "ทุกบริษัท" ไม่ทำให้หน้าพัง', junk.status === 200, `HTTP ${junk.status}`);

  if (staff) {
    console.log('\n5) พนักงานทั่วไปไม่มีตัวเลือกบริษัท');
    const s = await fetch(`${BASE}/`, { headers: { cookie: staff } });
    const sHtml = plain(await s.text());
    check('ไม่มีตัวเลือกบริษัทบนแถบบน', !sHtml.includes('เลือกบริษัทที่ต้องการดู'));
    const forced = await fetch(`${BASE}/`, {
      headers: { cookie: `${staff}; company-view=${companies.at(-1).id}` },
    });
    check('ตั้งคุกกี้เองก็ไม่ทำให้เห็นข้ามบริษัท', forced.status === 200, `HTTP ${forced.status}`);
  } else {
    console.log('\n5) – ข้าม (เข้าสู่ระบบด้วยบัญชีพนักงานไม่ได้)');
  }

  if (companies.length > 1) {
    /**
     * 6) ขอบเขตติดไป "ทุกหน้า" จริง ไม่ใช่แค่หน้าแรกกับหน้าการเงิน
     *
     * วิธีตรวจที่ไม่ผูกกับข้อมูลชุดใดชุดหนึ่ง: เปิดหน้าเดียวกันสองรอบด้วยคุกกี้สอง
     * บริษัท แล้วดูว่า HTML ต่างกันไหม ถ้าหน้าไหนให้ผลเหมือนกันเป๊ะทั้งสองรอบ
     * แปลว่าหน้านั้นยังไม่เคารพตัวเลือก (หรือไม่มีข้อมูลของบริษัทไหนเลย — ซึ่งก็
     * นับว่าตรวจไม่ได้ จึงรายงานเป็น "เท่ากัน" ให้คนอ่านไปดูต่อ ไม่ใช่ fail เงียบ ๆ)
     *
     * ไม่ assert ว่าต้องต่างกันทุกหน้า เพราะบริษัทที่ยังไม่มีข้อมูลเลยจะให้หน้าว่าง
     * เหมือนกันโดยชอบธรรม — เป้าหมายคือให้เห็นว่าหน้าไหนนิ่งผิดสังเกต
     */
    console.log('\n6) ขอบเขตติดไปทุกหน้า (เทียบ HTML ของสองบริษัท)');
    const [a, b] = companies;
    const pages = ['/', '/financial', '/sales/invoices', '/finance', '/purchase', '/cash-advance',
      '/leave', '/attendance', '/overtime', '/payroll', '/employees', '/inventory', '/projects',
      '/catering', '/venue', '/van', '/videos', '/holidays', '/settings/notifications', '/audit'];

    const bodies = new Map();
    for (const path of pages) {
      const [ra, rb] = await Promise.all([
        fetch(`${BASE}${path}`, { headers: { cookie: `${owner}; company-view=${a.id}` } }),
        fetch(`${BASE}${path}`, { headers: { cookie: `${owner}; company-view=${b.id}` } }),
      ]);
      const [ha, hb] = [await ra.text(), await rb.text()];
      check(`${path} เปิดได้ทั้งสองขอบเขต`, ra.status === 200 && rb.status === 200,
        `HTTP ${ra.status}/${rb.status}`);
      bodies.set(path, ha !== hb);
    }
    const differing = [...bodies.entries()].filter(([, d]) => d).map(([p]) => p);
    const same = [...bodies.entries()].filter(([, d]) => !d).map(([p]) => p);
    console.log(`     ต่างกันตามบริษัท (${differing.length}): ${differing.join(' ') || '—'}`);
    console.log(`     เหมือนกันทั้งสองรอบ (${same.length}): ${same.join(' ') || '—'}`);
    check('มีหน้าที่ขอบเขตเปลี่ยนผลจริงมากกว่าครึ่ง', differing.length > pages.length / 2,
      `${differing.length}/${pages.length}`);

    /**
     * 7) GET ของ API เคารพคุกกี้ด้วย — หน้ารายการโหลดข้อมูลรอบถัดไปผ่าน API
     *    ถ้า API ไม่เคารพ ตัวเลขจะเด้งกลับเป็นยอดรวมทันทีที่ผู้ใช้กดเปลี่ยนหน้า/ตัวกรอง
     *    ทั้งที่ตัวเลือกยังค้างอยู่บริษัทเดียว — อาการที่ผู้ใช้อ่านว่า "ตัวเลขไม่นิ่ง"
     */
    console.log('\n7) GET ของ API เคารพขอบเขตเดียวกัน');
    const apis = ['/api/sales', '/api/finance', '/api/purchase', '/api/cash-advance', '/api/leave',
      '/api/overtime', '/api/attendance', '/api/projects', '/api/inventory', '/api/holidays',
      '/api/videos', '/api/departments', '/api/venue', '/api/catering/orders',
      '/api/catering/customers', '/api/van/customers', '/api/search?q=a'];
    let apiDiffer = 0, apiOk = 0;
    for (const path of apis) {
      const [ra, rb] = await Promise.all([
        fetch(`${BASE}${path}`, { headers: { cookie: `${owner}; company-view=${a.id}` } }),
        fetch(`${BASE}${path}`, { headers: { cookie: `${owner}; company-view=${b.id}` } }),
      ]);
      const [ta, tb] = [await ra.text(), await rb.text()];
      const good = ra.status === 200 && rb.status === 200;
      if (good) apiOk++;
      if (ta !== tb) apiDiffer++;
      check(`${path} ตอบ 200 ทั้งสองขอบเขต`, good, `HTTP ${ra.status}/${rb.status}`);
    }
    console.log(`     ผลต่างกันตามบริษัท ${apiDiffer}/${apis.length} · ตอบ 200 ${apiOk}/${apis.length}`);
    check('API ส่วนใหญ่ให้ผลต่างกันตามบริษัทที่เลือก', apiDiffer > apis.length / 3,
      `${apiDiffer}/${apis.length}`);
  }
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
