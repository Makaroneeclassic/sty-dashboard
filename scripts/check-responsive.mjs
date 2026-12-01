/**
 * ตรวจการแสดงผลบนจอเล็ก (responsive) ของทุกหน้า
 *   node scripts/check-responsive.mjs
 *
 * ตรวจสองชั้น:
 *   1. **อ่านโค้ด** — หารูปแบบที่ทำให้หน้าล้นจอบนมือถือ (ตารางที่ไม่มีกรอบเลื่อน ·
 *      ความกว้างตายตัวเกินจอ · กล่องที่ไม่จำกัดความสูง)
 *   2. **ยิงหน้าจริง** — เปิดทุกหน้าด้วย User-Agent ของมือถือ แล้วตรวจว่าไม่พัง
 *      และมี viewport meta ที่ถูกต้อง
 *
 * ตรวจแบบอ่านโค้ดไม่ได้แทนการเปิดดูด้วยตาจริง แต่จับรูปแบบที่พังซ้ำ ๆ ได้ก่อนถึงมือผู้ใช้
 * — ซึ่งเป็นบั๊กที่ไม่มีใครสังเกตจนกว่าจะมีคนเปิดบนมือถือจริง
 */

import 'dotenv/config';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import pg from 'pg';
import bcrypt from 'bcryptjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const ROOT = process.cwd();
let pass = 0, fail = 0, warn = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};
const note = (l) => { warn++; console.log(`  · ${l}`); };

/** ไฟล์ .js ทั้งหมดใน app/ และ components/ (ไม่รวมผลลัพธ์ build) */
function sourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === '.next' || entry === 'node_modules') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (entry.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = [...sourceFiles(join(ROOT, 'app')), ...sourceFiles(join(ROOT, 'components'))];

// ---- 1. ตารางต้องเลื่อนแนวนอนได้ ------------------------------------------
console.log('\n1) ตารางบนจอเล็ก');
const tableProblems = [];
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  // นับเฉพาะตาราง JSX จริง — '<table>' ที่อยู่ในสตริงคือ HTML ของหน้าต่างพิมพ์
  // ซึ่งออกกระดาษ ไม่ได้แสดงบนจอ จึงไม่ต้องมีกรอบเลื่อน
  const tables = (src.match(/(?<!['"`])<table[\s>]/g) ?? []).length;
  if (tables === 0) continue;
  const wraps = (src.match(/table-wrap|overflow-x-auto|overflow-auto/g) ?? []).length;
  if (wraps < tables) tableProblems.push(relative(ROOT, file));
}
check(
  'ทุกตารางอยู่ในกรอบที่เลื่อนแนวนอนได้',
  tableProblems.length === 0,
  tableProblems.join(', ')
);

/**
 * ตารางกรอกข้อมูลที่มีหลายคอลัมน์ต้องกำหนด minWidth ไม่ใช่ width
 *
 * `width` เป็นแค่คำแนะนำ เบราว์เซอร์บีบให้แคบกว่าได้เมื่อที่ไม่พอ — ผลคือช่องกรอก
 * เหลือกว้างพอแสดงตัวอักษรเดียว ส่วน `minWidth` บังคับให้ตารางกว้างเกินจอแล้วเลื่อนแทน
 */
const squeezed = [];
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  // ดูทีละตาราง ไม่ใช่ทั้งไฟล์ — ไฟล์หนึ่งมีได้ทั้งตารางกรอกข้อมูลและตารางแสดงผล
  for (const block of src.match(/<table[\s\S]*?<\/table>/g) ?? []) {
    const head = block.match(/<thead>[\s\S]*?<\/thead>/)?.[0] ?? '';
    const cols = (head.match(/<th/g) ?? []).length;
    // เฉพาะตารางที่มีช่องกรอกอยู่ในตัวมันเอง — ตารางแสดงผลล้วนบีบแล้วยังอ่านออก
    const hasInputs = /<input|<select|<textarea/.test(block);
    // เฉพาะคอลัมน์ที่มีหัวข้อจริง — คอลัมน์ว่างอย่างช่องปุ่มลบถูกบีบก็ไม่เสียอะไร
    const labelledWidth = /<th[^>]*style=\{\{ width: '[^']+' \}\}[^>/]*>\s*[^\s<]/.test(head);
    if (cols >= 5 && hasInputs && labelledWidth) {
      squeezed.push(`${relative(ROOT, file)} (${cols} คอลัมน์)`);
    }
  }
}
check('ตารางกรอกข้อมูลใช้ minWidth ไม่ใช่ width', squeezed.length === 0, squeezed.join(' · '));

// ---- 2. ความกว้างตายตัว ----------------------------------------------------
console.log('\n2) ความกว้างที่อาจล้นจอมือถือ (จอแคบสุดที่รองรับ 360px)');
const wide = [];
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  // w-[NNNpx] หรือ min-w-[NNNpx] ที่กว้างเกิน 360px และไม่มี breakpoint กำกับ
  // max-w- คือเพดาน ไม่ใช่ความกว้างบังคับ จึงไม่ทำให้ล้นจอ — ตัดออกจากการตรวจ
  for (const m of src.matchAll(/(?<!max-)(?<!sm:|md:|lg:|xl:)\b(?:min-)?w-\[(\d+)px\]/g)) {
    if (Number(m[1]) > 360) wide.push(`${relative(ROOT, file)}: ${m[0]}`);
  }
  for (const m of src.matchAll(/style=\{\{[^}]*\bwidth: '(\d+)(?:rem|px)'/g)) {
    const px = m[0].includes('rem') ? Number(m[1]) * 16 : Number(m[1]);
    if (px > 360) wide.push(`${relative(ROOT, file)}: width ${m[1]}`);
  }
}
check('ไม่มีความกว้างตายตัวเกินจอมือถือ', wide.length === 0, wide.slice(0, 5).join(' · '));

// ---- 3. กล่อง (dialog) ต้องไม่ล้นจอ ----------------------------------------
console.log('\n3) กล่องซ้อน (dialog)');
const dialogs = [];
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  // เอาเฉพาะกล่องที่วางเนื้อหาไว้กลางจอจริง — `fixed inset-0` เปล่า ๆ คือแผ่นรับคลิก
  // สำหรับปิดเมนู ไม่มีเนื้อหาให้ล้น
  if (!/fixed inset-0[^"]*(?:grid place-items-center|flex items-center)/.test(src)) continue;
  // กล่องต้องจำกัดความสูงและเลื่อนได้ ไม่งั้นเนื้อหายาวจะทะลุจอจนกดปุ่มล่างไม่ได้
  const hasScroll = /max-h-\[\d+dvh\]|max-h-\[\d+vh\]|overflow-y-auto|h-dvh/.test(src);
  if (!hasScroll) dialogs.push(relative(ROOT, file));
}
check('ทุกกล่องซ้อนจำกัดความสูงและเลื่อนได้', dialogs.length === 0, dialogs.join(', '));

// ---- 4. viewport + หน้าจริง -------------------------------------------------
console.log('\n4) เปิดหน้าจริงด้วยเบราว์เซอร์มือถือ');

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'Resp2569test';
const hash = await bcrypt.hash(PASSWORD, 10);
await db.query(`DELETE FROM users WHERE email LIKE 'resp-%@example.com'`);
const { rows: [company] } = await db.query(`SELECT id FROM companies WHERE "isActive" ORDER BY code LIMIT 1`);
const email = `resp-${stamp}@example.com`;
await db.query(
  `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
   VALUES (gen_random_uuid(), $1, $2, 'ทดสอบจอมือถือ', 'owner', 'active', $3, now(), now())`,
  [company.id, email, hash]
);

const loginRes = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password: PASSWORD }),
});
const cookie = (loginRes.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');

if (!cookie) {
  console.error('เข้าสู่ระบบด้วยบัญชีทดสอบไม่สำเร็จ');
  await db.end();
  process.exitCode = 1;
} else {
  const ids = {};
  const one = async (sql) => (await db.query(sql)).rows[0] ?? {};
  ids.sales = (await one(`SELECT id FROM sales_documents WHERE "deletedAt" IS NULL LIMIT 1`)).id;
  ids.employee = (await one(`SELECT id FROM employees WHERE "isActive" LIMIT 1`)).id;

  const PAGES = [
    '/', '/ai', '/attendance', '/calendar', '/leave', '/leave/new', '/overtime',
    '/finance', '/cash-advance', '/purchase', '/documents', '/inventory',
    '/sales/quotations', '/sales/invoices', '/sales/new', '/financial',
    '/van', '/catering', '/venue', '/projects', '/videos',
    '/employees', '/payroll', '/holidays', '/audit', '/profile',
    '/settings', '/settings/company', '/settings/notifications',
    ids.sales && `/sales/${ids.sales}`,
    ids.employee && `/employees/${ids.employee}`,
  ].filter(Boolean);

  let broken = 0;
  let missingViewport = 0;
  for (const path of PAGES) {
    try {
      const res = await fetch(`${BASE}${path}`, {
        headers: { cookie, 'user-agent': MOBILE_UA },
        redirect: 'manual',
      });
      if (res.status >= 500) {
        broken += 1;
        console.log(`  ✗ ${res.status} ${path}`);
        continue;
      }
      if (res.status === 200) {
        const html = await res.text();
        // viewport ที่ถูกต้องคือสิ่งที่ทำให้ทั้งหน้าเป็น responsive ตั้งแต่แรก
        if (!/name="viewport"[^>]*width=device-width/.test(html)) {
          missingViewport += 1;
          console.log(`  ✗ ไม่มี viewport ที่ถูกต้อง: ${path}`);
        }
      }
    } catch (err) {
      broken += 1;
      console.log(`  ✗ ${path} — ${err.message}`);
    }
  }
  check(`เปิดได้ทุกหน้าบนมือถือ (${PAGES.length} หน้า)`, broken === 0, `พัง ${broken} หน้า`);
  check('ทุกหน้าตั้ง viewport ถูกต้อง', missingViewport === 0, `ขาด ${missingViewport} หน้า`);

  // ---- 5. หน้าใบเสนอราคาโดยเฉพาะ (ที่ผู้ใช้แจ้ง) ----
  console.log('\n5) หน้าออกเอกสารขายบนมือถือ');
  const salesRes = await fetch(`${BASE}/sales/new`, { headers: { cookie, 'user-agent': MOBILE_UA } });
  const salesHtml = await salesRes.text();
  check('หน้าออกเอกสารขายเปิดได้', salesRes.status === 200, `HTTP ${salesRes.status}`);
  // React แทรกคอมเมนต์คั่นเลขที่ interpolate เข้ามา จึงค้นเฉพาะส่วนที่คงที่
  check('มีการ์ดรายการสำหรับจอเล็ก', salesHtml.includes('รายการที่'));
  check('การ์ดมีป้ายกำกับหน่วยนับ', salesHtml.includes('หน่วยนับ'));
  check('มีรายการหน่วยให้เลือก (datalist)', salesHtml.includes('unit-options'));
  check('ตารางถูกซ่อนบนจอเล็ก', /table-wrap hidden sm:block/.test(salesHtml));

  await db.query(`DELETE FROM users WHERE email LIKE 'resp-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}${warn ? ` · ข้อสังเกต ${warn}` : ''}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
