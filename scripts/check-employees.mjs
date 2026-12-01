/**
 * ตรวจการเพิ่มพนักงานและการเลือกบริษัทในหน้าพนักงาน
 *   node scripts/check-employees.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';

const BASE = process.env.BASE ?? 'http://localhost:3010';

let pass = 0;
let fail = 0;
const check = (label, condition, detail) => {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
  }
};

const loginAs = async (email, password) => {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) return null;
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

const owner = await loginAs(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
const staff = await loginAs(process.env.STAFF_EMAIL ?? TEST_STAFF.email, process.env.STAFF_PASSWORD ?? TEST_STAFF.password);
if (!owner) {
  console.error('เข้าสู่ระบบไม่สำเร็จ');
  process.exit(1);
}

const api = (cookie) => (p, i = {}) => fetch(`${BASE}${p}`, { ...i, headers: { cookie, ...(i.headers ?? {}) } });
const ownerApi = api(owner);
const staffApi = api(staff);
const post = (call) => (p, body) =>
  call(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const { rows: companies } = await db.query(`SELECT id, code FROM companies WHERE "isActive" = true ORDER BY code`);
const stamp = Date.now().toString().slice(-6);
const created = [];

// ---- 1. เพิ่มพนักงาน ---------------------------------------------------------
console.log('\n1) เพิ่มพนักงานใหม่');
const missingName = await post(ownerApi)('/api/employees', { lastName: 'ทดสอบ' });
check('ไม่กรอกชื่อ ถูกปฏิเสธ', missingName.status === 400, `HTTP ${missingName.status}`);

const res = await post(ownerApi)('/api/employees', {
  companyId: companies[0].id,
  firstName: `ทดสอบ${stamp}`,
  lastName: 'ระบบ',
  nickname: 'เทส',
  position: 'พนักงานทดสอบ',
  employmentType: 'probation',
  hireDate: new Date().toISOString().slice(0, 10),
  phone: '0812345678',
  baseSalary: 20000,
  nationalId: '1234567890123',
  bankAccount: '1234567890',
});
const data = await res.json();
check('เพิ่มพนักงานได้', res.status === 201, JSON.stringify(data).slice(0, 200));
if (data.employee?.id) created.push(data.employee.id);

// รหัสบริษัทมีตัวเลขได้ (เช่น RR3000) รูปแบบจึงเป็น <รหัสบริษัท>-<เลขสามหลัก>
check(
  'ระบบออกรหัสพนักงานให้เอง',
  /^[A-Z0-9]+-\d{3}$/.test(data.employee?.employeeCode ?? ''),
  data.employee?.employeeCode
);
check('บันทึกประเภทการจ้าง', data.employee?.employmentType === 'probation', data.employee?.employmentType);

const { rows: stored } = await db.query(
  `SELECT "nationalId", "bankAccount" FROM employees WHERE id = $1`,
  [data.employee.id]
);
check('เลขบัตรถูกเข้ารหัสก่อนเก็บ', stored[0].nationalId && !stored[0].nationalId.includes('1234567890123'), String(stored[0].nationalId).slice(0, 24));
check('เลขบัญชีถูกเข้ารหัสก่อนเก็บ', stored[0].bankAccount && !stored[0].bankAccount.includes('1234567890'));

// รหัสถัดไปต้องไม่ซ้ำกับที่เพิ่งออกไป
const second = await post(ownerApi)('/api/employees', {
  companyId: companies[0].id,
  firstName: `ทดสอบ${stamp}b`,
  lastName: 'ระบบ',
});
const secondData = await second.json();
if (secondData.employee?.id) created.push(secondData.employee.id);
check(
  'รหัสพนักงานคนถัดไปไม่ซ้ำ',
  secondData.employee?.employeeCode !== data.employee?.employeeCode,
  `${data.employee?.employeeCode} vs ${secondData.employee?.employeeCode}`
);

const dup = await post(ownerApi)('/api/employees', {
  companyId: companies[0].id,
  firstName: 'ซ้ำ',
  lastName: 'ทดสอบ',
  employeeCode: data.employee.employeeCode,
});
check('รหัสพนักงานซ้ำ ถูกปฏิเสธ', dup.status === 409, `HTTP ${dup.status}`);

const badDept = await post(ownerApi)('/api/employees', {
  companyId: companies[0].id,
  firstName: 'แผนกผิด',
  lastName: 'ทดสอบ',
  departmentId: '00000000-0000-4000-8000-000000000000',
});
check('แผนกที่ไม่ได้อยู่ในบริษัทนี้ ถูกปฏิเสธ', badDept.status === 400, `HTTP ${badDept.status}`);

// ---- 2. สิทธิ์ --------------------------------------------------------------
console.log('\n2) สิทธิ์');
if (staff) {
  const denied = await post(staffApi)('/api/employees', { firstName: 'ไม่มีสิทธิ์', lastName: 'ทดสอบ' });
  check('พนักงานทั่วไปเพิ่มพนักงานไม่ได้', denied.status === 403, `HTTP ${denied.status}`);
} else {
  console.log('  – ข้ามการตรวจสิทธิ์ (เข้าสู่ระบบด้วยบัญชีพนักงานไม่ได้)');
}

// ---- 3. เลือกบริษัทในหน้าเว็บ --------------------------------------------------
console.log('\n3) เลือกบริษัทในหน้าพนักงาน');
const allPage = await (await ownerApi('/employees')).text();
check('หน้าพนักงานมีปุ่มเพิ่มพนักงาน', allPage.includes('เพิ่มพนักงานใหม่'));
check('มีช่องเลือกบริษัทเมื่อมีหลายบริษัท', companies.length < 2 || allPage.includes('ทุกบริษัท'));

const filtered = await (await ownerApi(`/employees?company=${companies[0].id}`)).text();
check('กรองตามบริษัทแล้วหน้ายังขึ้นปกติ', filtered.includes('พนักงาน'));
check(
  'พนักงานที่เพิ่งเพิ่มอยู่ในบริษัทที่กรอง',
  filtered.includes(`ทดสอบ${stamp}`),
  'ไม่พบชื่อที่เพิ่งเพิ่มในรายการที่กรองแล้ว'
);

if (companies.length > 1) {
  const other = await (await ownerApi(`/employees?company=${companies[1].id}`)).text();
  check('กรองบริษัทอื่นแล้วไม่เห็นพนักงานของบริษัทแรก', !other.includes(`ทดสอบ${stamp}`));
}

const badFilter = await ownerApi('/employees?company=not-a-uuid');
check('ค่ากรองที่ไม่ใช่ uuid ไม่ทำให้หน้าพัง', badFilter.status === 200, `HTTP ${badFilter.status}`);

// ---- เก็บกวาด ---------------------------------------------------------------
if (created.length) {
  await db.query(`DELETE FROM employees WHERE id = ANY($1::uuid[])`, [created]);
}
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
