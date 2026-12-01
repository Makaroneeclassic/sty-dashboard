/**
 * ตรวจสรุปสิ่งที่ต้องตามประจำวัน (cron + การ์ดหน้าแรก)
 *   node scripts/check-digest.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';

/**
 * เรียกผ่าน HTTP ไม่ import lib/daily-digest.js ตรง ๆ — โมดูลนั้นลาก prisma และ
 * lib/line.js เข้ามาด้วย ซึ่ง import กันด้วยเส้นทางแบบไม่มีนามสกุลไฟล์ (ใช้ได้กับ
 * ตัวรวมโค้ดของ Next แต่ Node ที่รันสคริปต์ตรง ๆ หาไฟล์ไม่เจอ)
 */
const CRON = process.env.CRON_SECRET;
async function digestOf(companyId) {
  const res = await fetch(`${BASE}/api/cron/daily-digest?dryRun=1&company=${companyId}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${CRON}` },
  });
  if (!res.ok) return null;
  const data = await res.json();
  const row = data.companies?.[0];
  return {
    total: row?.total ?? 0,
    counts: Object.fromEntries((row?.sections ?? []).map((s) => [s.key, s.count])),
  };
}

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const { rows: [company] } = await db.query(`SELECT id, code FROM companies WHERE "isActive" ORDER BY (code = 'RUSTY') DESC, code LIMIT 1`);
const { rows: [emp] } = await db.query(`SELECT id FROM employees WHERE "companyId" = $1 LIMIT 1`, [company.id]);
const { rows: [user] } = await db.query(`SELECT id FROM users WHERE "companyId" = $1 LIMIT 1`, [company.id]);

const stamp = Date.now().toString().slice(-6);
const made = { advances: [], docs: [] };

// ล้างของค้างจากรอบที่รันแล้วพังกลางคัน ไม่งั้นตัวเลข "ก่อน/หลัง" จะเพี้ยนสะสม
await db.query(`DELETE FROM cash_advances WHERE "requestNo" LIKE 'CA-TEST-%'`);
await db.query(
  `DELETE FROM sales_document_items WHERE "documentId" IN (SELECT id FROM sales_documents WHERE "docNumber" LIKE '%-TEST-%')`
);
await db.query(`DELETE FROM sales_documents WHERE "docNumber" LIKE '%-TEST-%'`);

// ---- 1. ตรวจก่อนใส่ข้อมูล -------------------------------------------------------
console.log('\n1) อ่านสถานะปัจจุบัน');
if (!CRON) { console.error('ยังไม่ได้ตั้ง CRON_SECRET จึงทดสอบไม่ได้'); process.exit(1); }
const before = await digestOf(company.id);
check('รวบรวมได้โดยไม่ error', before != null, 'เรียกปลายทาง cron ไม่สำเร็จ');
console.log(`     ตอนนี้มี ${before?.total ?? 0} เรื่อง: ${JSON.stringify(before?.counts ?? {})}`);

// ---- 2. ใส่ข้อมูลที่ควรถูกจับได้ --------------------------------------------------
console.log('\n2) ใส่ข้อมูลทดสอบแล้วตรวจว่าจับได้');

// เงินทดรองเลยกำหนดเคลียร์
const { rows: [adv] } = await db.query(
  `INSERT INTO cash_advances (id, "companyId", "requestNo", "requesterId", purpose, "requestedAmount", "expectedUseDate", status, "clearingDueAt", "createdAt", "updatedAt")
   VALUES (gen_random_uuid(), $1, $2, $3, 'ทดสอบสรุปประจำวัน', 5000, now() - interval '10 days', 'advance_paid', now() - interval '5 days', now(), now())
   RETURNING id`,
  [company.id, `CA-TEST-${stamp}`, emp.id]
);
made.advances.push(adv.id);

// ใบเสนอราคาใกล้หมดอายุ
const { rows: [quote] } = await db.query(
  `INSERT INTO sales_documents (id, "companyId", "docType", "docNumber", status, "issueDate", "validUntil", "customerName", "grandTotal", "createdById", "createdAt", "updatedAt")
   VALUES (gen_random_uuid(), $1, 'quotation', $2, 'sent', now(), now() + interval '1 day', $3, 12000, $4, now(), now())
   RETURNING id`,
  [company.id, `QT-TEST-${stamp}`, `ลูกค้าทดสอบ ${stamp}`, user.id]
);
made.docs.push(quote.id);

// ลูกหนี้เลยกำหนดชำระ
const { rows: [inv] } = await db.query(
  `INSERT INTO sales_documents (id, "companyId", "docType", "docNumber", status, "issueDate", "dueDate", "customerName", "grandTotal", "paidAmount", "createdById", "createdAt", "updatedAt")
   VALUES (gen_random_uuid(), $1, 'invoice', $2, 'partial', now() - interval '30 days', now() - interval '10 days', $3, 50000, 20000, $4, now(), now())
   RETURNING id`,
  [company.id, `INV-TEST-${stamp}`, `ลูกค้าค้างจ่าย ${stamp}`, user.id]
);
made.docs.push(inv.id);

const after = await digestOf(company.id);

check(
  'จับเงินทดรองที่เลยกำหนดเคลียร์ได้',
  (after?.counts.advance ?? 0) > (before?.counts.advance ?? 0),
  `${before?.counts.advance ?? 0} → ${after?.counts.advance ?? 0}`
);
check(
  'จับใบเสนอราคาใกล้หมดอายุได้',
  (after?.counts.quotation ?? 0) > (before?.counts.quotation ?? 0),
  `${before?.counts.quotation ?? 0} → ${after?.counts.quotation ?? 0}`
);
check(
  'จับลูกหนี้เลยกำหนดชำระได้',
  (after?.counts.receivable ?? 0) > (before?.counts.receivable ?? 0),
  `${before?.counts.receivable ?? 0} → ${after?.counts.receivable ?? 0}`
);
check('จำนวนรวมเพิ่มขึ้นอย่างน้อย 3 เรื่อง', after.total >= before.total + 3, `${before.total} → ${after.total}`);

// ---- 3. cron ------------------------------------------------------------------
console.log('\n3) ปลายทาง cron');
const noAuth = await fetch(`${BASE}/api/cron/daily-digest`, { method: 'POST' });
check('ไม่มี CRON_SECRET เรียกไม่ได้', noAuth.status === 401 || noAuth.status === 503, `HTTP ${noAuth.status}`);

const wrong = await fetch(`${BASE}/api/cron/daily-digest`, {
  // ต้องเป็น ascii — หัวคำขอเก็บภาษาไทยไม่ได้
  method: 'POST', headers: { authorization: 'Bearer wrong-secret' },
});
check('ความลับผิด ถูกปฏิเสธ', wrong.status === 401 || wrong.status === 503, `HTTP ${wrong.status}`);

const secret = CRON;
if (secret) {
  const res = await fetch(`${BASE}/api/cron/daily-digest?dryRun=1`, {
    method: 'POST', headers: { authorization: `Bearer ${secret}` },
  });
  const data = await res.json();
  check('รันแบบ dryRun ได้', res.ok, JSON.stringify(data).slice(0, 200));
  check('คืนผลแยกตามบริษัท', Array.isArray(data.companies) && data.companies.length > 0);
  check('ไม่ได้ส่งจริงตอน dryRun', (data.companies ?? []).every((c) => c.sent === false));
  // เทียบกับบริษัทที่สร้างข้อมูลตัวอย่างไว้จริง ไม่ใช่รหัสตายตัว — รหัสบริษัทแก้ได้จากหน้าตั้งค่า
  const mine = (data.companies ?? []).find((c) => c.company === company.code);
  check('บริษัทที่มีเรื่องค้างถูกนับ', (mine?.total ?? 0) >= 3, JSON.stringify(mine ?? data.companies));
} else {
  console.log('  – ข้ามการรันจริง (ยังไม่ได้ตั้ง CRON_SECRET)');
}

// ---- 4. หน้าแรก ----------------------------------------------------------------
console.log('\n4) การ์ดบนหน้าแรก');
const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const owner = await login(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
const staff = await login(process.env.STAFF_EMAIL ?? TEST_STAFF.email, process.env.STAFF_PASSWORD ?? TEST_STAFF.password);

const ownerHome = await (await fetch(`${BASE}/`, { headers: { cookie: owner } })).text();
check('เจ้าของเห็นการ์ดสิ่งที่ต้องตาม', ownerHome.includes('สิ่งที่ต้องตามวันนี้'));
check('การ์ดแสดงเรื่องที่เพิ่งใส่', ownerHome.includes('เงินทดรองที่เลยกำหนดเคลียร์'));
check('การ์ดแสดงจำนวนวันที่เลยกำหนด', /เลยมา \d+ วัน/.test(ownerHome));

if (staff) {
  const staffHome = await (await fetch(`${BASE}/`, { headers: { cookie: staff } })).text();
  check('พนักงานทั่วไปไม่เห็นการ์ดนี้', !staffHome.includes('สิ่งที่ต้องตามวันนี้'));
}

// ---- เก็บกวาด --------------------------------------------------------------------
if (made.advances.length) await db.query(`DELETE FROM cash_advances WHERE id = ANY($1::uuid[])`, [made.advances]);
if (made.docs.length) {
  await db.query(`DELETE FROM sales_document_items WHERE "documentId" = ANY($1::uuid[])`, [made.docs]);
  await db.query(`DELETE FROM sales_documents WHERE id = ANY($1::uuid[])`, [made.docs]);
}
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
