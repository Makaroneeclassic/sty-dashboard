import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import { openDb } from './test-login.mjs';
import pg from 'pg';

const BASE = 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const owner = await login(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
const staff = await login(process.env.STAFF_EMAIL ?? TEST_STAFF.email, process.env.STAFF_PASSWORD ?? TEST_STAFF.password);
const get = (cookie) => (p) => fetch(`${BASE}${p}`, { headers: { cookie } });

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();
const { rows: companies } = await db.query(`SELECT id, code, name FROM companies WHERE "isActive" ORDER BY code`);
const { rows: counts } = await db.query(`
  SELECT c.code,
         (SELECT count(*) FROM expense_claims e WHERE e."companyId" = c.id)::int AS expense,
         (SELECT count(*) FROM cash_advances a WHERE a."companyId" = c.id)::int AS advance,
         (SELECT count(*) FROM purchase_requests p WHERE p."companyId" = c.id AND p."deletedAt" IS NULL)::int AS purchase
    FROM companies c WHERE c."isActive" ORDER BY c.code`);
console.table(counts);
await db.end();

const pages = [
  ['เบิกจ่าย', '/finance'],
  ['เงินทดรองจ่าย', '/cash-advance'],
  ['ใบขอซื้อ', '/purchase'],
];

console.log('\n1) เจ้าของเห็นช่องเลือกบริษัท');
for (const [label, path] of pages) {
  const html = await (await get(owner)(path)).text();
  check(`${label}: มีช่องเลือกบริษัท`, html.includes('ทุกบริษัท'), 'ไม่พบตัวเลือก "ทุกบริษัท"');
  check(`${label}: มีชื่อบริษัทให้เลือกครบ`, companies.every((c) => html.includes(c.name)));
}

console.log('\n2) กรองตามบริษัทแล้วหน้ายังทำงาน');
for (const [label, path] of pages) {
  for (const c of companies) {
    const res = await get(owner)(`${path}?company=${c.id}`);
    check(`${label} · ${c.code}: HTTP 200`, res.status === 200, `HTTP ${res.status}`);
  }
  const bad = await get(owner)(`${path}?company=ไม่ใช่-uuid`);
  check(`${label}: ค่ากรองมั่วไม่ทำให้หน้าพัง`, bad.status === 200, `HTTP ${bad.status}`);
}

/**
 * สร้างรายการตัวอย่างให้บริษัทหนึ่ง ก่อนจะทดสอบว่าการกรองทำงาน
 *
 * ถ้าไม่มีรายการอยู่เลย การเทียบ "กรองแล้วเหลือน้อยลง" จะได้ 0 เท่ากับ 0 ซึ่งผ่าน
 * หรือไม่ผ่านก็ไม่ได้พิสูจน์อะไร — ตัวกรองจะพังโดยไม่มีใครรู้ ตั้งแต่ระบบยังไม่มีข้อมูล
 */
async function seedFilterFixtures(companyId) {
  // เปิดการเชื่อมต่อของตัวเอง — ตัว db ด้านบนถูกปิดไปแล้วหลังอ่านรายชื่อบริษัท
  const fixtures = openDb();
  await fixtures.connect();
  try {
    const { rows: [emp] } = await fixtures.query(
      `SELECT id FROM employees WHERE "companyId" = $1 AND "isActive" LIMIT 1`, [companyId]
    );
    if (!emp) return false;
    const stamp = Date.now().toString().slice(-6);

    await fixtures.query(
      `INSERT INTO expense_claims
         (id, "companyId", "employeeId", "claimNo", category, title, amount, "claimDate", "updatedAt")
       VALUES (gen_random_uuid(), $1, $2, $3, 'travel', 'ค่าเดินทางทดสอบตัวกรอง', 500, current_date, now())`,
      [companyId, emp.id, `EXP-9999${stamp}`]
    );
    await fixtures.query(
      `INSERT INTO purchase_requests
         (id, "companyId", "prNumber", "requesterId", title, justification, "updatedAt")
       VALUES (gen_random_uuid(), $1, $2, $3, 'ใบขอซื้อทดสอบตัวกรอง', 'สร้างโดยสคริปต์ตรวจระบบ', now())`,
      [companyId, `PR-9999${stamp}`, emp.id]
    );
    return true;
  } finally {
    await fixtures.end();
  }
}

/** ลบรายการตัวอย่างที่สคริปต์นี้สร้างไว้ */
async function cleanFilterFixtures() {
  const fixtures = openDb();
  await fixtures.connect();
  try {
    await fixtures.query(`DELETE FROM expense_claims WHERE title = 'ค่าเดินทางทดสอบตัวกรอง'`);
    await fixtures.query(`DELETE FROM purchase_requests WHERE title = 'ใบขอซื้อทดสอบตัวกรอง'`);
  } finally {
    await fixtures.end();
  }
}

console.log('\n3) กรองแล้วรายการเปลี่ยนจริง');
// สองบริษัทแรกที่ต่างกัน ไม่ผูกกับรหัสตายตัว — รหัสบริษัทแก้ได้จากหน้าตั้งค่า
const [rusty, rr] = companies;
if (rusty && rr) {
  const seeded = await seedFilterFixtures(rusty.id);
  if (!seeded) console.log(`  · ไม่มีพนักงานในบริษัท ${rusty.code} จึงสร้างรายการตัวอย่างไม่ได้`);

  const all = await (await get(owner)('/finance')).text();
  const onlyRr = await (await get(owner)(`/finance?company=${rr.id}`)).text();
  const rowsOf = (html) => (html.match(/EXP-\d+/g) ?? []).length;
  check('เบิกจ่าย: เลือกบริษัทที่ไม่มีรายการแล้วรายการหายไป', rowsOf(onlyRr) < rowsOf(all), `${rowsOf(onlyRr)} vs ${rowsOf(all)}`);

  const prAll = await (await get(owner)('/purchase?status=all')).text();
  const prRr = await (await get(owner)(`/purchase?status=all&company=${rr.id}`)).text();
  const prOf = (html) => (html.match(/PR-\d+/g) ?? []).length;
  check('ใบขอซื้อ: กรองแล้วจำนวนลดลง', prOf(prRr) < prOf(prAll), `${prOf(prRr)} vs ${prOf(prAll)}`);
  check('ใบขอซื้อ: แท็บพาบริษัทที่เลือกไปด้วย', prRr.includes(`company=${rr.id}`));
}

console.log('\n4) พนักงานทั่วไปไม่เห็นช่องเลือก');
if (staff) {
  for (const [label, path] of pages) {
    const html = await (await get(staff)(path)).text();
    check(`${label}: ไม่มีช่องเลือกบริษัท`, !html.includes('ทุกบริษัท'));
  }
  const forced = await get(staff)(`/finance?company=${rr?.id}`);
  const forcedHtml = await forced.text();
  check('พนักงานแก้ URL เองก็ยังไม่เห็นข้ามบริษัท', forced.status === 200 && !forcedHtml.includes('ทุกบริษัท'), `HTTP ${forced.status}`);
} else {
  console.log('  – ข้าม (เข้าสู่ระบบด้วยบัญชีพนักงานไม่ได้)');
}

// เก็บกวาดรายการตัวอย่าง — รันซ้ำวันละหลายรอบไม่ควรทิ้งขยะสะสมไว้ในระบบจริง
await cleanFilterFixtures();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
