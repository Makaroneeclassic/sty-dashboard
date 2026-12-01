/**
 * ตรวจการแยกสิทธิ์รถตู้ / หม้อโปรด และสิทธิ์ "งานที่ต้องทำ" ของคนขับ
 *   node scripts/check-van-permissions.mjs
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { PERMISSIONS, PERMISSION_GROUPS, PERMISSION_LABELS, can, scopeOf } from '../lib/rbac.js';
import { visibleNav, permissionForPath } from '../lib/nav.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

// ---- 1. ตารางสิทธิ์ ---------------------------------------------------------
console.log('\n1) สิทธิ์ที่เพิ่มเข้ามา');
for (const key of ['van.view', 'van.jobs', 'van.revenue', 'van.manage', 'catering.view', 'catering.manage']) {
  check(`มีสิทธิ์ ${key}`, Boolean(PERMISSIONS[key]), 'ไม่มีในตาราง');
  check(`${key} มีป้ายชื่อไทย`, Boolean(PERMISSION_LABELS[key]));
}
check('รถตู้กับหม้อโปรดแยกกลุ่มกันในหน้าตั้งค่า',
  PERMISSION_GROUPS.some((g) => g.key === 'van') && PERMISSION_GROUPS.some((g) => g.key === 'catering'));
check('กลุ่มรถตู้มีครบ 4 สิทธิ์',
  PERMISSION_GROUPS.find((g) => g.key === 'van')?.items.length === 4);
check('พนักงานทั่วไปไม่ได้สิทธิ์รถตู้ติดตัว', can('employee', 'van.view') === false);
check('พนักงานทั่วไปไม่ได้สิทธิ์หม้อโปรดติดตัว', can('employee', 'catering.view') === false);
check('บริหารเห็นทุกบริษัท', scopeOf('management', 'van.view') === 'all');
check('แอดมินเห็นเฉพาะบริษัทตัวเอง', scopeOf('admin', 'van.view') === 'own');
check('ผู้ตรวจบัญชีดูรายได้รถตู้ได้', can('auditor', 'van.revenue'));
check('ผู้ตรวจบัญชีแก้ข้อมูลรถตู้ไม่ได้', can('auditor', 'van.manage') === false);

// ---- 2. เมนูและด่านหน้า ------------------------------------------------------
console.log('\n2) เมนูและการกันหน้า');
const driver = { role: 'employee', perms: { 'van.jobs': 'own' } };
const nav = visibleNav(driver, can);
const links = nav.flatMap((s) => s.items.map((i) => i.href));
check('คนขับเห็นเมนูรถตู้', links.includes('/van'), links.join(', '));
check('คนขับไม่เห็นเมนูหม้อโปรด', !links.includes('/catering'));
check('เปิด /van ได้ด้วยสิทธิ์ van.jobs', permissionForPath('/van').includes('van.jobs'));
check('/catering ใช้สิทธิ์ของตัวเอง', permissionForPath('/catering').includes('catering.view'));

const cateringOnly = { role: 'employee', perms: { 'catering.view': 'own' } };
const cateringLinks = visibleNav(cateringOnly, can).flatMap((s) => s.items.map((i) => i.href));
check('คนหม้อโปรดเห็นเมนูหม้อโปรด', cateringLinks.includes('/catering'));
check('คนหม้อโปรดไม่เห็นเมนูรถตู้', !cateringLinks.includes('/van'));

// ---- 3. ยิงจริง -------------------------------------------------------------
console.log('\n3) เข้าถึงจริงตามสิทธิ์');
const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'VanPerm2569';
const hash = await bcrypt.hash(PASSWORD, 10);
await db.query(`DELETE FROM user_permissions WHERE "userId" IN (SELECT id FROM users WHERE email LIKE 'vanperm-%@example.com')`);
await db.query(`DELETE FROM users WHERE email LIKE 'vanperm-%@example.com'`);
// ต้องเป็นบริษัทที่มีข้อมูลรถตู้จริง ไม่งั้นหน้าจะขึ้นสถานะ "ยังไม่มีข้อมูล"
// แล้วแยกไม่ออกว่าที่ไม่เห็นเมนูเป็นเพราะสิทธิ์หรือเพราะไม่มีข้อมูล
const { rows: [company] } = await db.query(
  `SELECT c.id FROM companies c
    WHERE c."isActive"
    ORDER BY (SELECT count(*) FROM van_bookings b WHERE b."companyId" = c.id) DESC, c.code
    LIMIT 1`
);

/** สร้างพนักงานที่ได้สิทธิ์เฉพาะที่ระบุ — เลียนแบบการติ๊กสวิตช์ในหน้าจัดการพนักงาน */
const makeUserWith = async (tag, grants) => {
  const email = `vanperm-${tag}-${stamp}@example.com`;
  const { rows: [u] } = await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, 'employee', 'active', $4, now(), now()) RETURNING id`,
    [company.id, email, `ทดสอบสิทธิ์ ${tag}`, hash]
  );
  for (const [permission, scope] of Object.entries(grants)) {
    await db.query(
      `INSERT INTO user_permissions (id, "userId", permission, effect, scope, reason, "grantedById", "createdAt", "updatedAt")
       VALUES (gen_random_uuid(), $1, $2, 'grant', $3, 'ทดสอบ', $1, now(), now())`,
      [u.id, permission, scope]
    );
  }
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

const driverCookie = await login(await makeUserWith('driver', { 'van.jobs': 'own' }));
const cookCookie = await login(await makeUserWith('cook', { 'catering.view': 'own' }));

if (!driverCookie || !cookCookie) {
  console.error('เข้าสู่ระบบด้วยบัญชีทดสอบไม่สำเร็จ');
  await db.end();
  process.exitCode = 1;
} else {
  const get = (cookie, path) => fetch(`${BASE}${path}`, { headers: { cookie }, redirect: 'manual' });

  // --- 3.1 คนขับ ---
  const vanPage = await get(driverCookie, '/van');
  check('คนขับเปิดหน้ารถตู้ได้', vanPage.status === 200, `HTTP ${vanPage.status}`);
  const vanHtml = Buffer.from(await vanPage.arrayBuffer()).toString('utf8');
  check('คนขับเห็นหัวข้องานที่ต้องทำ', vanHtml.includes('งานที่ต้องทำ'));
  check('คนขับไม่เห็นรายได้เดือนนี้', !vanHtml.includes('รายได้เดือนนี้'));
  check('คนขับไม่เห็นกำไรเดือนนี้', !vanHtml.includes('กำไรเดือนนี้'));
  check('คนขับไม่เห็นหัวข้อรายได้–กำไร', !vanHtml.includes('รายได้–กำไร'));
  check('คนขับไม่เห็นหัวข้อซ่อมบำรุง', !vanHtml.includes('ซ่อมบำรุง'));

  const cateringForDriver = await get(driverCookie, '/catering');
  check('คนขับเข้าหน้าหม้อโปรดไม่ได้', cateringForDriver.status === 307, `HTTP ${cateringForDriver.status}`);
  const cateringApi = await get(driverCookie, '/api/catering/orders');
  check('คนขับเรียก API หม้อโปรดไม่ได้', [401, 403].includes(cateringApi.status), `HTTP ${cateringApi.status}`);

  // --- 3.2 คนหม้อโปรด ---
  const cateringPage = await get(cookCookie, '/catering');
  check('คนหม้อโปรดเปิดหน้าหม้อโปรดได้', cateringPage.status === 200, `HTTP ${cateringPage.status}`);
  const vanForCook = await get(cookCookie, '/van');
  check('คนหม้อโปรดเข้าหน้ารถตู้ไม่ได้', vanForCook.status === 307, `HTTP ${vanForCook.status}`);
  const vanApi = await get(cookCookie, '/api/van/cars');
  check('คนหม้อโปรดเรียก API รถตู้ไม่ได้', [401, 403, 405].includes(vanApi.status), `HTTP ${vanApi.status}`);

  // --- 3.3 หน้าจัดการสิทธิ์ ---
  const { rows: [emp] } = await db.query(
    `SELECT id FROM employees WHERE "companyId" = $1 AND "isActive" LIMIT 1`, [company.id]
  );
  if (emp) {
    const admin = await login(await makeUserWith('admin', {}));
    await db.query(`UPDATE users SET role = 'admin' WHERE email LIKE $1`, [`vanperm-admin-${stamp}%`]);
    const adminCookie = await login(`vanperm-admin-${stamp}@example.com`);
    if (adminCookie) {
      const cat = await (await get(adminCookie, `/api/employees/${emp.id}/account`)).json();
      const groups = cat.catalogue?.groups ?? [];
      check('หน้าจัดการพนักงานมีกลุ่มรถตู้', groups.some((g) => g.key === 'van'));
      check('หน้าจัดการพนักงานมีกลุ่มหม้อโปรด', groups.some((g) => g.key === 'catering'));
      check('ไม่มีสิทธิ์รวมรถตู้+หม้อโปรดในกลุ่มโมดูลธุรกิจแล้ว',
        !groups.find((g) => g.key === 'business')?.items.includes('integration.view'));
    }
  }

  // ---- เก็บกวาด ----
  await db.query(`DELETE FROM user_permissions WHERE "userId" IN (SELECT id FROM users WHERE email LIKE 'vanperm-%@example.com')`);
  await db.query(`DELETE FROM audit_logs WHERE "userId" IN (SELECT id FROM users WHERE email LIKE 'vanperm-%@example.com')`);
  await db.query(`DELETE FROM users WHERE email LIKE 'vanperm-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
