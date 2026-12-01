/**
 * ตรวจการเพิ่ม/แก้/ลบแผนก และการเชื่อมกับข้อมูลพนักงาน
 *   node scripts/check-departments.mjs
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'Dept2569test';
const hash = await bcrypt.hash(PASSWORD, 10);
await db.query(`DELETE FROM departments WHERE name LIKE 'แผนกทดสอบ%'`);
await db.query(`DELETE FROM users WHERE email LIKE 'dept-%@example.com'`);
const { rows: [company] } = await db.query(`SELECT id FROM companies WHERE "isActive" ORDER BY code LIMIT 1`);

const makeUser = async (role) => {
  const email = `dept-${role}-${stamp}@example.com`;
  await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, now(), now())`,
    [company.id, email, `ทดสอบแผนก (${role})`, role, hash]
  );
  return email;
};
const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

const adminCookie = await login(await makeUser('admin'));
const staffCookie = await login(await makeUser('employee'));

if (!adminCookie || !staffCookie) {
  console.error('เข้าสู่ระบบด้วยบัญชีทดสอบไม่สำเร็จ');
  await db.end();
  process.exitCode = 1;
} else {
  const call = (cookie, path, init = {}) =>
    fetch(`${BASE}${path}`, {
      ...init,
      headers: { cookie, ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) },
    });
  const json = async (res) => ({ status: res.status, body: await res.json().catch(() => ({})) });

  const made = [];

  console.log('\n1) เพิ่มแผนก');
  const noName = await json(await call(adminCookie, '/api/departments', {
    method: 'POST', body: JSON.stringify({ name: '  ' }),
  }));
  check('ไม่กรอกชื่อ ถูกปฏิเสธ', noName.status === 400, `HTTP ${noName.status}`);

  const staffTry = await call(staffCookie, '/api/departments', {
    method: 'POST', body: JSON.stringify({ name: 'ห้ามผ่าน' }),
  });
  check('พนักงานทั่วไปเพิ่มแผนกไม่ได้', [401, 403].includes(staffTry.status), `HTTP ${staffTry.status}`);

  const created = await json(await call(adminCookie, '/api/departments', {
    method: 'POST', body: JSON.stringify({ name: `แผนกทดสอบ ${stamp}`, code: 'TST', isVideoTeam: false }),
  }));
  check('เพิ่มแผนกได้', created.status === 201, `HTTP ${created.status} ${created.body.error ?? ''}`);
  check('แผนกใหม่ยังไม่มีพนักงาน', created.body.department?.employeeCount === 0);
  if (created.body.department?.id) made.push(created.body.department.id);

  const dupe = await json(await call(adminCookie, '/api/departments', {
    method: 'POST', body: JSON.stringify({ name: `แผนกทดสอบ ${stamp}` }),
  }));
  check('ชื่อแผนกซ้ำ ถูกทัก', dupe.status === 409, `HTTP ${dupe.status}`);

  console.log('\n2) รายการและการแก้ไข');
  const list = await json(await call(adminCookie, '/api/departments'));
  check('ดึงรายการแผนกได้', list.status === 200 && Array.isArray(list.body.departments));
  check('รายการบอกจำนวนพนักงานแต่ละแผนก',
    list.body.departments?.every((d) => typeof d.employeeCount === 'number'));

  const renamed = await json(await call(adminCookie, `/api/departments/${created.body.department.id}`, {
    method: 'PATCH', body: JSON.stringify({ name: `แผนกทดสอบแก้ชื่อ ${stamp}` }),
  }));
  check('แก้ชื่อแผนกได้', renamed.status === 200 && renamed.body.department?.name.includes('แก้ชื่อ'));

  const flagged = await json(await call(adminCookie, `/api/departments/${created.body.department.id}`, {
    method: 'PATCH', body: JSON.stringify({ isVideoTeam: true }),
  }));
  check('ตั้งเป็นทีมตัดต่อได้', flagged.body.department?.isVideoTeam === true);

  const emptyName = await json(await call(adminCookie, `/api/departments/${created.body.department.id}`, {
    method: 'PATCH', body: JSON.stringify({ name: '   ' }),
  }));
  check('แก้ชื่อเป็นค่าว่างไม่ได้', emptyName.status === 400, `HTTP ${emptyName.status}`);

  console.log('\n3) เชื่อมกับข้อมูลพนักงาน');
  const { rows: [emp] } = await db.query(
    `INSERT INTO employees (id, "companyId", "departmentId", "employeeCode", "firstName", "lastName",
                            "employmentType", "isActive", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, 'ทดสอบ', 'แผนก', 'fulltime', true, now(), now())
     RETURNING id`,
    [company.id, created.body.department.id, `DEPT-${stamp}`]
  );

  const afterAssign = await json(await call(adminCookie, '/api/departments'));
  const mine = afterAssign.body.departments?.find((d) => d.id === created.body.department.id);
  check('จำนวนพนักงานอัปเดตตามจริง', mine?.employeeCount === 1, `ได้ ${mine?.employeeCount}`);

  const blocked = await json(await call(adminCookie, `/api/departments/${created.body.department.id}`, {
    method: 'DELETE',
  }));
  check('แผนกที่ยังมีพนักงาน ลบไม่ได้', blocked.status === 409, `HTTP ${blocked.status}`);
  check('บอกจำนวนคนที่ต้องย้ายก่อน', String(blocked.body.error).includes('1 คน'), blocked.body.error);

  // หน้าพนักงานต้องเห็นแผนกใหม่ให้เลือก
  const empPage = await call(adminCookie, `/employees/${emp.id}`);
  const empHtml = Buffer.from(await empPage.arrayBuffer()).toString('utf8');
  check('หน้าพนักงานเปิดได้', empPage.status === 200, `HTTP ${empPage.status}`);
  check('ข้อมูลการจ้างเห็นแผนกที่เพิ่งเพิ่ม', empHtml.includes(`แผนกทดสอบแก้ชื่อ ${stamp}`));

  const listPage = await call(adminCookie, '/employees');
  const listHtml = Buffer.from(await listPage.arrayBuffer()).toString('utf8');
  check('ฟอร์มเพิ่มพนักงานเห็นแผนกที่เพิ่งเพิ่ม', listHtml.includes(`แผนกทดสอบแก้ชื่อ ${stamp}`));

  console.log('\n4) ลบแผนก');
  await db.query(`UPDATE employees SET "departmentId" = NULL WHERE id = $1`, [emp.id]);
  const removed = await json(await call(adminCookie, `/api/departments/${created.body.department.id}`, {
    method: 'DELETE',
  }));
  check('ย้ายคนออกแล้วลบได้', removed.status === 200, `HTTP ${removed.status} ${removed.body.error ?? ''}`);
  const { rows: gone } = await db.query(`SELECT count(*)::int AS n FROM departments WHERE id = $1`,
    [created.body.department.id]);
  check('แผนกถูกลบจริง', gone[0].n === 0);

  const settingsPage = await call(adminCookie, '/settings/company');
  const settingsHtml = Buffer.from(await settingsPage.arrayBuffer()).toString('utf8');
  check('หน้าข้อมูลบริษัทเปิดได้', settingsPage.status === 200, `HTTP ${settingsPage.status}`);
  check('หน้าข้อมูลบริษัทมีส่วนแผนก', settingsHtml.includes('แผนก'));

  // ---- เก็บกวาด ----
  await db.query(`DELETE FROM employees WHERE "employeeCode" LIKE 'DEPT-%'`);
  for (const id of made) await db.query(`DELETE FROM departments WHERE id = $1`, [id]).catch(() => {});
  await db.query(`DELETE FROM departments WHERE name LIKE 'แผนกทดสอบ%'`);
  await db.query(`DELETE FROM audit_logs WHERE action LIKE 'department.%'
                    AND "createdAt" > now() - interval '10 minutes'`);
  await db.query(`DELETE FROM users WHERE email LIKE 'dept-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
