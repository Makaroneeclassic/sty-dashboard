/**
 * ตั้งชื่อผู้ใช้และรหัสผ่านให้บัญชีหนึ่ง
 *   node scripts/set-login.mjs --email admin@office.local --username admin --password 'รหัสใหม่'
 *
 * มีไว้สำหรับกรณีที่เข้าระบบไม่ได้แล้ว (ลืมรหัส หรือบัญชีถูกล็อก) ซึ่งแก้ผ่านหน้าเว็บ
 * ไม่ได้เพราะต้องล็อกอินก่อน
 *
 * ปลดล็อกและล้างตัวนับที่ใส่รหัสผิดให้ด้วย ไม่งั้นตั้งรหัสใหม่แล้วยังต้องรอหมดเวลาล็อก
 * อยู่ดี ซึ่งเป็นจุดที่คนติดกันบ่อยที่สุดเวลามากู้บัญชี
 */

import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { validatePasswordStrength } from '../lib/auth.js';
import { openDb } from './test-login.mjs';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

const email = arg('email');
const username = arg('username');
const password = arg('password');

if (!email || !password) {
  console.error('\nใช้: node scripts/set-login.mjs --email <อีเมล> [--username <ชื่อผู้ใช้>] --password <รหัสผ่าน>\n');
  process.exit(1);
}

const problems = validatePasswordStrength(password);
if (problems.length > 0) {
  console.error(`\nรหัสผ่านไม่ผ่านเกณฑ์: ${problems.join(' · ')}\n`);
  process.exit(1);
}

const db = openDb();
await db.connect();

try {
  const { rows: [user] } = await db.query(
    `SELECT id, email, username, role, status FROM users WHERE lower(email) = lower($1)`,
    [email]
  );
  if (!user) {
    console.error(`\nไม่พบบัญชี ${email}\n`);
    process.exit(1);
  }

  // ชื่อผู้ใช้ต้องไม่ชนกับบัญชีอื่น ไม่งั้นตอนล็อกอินจะไม่รู้ว่าหมายถึงใคร
  if (username) {
    const { rows: taken } = await db.query(
      `SELECT email FROM users WHERE lower(username) = lower($1) AND id <> $2`,
      [username, user.id]
    );
    if (taken.length > 0) {
      console.error(`\nชื่อผู้ใช้ "${username}" ถูกใช้โดย ${taken[0].email} อยู่แล้ว\n`);
      process.exit(1);
    }
  }

  const hash = await bcrypt.hash(password, 10);
  await db.query(
    `UPDATE users
        SET "passwordHash" = $1,
            username = COALESCE($2, username),
            "failedLoginCount" = 0,
            "lockedUntil" = NULL,
            status = CASE WHEN status = 'invited' THEN 'active' ELSE status END,
            "updatedAt" = now()
      WHERE id = $3`,
    [hash, username ?? null, user.id]
  );

  const { rows: [after] } = await db.query(
    `SELECT email, username, role, status FROM users WHERE id = $1`, [user.id]
  );
  console.log(
    `\nตั้งค่าเรียบร้อย\n` +
    `  อีเมล        ${after.email}\n` +
    `  ชื่อผู้ใช้     ${after.username ?? '(ไม่ได้ตั้ง)'}\n` +
    `  บทบาท        ${after.role} · ${after.status}\n` +
    `  เข้าระบบได้ด้วยชื่อผู้ใช้หรืออีเมลก็ได้ · ปลดล็อกและล้างตัวนับรหัสผิดแล้ว\n`
  );
} finally {
  await db.end();
}
