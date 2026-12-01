/**
 * ตรวจกติกา "ลากิจ/ลาพักร้อน ต้องยื่นล่วงหน้า 3 วัน"
 *   node scripts/check-leave-advance.mjs
 *
 * สร้างพนักงานและบัญชีทดสอบขึ้นเอง ไม่พึ่งรหัสผ่านของบัญชีจริงในระบบ
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { checkAdvanceNotice, advanceNoticeDaysOf, ADVANCE_NOTICE_DAYS } from '../lib/leave.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** วันทำการแรกที่ห่างจากวันนี้อย่างน้อย n วัน — เลี่ยงเสาร์อาทิตย์ที่นับเป็น 0 วันทำการ */
function weekdayAtLeast(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return d;
}
/** วันทำการที่ยัง "ไม่ทันกติกา 3 วัน" — ต้องมีจริงเสมอในช่วง 0–2 วันข้างหน้า */
function weekdayTooSoon() {
  for (let n = 0; n < 3; n += 1) {
    const d = new Date();
    d.setDate(d.getDate() + n);
    if (d.getDay() !== 0 && d.getDay() !== 6) return d;
  }
  return new Date();
}

// ---- 1. ตัวคิดกติกา (ไม่แตะฐานข้อมูล) ----------------------------------------
console.log('\n1) กติกาการยื่นล่วงหน้า');
const personal = { code: 'personal', nameTh: 'ลากิจ' };
const annual = { code: 'annual', nameTh: 'ลาพักร้อน' };
const sick = { code: 'sick', nameTh: 'ลาป่วย' };

check('ลากิจต้องล่วงหน้า 3 วัน', advanceNoticeDaysOf(personal) === 3);
check('ลาพักร้อนต้องล่วงหน้า 3 วัน', advanceNoticeDaysOf(annual) === 3);
check('ลาป่วยไม่มีกติกาล่วงหน้า', advanceNoticeDaysOf(sick) === 0);
check('ลาคลอดไม่มีกติกาล่วงหน้า', advanceNoticeDaysOf({ code: 'maternity' }) === 0);
check('ประเภทที่ไม่รู้จักไม่มีกติกา', advanceNoticeDaysOf({ code: 'อะไรก็ไม่รู้' }) === 0);
check('ตารางกติกามีสองประเภท', Object.keys(ADVANCE_NOTICE_DAYS).length === 2);

const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
check('ลากิจวันนี้ ยื่นไม่ได้', checkAdvanceNotice(personal, plus(0)).ok === false);
check('ลากิจพรุ่งนี้ ยื่นไม่ได้', checkAdvanceNotice(personal, plus(1)).ok === false);
check('ลากิจอีก 2 วัน ยื่นไม่ได้', checkAdvanceNotice(personal, plus(2)).ok === false);
check('ลากิจอีก 3 วัน ยื่นได้', checkAdvanceNotice(personal, plus(3)).ok === true);
check('ลากิจอีก 10 วัน ยื่นได้', checkAdvanceNotice(personal, plus(10)).ok === true);
check('ลาพักร้อนอีก 2 วัน ยื่นไม่ได้', checkAdvanceNotice(annual, plus(2)).ok === false);
check('ลาป่วยพรุ่งนี้ ยื่นได้', checkAdvanceNotice(sick, plus(1)).ok === true);
check('ลากิจย้อนหลัง ไม่เข้ากติกา (เป็นการบันทึก)', checkAdvanceNotice(personal, plus(-5)).ok === true);

const blocked = checkAdvanceNotice(personal, plus(1));
check('ข้อความบอกจำนวนวันที่ต้องล่วงหน้า', blocked.message?.includes('3 วัน'));
check('ข้อความบอกวันที่เร็วที่สุดที่ยื่นได้', blocked.message?.includes(blocked.earliestDate));
check('บอกวันที่เร็วที่สุด = วันนี้ + 3', blocked.earliestDate === iso(plus(3)));
check('นับเวลาในวันทิ้ง (เย็นนี้ → พรุ่งนี้เช้า = 1 วัน)', checkAdvanceNotice(personal, plus(1)).noticeDays === 1);

// ---- 2. ยิงจริงผ่าน API ------------------------------------------------------
console.log('\n2) ยื่นใบลาจริงผ่าน API');

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'LeaveAdv2569test';
const hash = await bcrypt.hash(PASSWORD, 10);
const year = new Date().getFullYear();

await db.query(`DELETE FROM leave_requests WHERE reason LIKE 'ทดสอบกติกาล่วงหน้า%'`);
await db.query(
  `DELETE FROM employees WHERE "employeeCode" LIKE 'LADV-%'`
);
await db.query(`DELETE FROM users WHERE email LIKE 'leaveadv-%@example.com'`);

const { rows: [company] } = await db.query(
  `SELECT id FROM companies WHERE "isActive" ORDER BY code LIMIT 1`
);

const makeUser = async (role) => {
  const email = `leaveadv-${role}-${stamp}@example.com`;
  const { rows: [row] } = await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, now(), now())
     RETURNING id`,
    [company.id, email, `ทดสอบวันลา (${role})`, role, hash]
  );
  return { id: row.id, email };
};

const staffUser = await makeUser('employee');
const adminUser = await makeUser('admin');

// พนักงานสองคน: คนแรกยื่นใบลาเอง คนที่สองให้แอดมินกรอกให้ — แยกกันเพื่อไม่ให้
// วันลาของสองเคสไปทับกันแล้วติดด่าน "มีใบลาในช่วงวันที่นี้อยู่แล้ว" แทนกติกาที่ทดสอบ
const makeEmployee = async (suffix, userId = null) => {
  const { rows: [row] } = await db.query(
    `INSERT INTO employees (id, "companyId", "userId", "employeeCode", "firstName", "lastName",
                            "employmentType", "isActive", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, 'ทดสอบ', 'กติกาลา', 'fulltime', true, now(), now())
     RETURNING id`,
    [company.id, userId, `LADV-${stamp}${suffix}`]
  );
  return row;
};
const employee = await makeEmployee('A', staffUser.id);
const employee2 = await makeEmployee('B');

// ประเภทการลาของบริษัทนี้ + ตั้งโควต้าให้พอ ไม่งั้นจะติดด่านยอดคงเหลือแทน
const { rows: types } = await db.query(
  `SELECT id, code, "nameTh" FROM leave_types WHERE "companyId" = $1 AND "isActive"`,
  [company.id]
);
const typeOf = (code) => types.find((t) => t.code === code);
for (const code of ['personal', 'annual', 'sick']) {
  const t = typeOf(code);
  if (!t) continue;
  for (const emp of [employee, employee2]) {
    await db.query(
      `INSERT INTO leave_balances (id, "companyId", "employeeId", "leaveTypeId", year, "totalQuota", used, remaining, "createdAt", "updatedAt")
       VALUES (gen_random_uuid(), $1, $2, $3, $4, 30, 0, 30, now(), now())
       ON CONFLICT ("employeeId", "leaveTypeId", year) DO UPDATE SET "totalQuota" = 30, used = 0, remaining = 30`,
      [company.id, emp.id, t.id, year]
    );
  }
}
check('บริษัททดสอบมีประเภทลากิจ/ลาพักร้อน/ลาป่วย', ['personal', 'annual', 'sick'].every(typeOf));

const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

const staffCookie = await login(staffUser.email);
const adminCookie = await login(adminUser.email);

if (!staffCookie || !adminCookie) {
  console.error('เข้าสู่ระบบด้วยบัญชีทดสอบไม่สำเร็จ');
  await db.end();
  process.exitCode = 1;
} else {
  const submit = (cookie, body) =>
    fetch(`${BASE}/api/leave`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'ทดสอบกติกาล่วงหน้า', ...body }),
    });

  // วันที่ "ยังไม่ทันกติกา" ใช้วันดิบ ไม่ต้องเลี่ยงวันหยุด เพราะด่านกติกาล่วงหน้า
  // ถูกตรวจก่อนการนับวันทำการ — เสาร์อาทิตย์ก็ยังต้องโดนปฏิเสธด้วยเหตุผลเดียวกัน
  const rawDay = (offset) => iso(plus(offset));
  const workDay = (offset) => iso(weekdayAtLeast(offset));
  const one = (code, startDate, extra = {}) => ({
    leaveTypeId: typeOf(code).id,
    startDate,
    endDate: startDate,
    ...extra,
  });

  // --- 2.1 พนักงานยื่นเอง ---
  const soon = await submit(staffCookie, one('personal', rawDay(1)));
  const soonBody = await soon.json();
  check('ลากิจพรุ่งนี้ ระบบปฏิเสธ', soon.status === 400, `HTTP ${soon.status}`);
  check('ข้อความบอกกติกา 3 วัน', String(soonBody.error).includes('3 วัน'), soonBody.error);

  const annualSoon = await submit(staffCookie, one('annual', rawDay(2)));
  check('ลาพักร้อนอีก 2 วัน ระบบปฏิเสธ', annualSoon.status === 400, `HTTP ${annualSoon.status}`);

  const sickSoon = await submit(staffCookie, one('sick', workDay(1)));
  const sickBody = await sickSoon.json();
  check('ลาป่วยพรุ่งนี้ ยื่นได้ตามปกติ', sickSoon.status === 201, `HTTP ${sickSoon.status} ${sickBody.error ?? ''}`);

  const okAhead = await submit(staffCookie, one('personal', workDay(6)));
  const okBody = await okAhead.json();
  check('ลากิจล่วงหน้า 6 วัน ยื่นได้', okAhead.status === 201, `HTTP ${okAhead.status} ${okBody.error ?? ''}`);

  const annualAhead = await submit(staffCookie, one('annual', workDay(14)));
  check('ลาพักร้อนล่วงหน้า 14 วัน ยื่นได้', annualAhead.status === 201);

  // --- 2.2 บริหาร/แอดมินกรอกให้พนักงาน ---
  const tooSoon = iso(weekdayTooSoon());
  const manualSoon = await submit(adminCookie, one('personal', tooSoon, { employeeId: employee2.id }));
  const manualBody = await manualSoon.json();
  check('แอดมินกรอกให้ ถ้าไม่ทันกติกาก็ถูกทัก', manualSoon.status === 400, `HTTP ${manualSoon.status}`);
  check('ข้อความบอกว่ามีทางยืนยันข้ามได้', String(manualBody.error).includes('ยืนยันข้าม'), manualBody.error);

  const manualOverride = await submit(
    adminCookie,
    one('personal', tooSoon, { employeeId: employee2.id, overrideAdvanceNotice: true })
  );
  const overrideBody = await manualOverride.json();
  check(
    'แอดมินยืนยันข้ามกติกาแล้วบันทึกได้',
    manualOverride.status === 201,
    `HTTP ${manualOverride.status} ${overrideBody.error ?? ''}`
  );

  const backdated = await submit(adminCookie, {
    employeeId: employee2.id,
    leaveTypeId: typeOf('personal').id,
    startDate: iso(new Date(Date.now() - 6 * 86_400_000)),
    endDate: iso(new Date(Date.now() - 6 * 86_400_000)),
  });
  const backBody = await backdated.json();
  check(
    'ลาย้อนหลัง บันทึกได้โดยไม่ติดกติกา',
    [201, 400].includes(backdated.status) && !String(backBody.error ?? '').includes('ล่วงหน้า'),
    `HTTP ${backdated.status} ${backBody.error ?? ''}`
  );

  // --- 2.3 ประวัติการข้ามกติกาถูกบันทึกไว้ ---
  const { rows: audits } = await db.query(
    `SELECT "after" FROM audit_logs
      WHERE action = 'leave.manual_entry'
        AND "after"->>'advanceNoticeOverridden' IS NOT NULL
      ORDER BY "createdAt" DESC LIMIT 1`
  );
  check('การข้ามกติกาถูกบันทึกลง audit log', audits.length === 1, `${audits.length} แถว`);

  // --- 2.4 หน้าจอบอกกติกาไว้ล่วงหน้า ---
  const page = await fetch(`${BASE}/leave/new`, { headers: { cookie: staffCookie } });
  const html = Buffer.from(await page.arrayBuffer()).toString('utf8');
  check('หน้ายื่นใบลาเปิดได้', page.status === 200, `HTTP ${page.status}`);
  // React แทรกคอมเมนต์คั่นระหว่างข้อความกับค่าที่ interpolate เข้ามา จึงค้นแค่ส่วนที่คงที่
  // ป้ายบนการ์ดประเภทการลาขึ้นตั้งแต่ยังไม่ได้เลือก — คำเตือนเรื่องวันที่เร็วที่สุด
  // จะขึ้นเมื่อเลือกลากิจ/ลาพักร้อนแล้วเท่านั้น (ค่าตั้งต้นคือลาป่วยซึ่งไม่มีกติกานี้)
  check('หน้ายื่นใบลาบอกกติกาการยื่นล่วงหน้า', html.includes('ต้องยื่นล่วงหน้า'));

  // ---- เก็บกวาด ----
  const ids = [employee.id, employee2.id];
  await db.query(`DELETE FROM leave_requests WHERE "employeeId" = ANY($1::uuid[])`, [ids]);
  await db.query(`DELETE FROM leave_balances WHERE "employeeId" = ANY($1::uuid[])`, [ids]);
  await db.query(`DELETE FROM employees WHERE id = ANY($1::uuid[])`, [ids]);
  await db.query(`DELETE FROM audit_logs WHERE "userId" IN ($1, $2)`, [staffUser.id, adminUser.id]);
  await db.query(`DELETE FROM users WHERE email LIKE 'leaveadv-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
