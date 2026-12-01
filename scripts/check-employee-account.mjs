/**
 * ตรวจการเปิดบัญชีเข้าระบบให้พนักงานใหม่
 *   node scripts/check-employee-account.mjs
 *
 * สร้างบัญชีทดสอบขึ้นเอง ไม่พึ่งรหัสผ่านของบัญชีจริงในระบบ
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
const PASSWORD = 'EmpAcct2569test';
const NEW_PASSWORD = 'FreshStaff2569';
const hash = await bcrypt.hash(PASSWORD, 10);

await db.query(`DELETE FROM employees WHERE "employeeCode" LIKE 'EACC-%'`);
await db.query(`DELETE FROM users WHERE email LIKE 'empacct-%@example.com'`);

const { rows: [company] } = await db.query(`SELECT id FROM companies WHERE "isActive" ORDER BY code LIMIT 1`);

const makeUser = async (role) => {
  const email = `empacct-${role}-${stamp}@example.com`;
  const { rows: [row] } = await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, now(), now())
     RETURNING id`,
    [company.id, email, `ทดสอบเปิดบัญชี (${role})`, role, hash]
  );
  return { id: row.id, email };
};

const admin = await makeUser('admin');
const { rows: [employee] } = await db.query(
  `INSERT INTO employees (id, "companyId", "employeeCode", "firstName", "lastName", "personalEmail",
                          "employmentType", "isActive", "createdAt", "updatedAt")
   VALUES (gen_random_uuid(), $1, $2, 'สมหญิง', 'ใจดี', $3, 'fulltime', true, now(), now())
   RETURNING id`,
  [company.id, `EACC-${stamp}`, `somying-${stamp}@example.com`]
);

const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

const cookie = await login(admin.email, PASSWORD);
if (!cookie) {
  console.error('เข้าสู่ระบบด้วยบัญชีทดสอบไม่สำเร็จ');
  await db.end();
  process.exitCode = 1;
} else {
  const api = (p, init = {}) => fetch(`${BASE}${p}`, { ...init, headers: { cookie, ...(init.headers ?? {}) } });
  const post = (p, body) =>
    api(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const endpoint = `/api/employees/${employee.id}/account`;

  console.log('\n1) ข้อมูลตั้งต้นของฟอร์ม');
  const info = await (await api(endpoint)).json();
  check('พนักงานใหม่ยังไม่มีบัญชี', info.account?.hasAccount === false);
  check('ระบบเดาอีเมลจากข้อมูลพนักงานให้', info.suggestion?.email === `somying-${stamp}@example.com`);
  check('ระบบเดาชื่อผู้ใช้จากรหัสพนักงานให้', Boolean(info.suggestion?.username));
  check('ระบบบอกชื่อ-นามสกุลของพนักงาน', info.suggestion?.fullName === 'สมหญิง ใจดี');
  check('มีรายชื่อตำแหน่งให้เลือก', Array.isArray(info.assignableRoles) && info.assignableRoles.length > 0);
  check(
    'แอดมินตั้งตำแหน่งบริหารให้ใครไม่ได้',
    !info.assignableRoles?.some((r) => r.key === 'management' || r.key === 'owner'),
    JSON.stringify(info.assignableRoles)
  );
  check('ตำแหน่งมีป้ายชื่อภาษาไทย', Boolean(info.assignableRoles?.[0]?.label));

  console.log('\n2) ค่าที่กรอกไม่ถูกต้อง');
  const email = `newstaff-${stamp}@example.com`;
  const cases = [
    ['อีเมลผิดรูปแบบ', { email: 'ไม่ใช่อีเมล', password: NEW_PASSWORD, role: 'employee' }],
    ['รหัสผ่านสั้นเกินไป', { email, password: 'sh0rt', role: 'employee' }],
    ['รหัสผ่านเป็นตัวเลขล้วน', { email, password: '12345678', role: 'employee' }],
    ['ชื่อผู้ใช้มีอักขระต้องห้าม', { email, username: 'ชื่อไทย', password: NEW_PASSWORD, role: 'employee' }],
    ['ตำแหน่งที่ไม่มีจริง', { email, password: NEW_PASSWORD, role: 'superadmin' }],
  ];
  for (const [label, body] of cases) {
    const res = await post(endpoint, body);
    check(label, res.status === 400, `HTTP ${res.status}`);
  }
  const tooHigh = await post(endpoint, { email, password: NEW_PASSWORD, role: 'management' });
  check('แอดมินตั้งตำแหน่งบริหารไม่ได้', tooHigh.status === 403, `HTTP ${tooHigh.status}`);

  console.log('\n3) สร้างบัญชีจริง');
  const created = await post(endpoint, {
    email,
    username: `newstaff${stamp}`,
    password: NEW_PASSWORD,
    role: 'employee',
  });
  const createdBody = await created.json();
  check('สร้างบัญชีสำเร็จ', created.status === 201, `HTTP ${created.status} ${createdBody.error ?? ''}`);

  const after = await (await api(endpoint)).json();
  check('บัญชีถูกผูกกับพนักงานคนนี้', after.account?.hasAccount === true);
  check('อีเมลเข้าระบบตรงกับที่ตั้งไว้', after.account?.email === email);
  check('ตำแหน่งเป็นพนักงาน', after.account?.role === 'employee');

  const staffCookie = await login(email, NEW_PASSWORD);
  check('พนักงานใหม่เข้าสู่ระบบได้ทันที', Boolean(staffCookie));
  check(
    'เข้าระบบด้วยชื่อผู้ใช้ก็ได้',
    Boolean(await login(`newstaff${stamp}`, NEW_PASSWORD))
  );

  const dup = await post(endpoint, { email: `another-${stamp}@example.com`, password: NEW_PASSWORD, role: 'employee' });
  check('สร้างบัญชีซ้ำให้คนเดิมไม่ได้', dup.status === 409, `HTTP ${dup.status}`);

  // audit ผูกกับ user ที่เพิ่งสร้าง ไม่ใช่พนักงาน — ค้นจากรหัสพนักงานที่บันทึกไว้ใน after
  const { rows: audits } = await db.query(
    `SELECT "after" FROM audit_logs
      WHERE action = 'user.account.create' AND "after"->>'employeeCode' = $1`,
    [`EACC-${stamp}`]
  );
  check('บันทึก audit log ไว้', audits.length >= 1, `${audits.length} แถว`);
  check(
    'audit log ไม่เก็บรหัสผ่าน',
    !JSON.stringify(audits[0]?.after ?? {}).includes(NEW_PASSWORD)
  );

  console.log('\n4) หน้าจอ');
  const emptyEmployee = await db.query(
    `INSERT INTO employees (id, "companyId", "employeeCode", "firstName", "lastName",
                            "employmentType", "isActive", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, 'ยังไม่มี', 'บัญชี', 'fulltime', true, now(), now())
     RETURNING id`,
    [company.id, `EACC-${stamp}B`]
  );
  const page = await api(`/employees/${emptyEmployee.rows[0].id}`);
  const html = Buffer.from(await page.arrayBuffer()).toString('utf8');
  check('หน้าโปรไฟล์พนักงานเปิดได้', page.status === 200, `HTTP ${page.status}`);
  check('มีแท็บบัญชีและสิทธิ์', html.includes('บัญชีและสิทธิ์'));

  // ---- เก็บกวาด ----
  await db.query(
    `DELETE FROM audit_logs WHERE action = 'user.account.create' AND "after"->>'employeeCode' = $1`,
    [`EACC-${stamp}`]
  );
  await db.query(`DELETE FROM employees WHERE "employeeCode" LIKE 'EACC-%'`);
  await db.query(`DELETE FROM users WHERE email LIKE 'empacct-%@example.com' OR email = $1`, [email]);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
