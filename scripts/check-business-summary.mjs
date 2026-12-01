/**
 * ตรวจภาพรวมรายรับ–ต้นทุนของทุกสายธุรกิจบนหน้าแรก
 *   node scripts/check-business-summary.mjs
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { businessFinancials, currentMonthRange } from '../lib/business/summary.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const { rows: [company] } = await db.query(
  `SELECT c.id FROM companies c WHERE c."isActive"
    ORDER BY (SELECT count(*) FROM business_lines b WHERE b."companyId" = c.id) DESC, c.code LIMIT 1`
);

console.log('\n1) ช่วงเวลา');
const range = currentMonthRange(new Date('2026-08-15T00:00:00Z'));
check('เริ่มที่วันที่ 1 ของเดือน', range.from.getDate() === 1);
check('จบที่วันสุดท้ายของเดือน', range.to.getMonth() === range.from.getMonth());

console.log('\n2) รวมตัวเลขทุกสายธุรกิจ');
const { from, to } = currentMonthRange();
const summary = await businessFinancials({ companyIds: company.id, from, to });

check('ได้ผลลัพธ์กลับมา', Array.isArray(summary.rows), typeof summary.rows);
check('ครบทุกสายธุรกิจที่เปิดใช้', summary.rows.length >= 3, `${summary.rows.length} สาย`);
check('ทุกแถวมีชื่อธุรกิจ', summary.rows.every((r) => Boolean(r.name)));
check('ทุกแถวมีรายรับเป็นตัวเลข', summary.rows.every((r) => typeof r.revenue === 'number'));
check('ทุกแถวมีจำนวนงาน', summary.rows.every((r) => typeof r.jobs === 'number'));
check('เรียงจากรายรับมากไปน้อย',
  summary.rows.every((r, i) => i === 0 || summary.rows[i - 1].revenue >= r.revenue));

console.table(
  summary.rows.map((r) => ({
    ธุรกิจ: r.name,
    งาน: r.jobs,
    รายรับ: Math.round(r.revenue),
    ต้นทุน: r.cost == null ? '—' : Math.round(r.cost),
    กำไร: r.profit == null ? '—' : Math.round(r.profit),
    'กำไร %': r.margin ?? '—',
  }))
);

const venue = summary.rows.find((r) => r.slug === 'venue');
check('สถานที่ให้เช่าที่ยังไม่บันทึกต้นทุน ตอบเป็น null ไม่ใช่ 0',
  venue ? venue.cost === null : true, `ได้ ${venue?.cost}`);
check('ธุรกิจที่ไม่มีต้นทุน ไม่คิดกำไรมั่ว', venue ? venue.profit === null : true);
check('กำไรของธุรกิจที่มีต้นทุน = รายรับ − ต้นทุน',
  summary.rows.filter((r) => r.cost != null).every((r) => Math.abs(r.profit - (r.revenue - r.cost)) < 0.01));
check('ยอดรวมรายรับเท่ากับผลบวกของทุกแถว',
  Math.abs(summary.totals.revenue - summary.rows.reduce((s, r) => s + r.revenue, 0)) < 0.01);
check('บอกได้ว่าต้นทุนครบทุกธุรกิจหรือยัง', typeof summary.totals.costComplete === 'boolean');

console.log('\n3) แสดงบนหน้าแรก');
const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'BizSum2569';
const hash = await bcrypt.hash(PASSWORD, 10);
await db.query(`DELETE FROM users WHERE email LIKE 'bizsum-%@example.com'`);
const email = `bizsum-${stamp}@example.com`;
await db.query(
  `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
   VALUES (gen_random_uuid(), $1, $2, 'ทดสอบภาพรวมธุรกิจ', 'management', 'active', $3, now(), now())`,
  [company.id, email, hash]
);
const staffEmail = `bizsum-staff-${stamp}@example.com`;
await db.query(
  `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
   VALUES (gen_random_uuid(), $1, $2, 'พนักงานทั่วไป', 'employee', 'active', $3, now(), now())`,
  [company.id, staffEmail, hash]
);

const login = async (mail) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: mail, password: PASSWORD }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

const bossCookie = await login(email);
const staffCookie = await login(staffEmail);

if (!bossCookie || !staffCookie) {
  console.error('เข้าสู่ระบบด้วยบัญชีทดสอบไม่สำเร็จ');
  await db.end();
  process.exitCode = 1;
} else {
  const home = await fetch(`${BASE}/`, { headers: { cookie: bossCookie } });
  const html = Buffer.from(await home.arrayBuffer()).toString('utf8');
  check('หน้าแรกเปิดได้', home.status === 200, `HTTP ${home.status}`);
  check('มีการ์ดภาพรวมธุรกิจทั้งหมด', html.includes('ภาพรวมธุรกิจทั้งหมด'));
  check('มีหัวข้อรายรับ', html.includes('รายรับ'));
  check('มีหัวข้อต้นทุน', html.includes('ต้นทุน'));
  check('มียอดรวมทุกธุรกิจ', html.includes('รายรับรวม'));
  for (const line of summary.rows) {
    check(`เห็นธุรกิจ "${line.name}"`, html.includes(line.name));
  }
  check('อยู่ใต้ภาพรวมการเงิน 6 เดือน',
    html.indexOf('ภาพรวมธุรกิจทั้งหมด') > html.indexOf('ภาพรวมการเงิน'),
    `การเงิน@${html.indexOf('ภาพรวมการเงิน')} ธุรกิจ@${html.indexOf('ภาพรวมธุรกิจทั้งหมด')}`);

  const staffHome = await fetch(`${BASE}/`, { headers: { cookie: staffCookie } });
  const staffHtml = Buffer.from(await staffHome.arrayBuffer()).toString('utf8');
  check('พนักงานทั่วไปไม่เห็นภาพรวมธุรกิจ', !staffHtml.includes('ภาพรวมธุรกิจทั้งหมด'));

  await db.query(`DELETE FROM users WHERE email LIKE 'bizsum-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
