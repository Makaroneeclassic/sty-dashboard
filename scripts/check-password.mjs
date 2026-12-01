/**
 * ตรวจการเปลี่ยนรหัสผ่านของตัวเองที่หน้าโปรไฟล์
 *   node scripts/check-password.mjs
 *
 * ใช้บัญชีทดสอบที่สร้างขึ้นเอง ไม่แตะรหัสผ่านของบัญชีจริงในระบบ
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';
import bcrypt from 'bcryptjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const EMAIL = `pwtest-${stamp}@example.com`;
const OLD = 'OldPass2569';
const NEW = 'NewPass2569';

await db.query(`DELETE FROM users WHERE email LIKE 'pwtest-%'`);
const { rows: [company] } = await db.query(`SELECT id FROM companies WHERE "isActive" ORDER BY code LIMIT 1`);
const { rows: [user] } = await db.query(
  `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
   VALUES (gen_random_uuid(), $1, $2, 'บัญชีทดสอบรหัสผ่าน', 'employee', 'active', $3, now(), now())
   RETURNING id`,
  [company.id, EMAIL, await bcrypt.hash(OLD, 10)]
);

const login = async (password) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const change = (cookie, body) =>
  fetch(`${BASE}/api/profile/password`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

// ---- 1. ตรวจความถูกต้องก่อนเปลี่ยน ------------------------------------------------
console.log('\n1) กติกาก่อนเปลี่ยนรหัส');
const cookie = await login(OLD);
check('เข้าสู่ระบบด้วยรหัสเดิมได้', Boolean(cookie));

const anon = await fetch(`${BASE}/api/profile/password`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ currentPassword: OLD, newPassword: NEW, confirmPassword: NEW }),
});
check('ไม่ได้เข้าสู่ระบบ เปลี่ยนไม่ได้', anon.status === 401, `HTTP ${anon.status}`);

const cases = [
  ['ไม่กรอกรหัสปัจจุบัน', { currentPassword: '', newPassword: NEW, confirmPassword: NEW }, 'กรุณากรอกรหัสผ่านปัจจุบัน'],
  ['รหัสปัจจุบันผิด', { currentPassword: 'ผิดแน่นอน123', newPassword: NEW, confirmPassword: NEW }, 'ไม่ถูกต้อง'],
  ['ยืนยันไม่ตรงกัน', { currentPassword: OLD, newPassword: NEW, confirmPassword: 'AnotherPass2569' }, 'ไม่ตรงกัน'],
  ['รหัสใหม่สั้นเกิน', { currentPassword: OLD, newPassword: 'Ab1', confirmPassword: 'Ab1' }, '8 ตัวอักษร'],
  ['รหัสใหม่ไม่มีตัวเลข', { currentPassword: OLD, newPassword: 'OnlyLetters', confirmPassword: 'OnlyLetters' }, 'ตัวเลข'],
  ['รหัสใหม่ซ้ำกับเดิม', { currentPassword: OLD, newPassword: OLD, confirmPassword: OLD }, 'ซ้ำกับรหัสผ่านเดิม'],
];
for (const [label, body, expect] of cases) {
  const res = await change(cookie, body);
  const data = await res.json();
  check(`${label} ถูกปฏิเสธ`, res.status === 400 && String(data.error).includes(expect), `HTTP ${res.status} ${data.error}`);
}

check('รหัสเดิมยังใช้เข้าระบบได้ (ยังไม่ถูกเปลี่ยน)', Boolean(await login(OLD)));

// ---- 2. เปลี่ยนสำเร็จ ----------------------------------------------------------
console.log('\n2) เปลี่ยนรหัสผ่านสำเร็จ');
// เข้าสู่ระบบจากอีกเครื่องหนึ่ง เพื่อดูว่าถูกตัดจริงไหม
const otherDevice = await login(OLD);
check('มีเซสชันของอีกเครื่องอยู่', Boolean(otherDevice));

const okRes = await change(cookie, { currentPassword: OLD, newPassword: NEW, confirmPassword: NEW });
const okData = await okRes.json();
check('เปลี่ยนรหัสผ่านสำเร็จ', okRes.ok, JSON.stringify(okData).slice(0, 160));
check('บอกว่าตัดอุปกรณ์อื่นไปกี่เครื่อง', Number(okData.revoked) >= 1, String(okData.revoked));

check('รหัสเดิมใช้ไม่ได้แล้ว', !(await login(OLD)));
check('รหัสใหม่ใช้ได้', Boolean(await login(NEW)));

const { rows: [stored] } = await db.query(`SELECT "passwordHash" FROM users WHERE id = $1`, [user.id]);
check('เก็บเป็นแฮช ไม่ใช่รหัสผ่านตรง ๆ', !stored.passwordHash.includes(NEW) && stored.passwordHash.startsWith('$2'));

// เครื่องอื่นต่ออายุ token ไม่ได้แล้ว
const refresh = await fetch(`${BASE}/api/auth/refresh`, { method: 'POST', headers: { cookie: otherDevice } });
check('เครื่องอื่นต่ออายุเซสชันไม่ได้', !refresh.ok, `HTTP ${refresh.status}`);

// ---- 3. ไม่ตัดเครื่องอื่นเมื่อไม่ได้เลือก -----------------------------------------
console.log('\n3) เลือกไม่ตัดอุปกรณ์อื่น');
const a = await login(NEW);
const b = await login(NEW);
const keepRes = await change(a, {
  currentPassword: NEW,
  newPassword: OLD,
  confirmPassword: OLD,
  signOutOthers: false,
});
const keepData = await keepRes.json();
check('เปลี่ยนได้โดยไม่ตัดเครื่องอื่น', keepRes.ok && keepData.revoked === 0, JSON.stringify(keepData).slice(0, 140));
const stillOk = await fetch(`${BASE}/api/auth/refresh`, { method: 'POST', headers: { cookie: b } });
check('เครื่องอื่นยังใช้งานต่อได้', stillOk.ok, `HTTP ${stillOk.status}`);

// ---- 4. บันทึกลง audit --------------------------------------------------------
console.log('\n4) บันทึกการตรวจสอบ');
const { rows: logs } = await db.query(
  `SELECT action, after::text AS after FROM audit_logs WHERE "userId" = $1 ORDER BY "createdAt" DESC LIMIT 10`,
  [user.id]
);
check('บันทึกการเปลี่ยนรหัสไว้', logs.some((l) => l.action === 'profile.password.change'), logs.map((l) => l.action).join(', '));
check('บันทึกครั้งที่กรอกรหัสเดิมผิดไว้ด้วย', logs.some((l) => l.action === 'profile.password.failed'));
check(
  'ไม่มีรหัสผ่านอยู่ในบันทึก',
  logs.every((l) => !String(l.after ?? '').includes(NEW) && !String(l.after ?? '').includes(OLD)),
  logs.map((l) => l.after).join(' ').slice(0, 160)
);

// ---- 5. หน้าเว็บ --------------------------------------------------------------
console.log('\n5) หน้าโปรไฟล์');
const owner = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: TEST_OWNER.email, password: TEST_OWNER.password }),
});
const ownerCookie = (owner.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
const page = await (await fetch(`${BASE}/profile`, { headers: { cookie: ownerCookie } })).text();
check('หน้าโปรไฟล์มีส่วนรหัสผ่าน', page.includes('เปลี่ยนรหัสผ่าน'));
check('อธิบายว่าต้องใช้รหัสปัจจุบัน', page.includes('รหัสผ่านปัจจุบัน'));

// ---- เก็บกวาด -----------------------------------------------------------------
await db.query(`DELETE FROM refresh_tokens WHERE "userId" = $1`, [user.id]);
await db.query(`DELETE FROM audit_logs WHERE "userId" = $1`, [user.id]);
await db.query(`DELETE FROM users WHERE id = $1`, [user.id]);
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exitCode = fail === 0 ? 0 : 1;
