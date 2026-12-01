/**
 * ตรวจการแก้รหัสบริษัท และชื่อบริษัทที่ส่งออกไปข้างนอก
 *   node scripts/check-company-code.mjs
 *
 * สองเรื่องที่เกี่ยวกัน:
 *   1. รหัสบริษัท (ตัวย่อในวงเล็บ เช่น RUSTY) แก้ได้จากหน้าโปรไฟล์บริษัท
 *   2. ชื่อบริษัทที่แสดง/ส่งออก ต้องอ่านจากฐานข้อมูล ไม่ใช่จาก session
 *
 * ข้อ 2 เป็นบั๊กที่เจอจริง: ข้อความทดสอบที่ส่งเข้ากลุ่ม Telegram ขึ้นชื่อบริษัทเก่า
 * เพราะ session.companyName ถูกฝังไว้ใน token ตอนล็อกอิน เปลี่ยนชื่อบริษัทแล้ว
 * คนที่ยังไม่ออกจากระบบจะพกชื่อเก่าติดตัวไปจนกว่า token จะหมดอายุ
 */

import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { openDb, loginAsTestOwner } from './test-login.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const ROOT = process.cwd();
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const db = openDb();
await db.connect();
const session = await loginAsTestOwner(BASE, { prefix: 'cocode' });

const { rows: [target] } = await db.query(
  `SELECT id, code, name FROM companies WHERE id = $1`, [session.companyId]
);
const originalCode = target.code;

const api = (p, init = {}) =>
  fetch(`${BASE}${p}`, {
    ...init,
    headers: { cookie: session.cookie, 'content-type': 'application/json', ...(init.headers ?? {}) },
  });

try {
  // ---- 1. แก้รหัสบริษัทได้ --------------------------------------------------------
  console.log('\n1) แก้รหัสบริษัท');
  const NEW_CODE = `TEST${Date.now().toString().slice(-4)}`;
  const res = await api(`/api/companies/${target.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ code: NEW_CODE }),
  });
  const body = await res.json();
  check('แก้รหัสได้', res.ok, `HTTP ${res.status} ${JSON.stringify(body).slice(0, 120)}`);
  check('รหัสใหม่ถูกบันทึก', body.company?.code === NEW_CODE, body.company?.code);

  // ตัวพิมพ์เล็กต้องถูกแปลงเป็นใหญ่ ไม่งั้นสองบริษัทที่ต่างกันแค่ตัวพิมพ์จะดูเหมือนกัน
  const lower = await api(`/api/companies/${target.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ code: NEW_CODE.toLowerCase() }),
  });
  const lowerBody = await lower.json();
  check('พิมพ์ตัวเล็กแล้วแปลงเป็นตัวใหญ่ให้', lowerBody.company?.code === NEW_CODE, lowerBody.company?.code);

  // ---- 2. การตรวจก่อนบันทึก -------------------------------------------------------
  console.log('\n2) การตรวจก่อนบันทึก');
  const empty = await api(`/api/companies/${target.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ code: '   ' }),
  });
  check('เว้นว่าง ไม่ผ่าน', empty.status === 400, `HTTP ${empty.status}`);

  const bad = await api(`/api/companies/${target.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ code: 'มีภาษาไทย' }),
  });
  check('อักขระนอกเหนือ A–Z 0–9 ไม่ผ่าน', bad.status === 400, `HTTP ${bad.status}`);

  const short = await api(`/api/companies/${target.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ code: 'A' }),
  });
  check('สั้นเกินไป ไม่ผ่าน', short.status === 400, `HTTP ${short.status}`);

  // รหัสซ้ำต้องบอกว่าใครใช้อยู่ ไม่ใช่ปล่อย error ของฐานข้อมูลหลุดออกไป
  const { rows: [other] } = await db.query(
    `SELECT code, name FROM companies WHERE id <> $1 LIMIT 1`, [target.id]
  );
  if (other) {
    const dup = await api(`/api/companies/${target.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ code: other.code }),
    });
    const dupBody = await dup.json();
    check('รหัสซ้ำถูกปฏิเสธพร้อมบอกว่าใครใช้อยู่',
      dup.status === 400 && String(dupBody.error ?? '').includes(other.name),
      dupBody.error);
  }

  // ---- 3. ชื่อบริษัทอ่านจากฐานข้อมูล ------------------------------------------------
  console.log('\n3) ชื่อบริษัทที่แสดงและส่งออก');
  const layout = read('app/(app)/layout.js');
  check('แถบบนอ่านชื่อบริษัทจากฐานข้อมูล', /select: \{ logoKey: true, name: true \}/.test(layout));
  check('ไม่ได้ใช้ชื่อจาก session ตรง ๆ', !/companyName: session\.companyName/.test(layout));

  const telegram = read('app/api/notifications/telegram/test/route.js');
  check('ข้อความ Telegram อ่านชื่อจากบริษัทของห้องนั้น', /chat\.company\?\.name/.test(telegram));
  check('ดึงข้อมูลบริษัทมาด้วยตอน query', /include: \{ company:/.test(telegram));

  /**
   * ทดสอบของจริง: เปลี่ยนชื่อบริษัทแล้วหน้าเว็บต้องขึ้นชื่อใหม่ทันที
   * โดยไม่ต้องออกจากระบบ — token ยังเป็นตัวเดิมที่มีชื่อเก่าอยู่ข้างใน
   */
  const RENAMED = `${target.name} [ทดสอบ]`;
  await api(`/api/companies/${target.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name: RENAMED }),
  });
  const page = await api('/');
  const html = await page.text();
  check('เปลี่ยนชื่อแล้วหน้าเว็บขึ้นชื่อใหม่ทันที (ไม่ต้องล็อกอินใหม่)',
    html.includes('[ทดสอบ]'), 'ยังขึ้นชื่อเดิม');

  await db.query(`UPDATE companies SET name = $2 WHERE id = $1`, [target.id, target.name]);

  // ---- 4. หน้าจอมีช่องให้แก้ --------------------------------------------------------
  console.log('\n4) หน้าจอ');
  const form = read('app/(app)/settings/company/CompanyProfileForm.js');
  check('มีช่องรหัสบริษัท', /id="c-code"/.test(form));
  check('พิมพ์แล้วเป็นตัวใหญ่ทันที', /toUpperCase\(\)/.test(form));
  check('บอกว่ารหัสถูกใช้ทำอะไร', /คำนำหน้ารหัสพนักงาน/.test(form));

  const settingsPage = await api(`/settings/company?company=${target.id}`);
  check('หน้าข้อมูลบริษัทเปิดได้', settingsPage.status === 200, `HTTP ${settingsPage.status}`);
} finally {
  // คืนรหัสเดิมเสมอ — รหัสบริษัทเป็นคำนำหน้ารหัสพนักงาน ทิ้งค่าทดสอบไว้ไม่ได้
  await db.query(`UPDATE companies SET code = $2 WHERE id = $1`, [target.id, originalCode]);
  await db.end();
  await session.cleanup();
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
