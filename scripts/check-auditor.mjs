/**
 * ตรวจบัญชีผู้ตรวจบัญชี — อ่านได้อย่างเดียว · หมดอายุเอง · เปิดได้เฉพาะเจ้าของระบบ
 *   node scripts/check-auditor.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';
import { ROLES, can, scopeOf } from '../lib/rbac.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

// ---- 1. ตารางสิทธิ์ --------------------------------------------------------------
console.log('\n1) สิทธิ์ของ role ผู้ตรวจบัญชี');
const auditor = { role: 'auditor', sub: 'x', companyId: 'y' };

check('มี role ผู้ตรวจบัญชีในระบบ', ROLES.auditor?.labelTh === 'ผู้ตรวจบัญชี');

const shouldRead = [
  'sales.view', 'expense.view', 'advance.view', 'purchase.view',
  'payroll.view', 'inventory.view', 'audit.view', 'document.view',
  'attendance.view', 'leave.view', 'overtime.view', 'employee.view', 'dashboard.view',
];
for (const permission of shouldRead) {
  check(`อ่าน ${permission} ได้`, can(auditor, permission), String(scopeOf(auditor, permission)));
}

const mustNotWrite = [
  'sales.create', 'sales.edit', 'sales.issue', 'sales.void',
  'expense.approve', 'advance.approve', 'advance.pay', 'purchase.approve',
  'payroll.run', 'payroll.lock', 'employee.manage', 'inventory.manage',
  'settings.manage', 'company.profile.edit', 'user.role.assign', 'holiday.manage',
  'leave.approve', 'attendance.manage', 'document.manage', 'notification.manage',
];
for (const permission of mustNotWrite) {
  check(`เขียน/อนุมัติ ${permission} ไม่ได้`, !can(auditor, permission), String(scopeOf(auditor, permission)));
}

check('เห็นได้เฉพาะบริษัทตัวเอง ไม่ใช่ทุกบริษัท', scopeOf(auditor, 'sales.view') === 'own');

// ---- 2. เปิดบัญชีจริง --------------------------------------------------------------
console.log('\n2) เปิดบัญชีผ่านหน้าตั้งค่า');
const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const owner = await login(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
const staff = await login(process.env.STAFF_EMAIL ?? TEST_STAFF.email, process.env.STAFF_PASSWORD ?? TEST_STAFF.password);
if (!owner) { console.error('เข้าสู่ระบบไม่สำเร็จ'); process.exit(1); }

const call = (cookie) => (p, method, body) =>
  fetch(`${BASE}${p}`, {
    method,
    headers: { cookie, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
const ownerCall = call(owner);

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();
await db.query(`DELETE FROM users WHERE email LIKE 'auditor-test-%'`);

const stamp = Date.now().toString().slice(-6);
const email = `auditor-test-${stamp}@example.com`;
const PASSWORD = 'Audit2569pass';

const createRes = await ownerCall('/api/auditors', 'POST', {
  email,
  fullName: `ผู้ตรวจทดสอบ ${stamp}`,
  password: PASSWORD,
  days: 30,
  note: 'รอบตรวจทดสอบ',
});
const createData = await createRes.json();
check('เปิดบัญชีได้', createRes.status === 201, JSON.stringify(createData).slice(0, 200));
const auditorId = createData.auditor?.id;
check('บัญชีมีวันหมดอายุ', Boolean(createData.auditor?.accessExpiresAt));
check('บอกจำนวนวันที่เหลือ', createData.auditor?.daysLeft >= 29, String(createData.auditor?.daysLeft));
check('สถานะใช้งานได้', createData.auditor?.usable === true);

const weak = await ownerCall('/api/auditors', 'POST', { email: `w-${stamp}@example.com`, fullName: 'อ่อน', password: '123' });
check('รหัสผ่านอ่อน ถูกปฏิเสธ', weak.status === 400, `HTTP ${weak.status}`);

const dup = await ownerCall('/api/auditors', 'POST', { email, fullName: 'ซ้ำ', password: PASSWORD });
check('อีเมลซ้ำ ถูกปฏิเสธ', dup.status === 409, `HTTP ${dup.status}`);

const tooLong = await ownerCall('/api/auditors', 'POST', {
  email: `long-${stamp}@example.com`, fullName: 'นานเกิน', password: PASSWORD, days: 999,
});
check('ตั้งอายุเกิน 1 ปี ถูกปฏิเสธ', tooLong.status === 400, `HTTP ${tooLong.status}`);

if (staff) {
  const denied = await call(staff)('/api/auditors', 'POST', { email: `x-${stamp}@example.com`, fullName: 'ไม่มีสิทธิ์', password: PASSWORD });
  check('พนักงานทั่วไปเปิดบัญชีผู้ตรวจไม่ได้', denied.status === 403, `HTTP ${denied.status}`);
  const cantSee = await call(staff)('/api/auditors', 'GET');
  check('พนักงานทั่วไปดูรายชื่อผู้ตรวจไม่ได้', cantSee.status === 403, `HTTP ${cantSee.status}`);
}

// ---- 3. ผู้ตรวจใช้งานจริง ------------------------------------------------------------
console.log('\n3) ผู้ตรวจบัญชีเข้าใช้งาน');
const auditorCookie = await login(email, PASSWORD);
check('ผู้ตรวจเข้าสู่ระบบได้', Boolean(auditorCookie));

if (auditorCookie) {
  const get = (p) => fetch(`${BASE}${p}`, { headers: { cookie: auditorCookie }, redirect: 'manual' });

  for (const [label, path] of [
    ['เอกสารขาย', '/sales/quotations'],
    ['เบิกจ่าย', '/finance'],
    ['เงินทดรอง', '/cash-advance'],
    ['ใบขอซื้อ', '/purchase'],
    ['เงินเดือน', '/payroll'],
    ['คลังสินค้า', '/inventory'],
    ['บันทึกการใช้งาน', '/audit'],
  ]) {
    const res = await get(path);
    check(`เปิดหน้า${label}ได้`, res.status === 200, `HTTP ${res.status}`);
  }

  const settings = await get('/settings');
  check('เข้าหน้าตั้งค่าระบบไม่ได้', settings.status === 307 || settings.status === 302, `HTTP ${settings.status}`);

  // เขียนไม่ได้จริงในระดับ API
  const writeAttempts = [
    ['สร้างเอกสารขาย', '/api/sales', 'POST', { docType: 'quotation', customerName: 'x', items: [] }],
    ['เปิดบัญชีผู้ตรวจคนอื่น', '/api/auditors', 'POST', { email: 'a@b.co', fullName: 'x', password: PASSWORD }],
    ['เพิ่มรายการในคลัง', '/api/inventory', 'POST', { sku: 'X', name: 'x' }],
    ['เพิ่มพนักงาน', '/api/employees', 'POST', { firstName: 'x', lastName: 'y' }],
  ];
  for (const [label, path, method, payload] of writeAttempts) {
    const res = await call(auditorCookie)(path, method, payload);
    check(`${label}ไม่ได้ (403)`, res.status === 403, `HTTP ${res.status}`);
  }

  const exportRes = await fetch(`${BASE}/api/export?type=sales`, { headers: { cookie: auditorCookie } });
  check('ดาวน์โหลดเอกสารขายเป็น Excel ได้ (งานตรวจสอบ)', exportRes.ok, `HTTP ${exportRes.status}`);
}

// ---- 4. หมดอายุแล้วเข้าไม่ได้ ---------------------------------------------------------
console.log('\n4) วันหมดอายุ');
await db.query(`UPDATE users SET "accessExpiresAt" = now() - interval '1 day' WHERE id = $1`, [auditorId]);
const expiredLogin = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
});
const expiredData = await expiredLogin.json();
check('บัญชีที่หมดอายุ เข้าสู่ระบบไม่ได้', !expiredLogin.ok && expiredData.error?.includes('หมดระยะเวลา'), expiredData.error);

const extend = await ownerCall('/api/auditors', 'PATCH', { id: auditorId, action: 'extend', days: 60 });
const extendData = await extend.json();
check('ต่ออายุได้', extend.ok && extendData.auditor?.daysLeft >= 59, JSON.stringify(extendData).slice(0, 160));
check('ต่ออายุแล้วกลับมาใช้งานได้', Boolean(await login(email, PASSWORD)));

const revoke = await ownerCall('/api/auditors', 'PATCH', { id: auditorId, action: 'revoke' });
check('ปิดสิทธิ์ทันทีได้', revoke.ok, `HTTP ${revoke.status}`);
check('ปิดสิทธิ์แล้วเข้าไม่ได้', !(await login(email, PASSWORD)));

// ---- 5. หน้าเว็บ -------------------------------------------------------------------
console.log('\n5) หน้าตั้งค่า');
const settingsPage = await (await fetch(`${BASE}/settings`, { headers: { cookie: owner } })).text();
check('หน้าตั้งค่ามีการ์ดบัญชีผู้ตรวจบัญชี', settingsPage.includes('บัญชีผู้ตรวจบัญชี'));
check('อธิบายว่าอ่านได้อย่างเดียว', settingsPage.includes('อ่านได้อย่างเดียวทุกหน้า'));

// ---- เก็บกวาด ---------------------------------------------------------------------
await db.query(`DELETE FROM refresh_tokens WHERE "userId" IN (SELECT id FROM users WHERE email LIKE 'auditor-test-%')`);
await db.query(`DELETE FROM audit_logs WHERE "userId" IN (SELECT id FROM users WHERE email LIKE 'auditor-test-%')`);
await db.query(`DELETE FROM users WHERE email LIKE 'auditor-test-%'`);
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
