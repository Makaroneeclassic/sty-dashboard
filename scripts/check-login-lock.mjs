/**
 * ตรวจการเข้าสู่ระบบและการล็อกหลังใส่รหัสผิด
 *   node scripts/check-login-lock.mjs
 *
 * สองเรื่องที่ตรวจ:
 *   1. เข้าระบบได้ทั้งด้วยชื่อผู้ใช้และอีเมล
 *   2. ใส่รหัสผิดครบ 5 ครั้งแล้วถูกล็อก และข้อความบอกเวลารอตรงกับที่ตั้งไว้จริง
 *
 * ใช้บัญชีทดสอบที่สร้างเอง ไม่แตะบัญชีจริง — การทดสอบเรื่องนี้ต้องใส่รหัสผิดจนโดนล็อก
 * ซึ่งถ้าเผลอทำกับบัญชีของผู้ใช้ เขาจะเข้าระบบไม่ได้ทันที
 */

import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import bcrypt from 'bcryptjs';
import { openDb } from './test-login.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

const login = (identifier, password) =>
  fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });

// ---- 1. ค่าที่ตั้งไว้ในโค้ด ----------------------------------------------------
console.log('\n1) ค่าที่ตั้งไว้');
const src = readFileSync(join(process.cwd(), 'app/api/auth/login/route.js'), 'utf8');
const lockMinutes = Number(/const LOCK_MINUTES = (\d+);/.exec(src)?.[1]);
const maxAttempts = Number(/const MAX_ATTEMPTS = (\d+);/.exec(src)?.[1]);
check('เวลารอหลังใส่รหัสผิดคือ 1 นาที', lockMinutes === 1, `${lockMinutes} นาที`);
check('ล็อกเมื่อผิดครบ 5 ครั้ง', maxAttempts === 5, `${maxAttempts} ครั้ง`);

// ---- 2. บัญชีทดสอบ -------------------------------------------------------------
const db = openDb();
await db.connect();
const EMAIL = 'lock-test@example.com';
const USERNAME = 'locktest';
const PASSWORD = 'LockTest2569';

await db.query(`DELETE FROM users WHERE email = $1`, [EMAIL]);
const { rows: [company] } = await db.query(
  `SELECT id FROM companies WHERE "isActive" ORDER BY code LIMIT 1`
);
await db.query(
  `INSERT INTO users (id, "companyId", email, username, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
   VALUES (gen_random_uuid(), $1, $2, $3, 'ทดสอบการล็อก', 'employee', 'active', $4, now(), now())`,
  [company.id, EMAIL, USERNAME, await bcrypt.hash(PASSWORD, 10)]
);

try {
  // ---- 3. เข้าระบบได้ทั้งสองแบบ ------------------------------------------------
  console.log('\n2) เข้าระบบด้วยชื่อผู้ใช้หรืออีเมล');
  const byEmail = await login(EMAIL, PASSWORD);
  check('เข้าด้วยอีเมลได้', byEmail.ok, `HTTP ${byEmail.status}`);
  const byUsername = await login(USERNAME, PASSWORD);
  check('เข้าด้วยชื่อผู้ใช้ได้', byUsername.ok, `HTTP ${byUsername.status}`);
  // ชื่อผู้ใช้ควรไม่แคร์ตัวพิมพ์ใหญ่เล็ก ไม่งั้นคนที่มือถือขึ้นตัวใหญ่ให้จะเข้าไม่ได้
  const upper = await login(USERNAME.toUpperCase(), PASSWORD);
  check('พิมพ์ชื่อผู้ใช้เป็นตัวใหญ่ก็เข้าได้', upper.ok, `HTTP ${upper.status}`);

  // ---- 4. ใส่รหัสผิดจนโดนล็อก --------------------------------------------------
  console.log('\n3) ใส่รหัสผิดจนถูกล็อก');
  await db.query(`UPDATE users SET "failedLoginCount" = 0, "lockedUntil" = NULL WHERE email = $1`, [EMAIL]);

  let lockedAt = 0;
  let message = '';
  for (let i = 1; i <= maxAttempts + 1; i++) {
    const res = await login(USERNAME, 'รหัสผิดแน่นอน');
    const body = await res.json().catch(() => ({}));
    if (/กรุณารออีก/.test(body.error ?? '')) {
      lockedAt = i;
      message = body.error;
      break;
    }
  }
  check('ผิดครบ 5 ครั้งแล้วถูกล็อกในครั้งที่ 6', lockedAt === maxAttempts + 1, `ถูกล็อกครั้งที่ ${lockedAt}`);
  check('ข้อความบอกให้รอ 1 นาที', /รออีก 1 นาที/.test(message), message);

  // เวลาที่บันทึกไว้ในฐานข้อมูลต้องตรงกับที่ตั้งไว้จริง ไม่ใช่แค่ข้อความสวย
  const { rows: [locked] } = await db.query(
    `SELECT "lockedUntil", "failedLoginCount" FROM users WHERE email = $1`, [EMAIL]
  );
  const waitSeconds = Math.round((new Date(locked.lockedUntil) - Date.now()) / 1000);
  check('เวลาปลดล็อกอยู่ภายใน 1 นาที', waitSeconds > 0 && waitSeconds <= 60, `${waitSeconds} วินาที`);

  // ---- 5. รหัสถูกก็เข้าไม่ได้ระหว่างถูกล็อก ------------------------------------
  const duringLock = await login(USERNAME, PASSWORD);
  const duringBody = await duringLock.json().catch(() => ({}));
  check('ระหว่างถูกล็อก รหัสถูกก็ยังเข้าไม่ได้', !duringLock.ok && /กรุณารออีก/.test(duringBody.error ?? ''),
    duringBody.error ?? `HTTP ${duringLock.status}`);

  // ---- 6. หมดเวลาล็อกแล้วเข้าได้ ------------------------------------------------
  console.log('\n4) หมดเวลาล็อกแล้วเข้าได้เอง');
  /**
   * เร่งเวลาแทนการรอจริง — จุดที่ต้องพิสูจน์คือ "หมดเวลาแล้วปลดล็อกเอง" ไม่ใช่นาฬิกาเดิน
   *
   * ใช้เวลาจากฝั่ง Node ไม่ใช่ now() ของ Postgres เพราะแอปเทียบ lockedUntil กับนาฬิกา
   * ของตัวเอง ส่วนฐานข้อมูลอยู่คนละเครื่อง (สิงคโปร์) นาฬิกาคลาดกันไม่กี่วินาทีก็พอ
   * ทำให้ "ย้อนไป 1 วินาที" ยังนับเป็นอนาคตอยู่ แล้วเทสต์จะล้มโดยที่โค้ดไม่ได้ผิด
   */
  await db.query(`UPDATE users SET "lockedUntil" = $2 WHERE email = $1`, [
    EMAIL,
    new Date(Date.now() - 60_000),
  ]);
  const afterLock = await login(USERNAME, PASSWORD);
  check('พ้นเวลาล็อกแล้วเข้าได้', afterLock.ok, `HTTP ${afterLock.status}`);

  const { rows: [reset] } = await db.query(
    `SELECT "failedLoginCount", "lockedUntil" FROM users WHERE email = $1`, [EMAIL]
  );
  // เข้าได้แล้วต้องล้างตัวนับ ไม่งั้นครั้งหน้าพิมพ์ผิดครั้งเดียวก็โดนล็อกทันที
  check('เข้าสำเร็จแล้วล้างตัวนับรหัสผิด', Number(reset.failedLoginCount) === 0, String(reset.failedLoginCount));
  check('เข้าสำเร็จแล้วล้างเวลาล็อก', reset.lockedUntil === null);

  // ---- 7. บัญชีเจ้าของระบบ ------------------------------------------------------
  console.log('\n5) บัญชีผู้ดูแลระบบ');
  const { rows: [owner] } = await db.query(
    `SELECT username, role, status, "lockedUntil", "failedLoginCount"
       FROM users WHERE lower(email) = 'admin@office.local'`
  );
  check('มีบัญชีผู้ดูแลระบบอยู่', Boolean(owner));
  if (owner) {
    check('ตั้งชื่อผู้ใช้เป็น admin แล้ว', owner.username === 'admin', String(owner.username));
    check('เป็น owner และใช้งานได้', owner.role === 'owner' && owner.status === 'active',
      `${owner.role} · ${owner.status}`);
    check('ไม่ได้ถูกล็อกค้างไว้', owner.lockedUntil === null && Number(owner.failedLoginCount) === 0);
  }
} finally {
  await db.query(`DELETE FROM users WHERE email = $1`, [EMAIL]);
  await db.end();
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
