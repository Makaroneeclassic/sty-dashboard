/**
 * ตรวจการอัปโหลดรูปประกอบ (รูปพนักงาน · รูปสินค้า)
 *   node scripts/check-photos.mjs
 *
 * ต้องมีเซิร์ฟเวอร์รันอยู่ที่ BASE และบัญชีเจ้าของตาม seed
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const EMAIL = process.env.LOGIN_EMAIL ?? TEST_OWNER.email;
const PASSWORD = process.env.LOGIN_PASSWORD ?? TEST_OWNER.password;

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

// รูป PNG 8×8 สีเดียว — ผ่านข้อจำกัดขนาดขั้นต่ำของบริการภายนอกที่เข้มกว่าเรา
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFklEQVR42mNk+M9QzzCKRsEoGgWjAAB1WwPtd0Y+CQAAAABJRU5ErkJggg==',
  'base64'
);

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
console.log(`\nเข้าสู่ระบบ: HTTP ${login.status}`);
if (!login.ok) process.exit(1);
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
const api = (p, i = {}) =>
  fetch(`${BASE}${p}`, { ...i, headers: { cookie, ...(i.headers ?? {}) }, redirect: 'manual' });

const upload = async (purpose, blob, name) => {
  const form = new FormData();
  form.append('file', blob, name);
  form.append('purpose', purpose);
  const res = await api('/api/uploads/photo', { method: 'POST', body: form });
  return { res, data: await res.json() };
};

// ---- 1. อัปโหลด --------------------------------------------------------------
console.log('\n1) อัปโหลดรูป');
const emp = await upload('employee', new Blob([PNG], { type: 'image/png' }), 'me.png');
check('รูปพนักงานอัปโหลดได้', emp.res.status === 201, JSON.stringify(emp.data).slice(0, 140));
check('key อยู่ใต้ photos/employee', emp.data.key?.includes('/photos/employee/'), emp.data.key);

const inv = await upload('inventory', new Blob([PNG], { type: 'image/png' }), 'item.png');
check('รูปสินค้าอัปโหลดได้', inv.res.status === 201, JSON.stringify(inv.data).slice(0, 140));

// ---- 2. การตรวจไฟล์ ----------------------------------------------------------
console.log('\n2) การตรวจไฟล์');
const bad = await upload('employee', new Blob([Buffer.from('x')], { type: 'text/plain' }), 'a.txt');
check('ไฟล์ที่ไม่ใช่รูปถูกปฏิเสธ', bad.res.status === 400, `HTTP ${bad.res.status}`);

const wrongPurpose = await upload('anything', new Blob([PNG], { type: 'image/png' }), 'a.png');
check('purpose ที่ไม่รู้จักถูกปฏิเสธ', wrongPurpose.res.status === 400, `HTTP ${wrongPurpose.res.status}`);

// ---- 3. เปิดดูรูป -------------------------------------------------------------
console.log('\n3) เปิดดูรูป');
const view = await api(emp.data.url);
check('เปิดรูปได้', [200, 302].includes(view.status), `HTTP ${view.status}`);

const other = await api('/api/files/company/00000000-0000-4000-8000-000000000000/photos/employee/x.png');
check('รูปของบริษัทอื่นเข้าไม่ได้', [403, 404].includes(other.status), `HTTP ${other.status}`);

// ---- 4. ผูกกับข้อมูลจริง ------------------------------------------------------
console.log('\n4) บันทึกกับข้อมูล');
const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();
const { rows } = await db.query(`SELECT id FROM employees WHERE "isActive" = true LIMIT 1`);
const employeeId = rows[0]?.id;

if (employeeId) {
  const patch = await api(`/api/employees/${employeeId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ photoKey: emp.data.key }),
  });
  const patched = await patch.json();
  check('บันทึกรูปกับพนักงานได้', patch.ok, JSON.stringify(patched).slice(0, 140));
  check('ฐานข้อมูลเก็บ key ที่ถูกต้อง', patched.employee?.photoKey === emp.data.key, patched.employee?.photoKey);

  const strayKey = await api(`/api/employees/${employeeId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ photoKey: 'company/other/photos/employee/x.png' }),
  });
  check('key นอกบริษัทถูกปฏิเสธ', strayKey.status === 400, `HTTP ${strayKey.status}`);

  await api(`/api/employees/${employeeId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ photoKey: '' }),
  });
} else {
  console.log('  – ข้ามการตรวจพนักงาน (ไม่มีข้อมูลพนักงาน)');
}

const sku = `TEST-IMG-${Date.now().toString().slice(-6)}`;
const itemRes = await api('/api/inventory', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sku, name: 'สินค้าทดสอบรูป', imageKey: inv.data.key }),
});
const itemData = await itemRes.json();
check('สร้างรายการคลังพร้อมรูปได้', itemRes.status === 201, JSON.stringify(itemData).slice(0, 140));
check('รายการเก็บ key รูปไว้', itemData.item?.imageKey === inv.data.key, itemData.item?.imageKey);

const listed = await (await api('/api/inventory')).json();
const found = listed.items?.find((i) => i.sku === sku);
check('รายการในลิสต์มี imageUrl', Boolean(found?.imageUrl), JSON.stringify(found ?? {}).slice(0, 140));

// ล้างของที่สร้างไว้ระหว่างทดสอบ
if (itemData.item?.id) await db.query(`DELETE FROM inventory_items WHERE id = $1`, [itemData.item.id]);
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
