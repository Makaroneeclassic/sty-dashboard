/**
 * ตรวจการแจ้งเตือนทาง Telegram ระดับบริษัท
 *   node scripts/check-telegram-notify.mjs
 *
 * ไม่ยิง Telegram จริง — ทดสอบเฉพาะการตั้งค่า การผูกเหตุการณ์ สิทธิ์ และการแปลงข้อความ
 * (การส่งจริงต้องมี token ของบอทซึ่งไม่ควรอยู่ในชุดทดสอบอัตโนมัติ)
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { flexToText, chatTestText, isValidToken, maskToken } from '../lib/telegram.js';
import { leaveRequestedFlex } from '../lib/flex.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

// ---- 1. แปลง Flex เป็นข้อความ Telegram ---------------------------------------
console.log('\n1) แปลงข้อความจาก Flex เป็น Telegram');
const flex = leaveRequestedFlex({
  employeeName: 'สมชาย ใจดี',
  leaveTypeName: 'ลากิจ',
  startDate: '2026-09-01',
  endDate: '2026-09-02',
  totalDays: 2,
  reason: 'พาครอบครัวไปต่างจังหวัด',
  requestId: '11111111-1111-1111-1111-111111111111',
});
const text = flexToText(flex);
check('ได้ข้อความกลับมา', typeof text === 'string' && text.length > 0);
check('มีชื่อพนักงานอยู่ในข้อความ', text.includes('สมชาย ใจดี'), text.slice(0, 200));
check('มีประเภทการลา', text.includes('ลากิจ'));
check('มีเหตุผล', text.includes('พาครอบครัวไปต่างจังหวัด'));
check('มีลิงก์เปิดในระบบ', /<a href="https?:\/\//.test(text), text.slice(-200));
check('หัวข้อเป็นตัวหนา', text.includes('<b>'));
check('ไม่มีแท็ก HTML แปลกปลอมที่ Telegram ไม่รองรับ', !/<(div|span|p)\b/.test(text));

check('ข้อความว่างเปล่าไม่ทำให้พัง', typeof flexToText(null) === 'string');
check('Flex ที่ผิดรูปแบบถอยไปใช้ altText', flexToText({ altText: 'สำรอง' }) === 'สำรอง');
check('escape อักขระพิเศษ', flexToText({ altText: '<script>' }).includes('&lt;script&gt;'));
check('ข้อความทดสอบมีชื่อห้อง', chatTestText('กลุ่ม HR', 'บริษัททดสอบ').includes('กลุ่ม HR'));

console.log('\n2) ตรวจรูปแบบ token');
check('token ที่ถูกต้องผ่าน', isValidToken('1234567890:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw'));
check('token สั้นเกินไม่ผ่าน', !isValidToken('123:abc'));
check('ค่าว่างไม่ผ่าน', !isValidToken(''));
check('ปิดบัง token ไม่เผยส่วนลับ', !maskToken('1234567890:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw').includes('AAHdqTcvCH1vGW'));

// ---- 3. ยิงจริงผ่าน API ------------------------------------------------------
console.log('\n3) ตั้งค่าห้องและผูกเหตุการณ์');
const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'Tg2569test';
const hash = await bcrypt.hash(PASSWORD, 10);
await db.query(`DELETE FROM users WHERE email LIKE 'tgchk-%@example.com'`);
const { rows: [company] } = await db.query(`SELECT id FROM companies WHERE "isActive" ORDER BY code LIMIT 1`);

const makeUser = async (role) => {
  const email = `tgchk-${role}-${stamp}@example.com`;
  await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, now(), now())`,
    [company.id, email, `ทดสอบ Telegram (${role})`, role, hash]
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

  const chatIds = [];

  // --- 3.1 ตรวจค่าที่กรอกผิด ---
  const cases = [
    ['ไม่กรอกชื่อห้อง', { chatId: '-1001234567890' }],
    ['Chat ID ไม่ใช่ตัวเลข', { name: 'ทดสอบ', chatId: 'abcdef' }],
    ['Chat ID สั้นเกินไป', { name: 'ทดสอบ', chatId: '12' }],
    ['token ผิดรูปแบบ', { name: 'ทดสอบ', chatId: '-1001234567890', botToken: 'ไม่ใช่token' }],
  ];
  for (const [label, body] of cases) {
    const res = await json(await call(adminCookie, '/api/notifications/telegram', {
      method: 'POST', body: JSON.stringify(body),
    }));
    check(label, res.status === 400, `HTTP ${res.status}`);
  }

  const staffTry = await call(staffCookie, '/api/notifications/telegram', {
    method: 'POST', body: JSON.stringify({ name: 'ห้ามผ่าน', chatId: '-1009999999999' }),
  });
  check('พนักงานทั่วไปตั้งค่าไม่ได้', [401, 403].includes(staffTry.status), `HTTP ${staffTry.status}`);

  // --- 3.2 เพิ่มห้อง ---
  const chatId = `-100${stamp}0000`;
  const created = await json(await call(adminCookie, '/api/notifications/telegram', {
    method: 'POST', body: JSON.stringify({ name: `กลุ่มทดสอบ ${stamp}`, chatId }),
  }));
  check('เพิ่มห้องได้', created.status === 201, `HTTP ${created.status} ${created.body.error ?? ''}`);
  check('ไม่ส่ง token กลับออกไป', created.body.chat && !('botToken' in created.body.chat));
  if (created.body.chat?.id) chatIds.push(created.body.chat.id);

  const dupe = await json(await call(adminCookie, '/api/notifications/telegram', {
    method: 'POST', body: JSON.stringify({ name: 'ซ้ำ', chatId }),
  }));
  check('เพิ่มห้องซ้ำไม่ได้', dupe.status === 409, `HTTP ${dupe.status}`);

  // --- 3.3 ผูกเหตุการณ์ ---
  const bound = await json(await call(adminCookie, '/api/notifications/telegram/routes', {
    method: 'POST',
    body: JSON.stringify({ eventType: 'leave_requested', telegramChatId: created.body.chat.id, enabled: true }),
  }));
  check('ผูกเหตุการณ์เข้าห้องได้', bound.status === 200, `HTTP ${bound.status} ${bound.body.error ?? ''}`);

  const badEvent = await json(await call(adminCookie, '/api/notifications/telegram/routes', {
    method: 'POST', body: JSON.stringify({ eventType: 'ไม่มีเหตุการณ์นี้', telegramChatId: created.body.chat.id }),
  }));
  check('เหตุการณ์ที่ไม่รู้จัก ถูกปฏิเสธ', badEvent.status === 400, `HTTP ${badEvent.status}`);

  const listed = await json(await call(adminCookie, '/api/notifications/telegram'));
  check('รายการห้องแสดงจำนวนเหตุการณ์ที่ผูกไว้',
    listed.body.chats?.find((c) => c.id === created.body.chat.id)?.boundEvents === 1);
  check('ส่งรายการการผูกกลับมาด้วย',
    listed.body.routes?.some((r) => r.eventType === 'leave_requested' && r.isEnabled));

  const unbound = await json(await call(adminCookie, '/api/notifications/telegram/routes', {
    method: 'POST',
    body: JSON.stringify({ eventType: 'leave_requested', telegramChatId: created.body.chat.id, enabled: false }),
  }));
  check('ปิดการผูกได้โดยไม่ลบแถว', unbound.status === 200 && unbound.body.route?.isEnabled === false);

  // --- 3.4 ส่งจริงโดยยังไม่มีบอท = บันทึกเป็น skipped ไม่ใช่ล้มเงียบ ---
  await call(adminCookie, '/api/notifications/telegram/routes', {
    method: 'POST',
    body: JSON.stringify({ eventType: 'leave_requested', telegramChatId: created.body.chat.id, enabled: true }),
  });
  const tested = await json(await call(adminCookie, '/api/notifications/telegram/test', {
    method: 'POST', body: JSON.stringify({ telegramChatId: created.body.chat.id }),
  }));
  check('กดทดสอบแล้วได้คำตอบเสมอ ไม่ค้าง', tested.status === 200, `HTTP ${tested.status}`);
  const { rows: logs } = await db.query(
    `SELECT channel, status FROM notification_logs
      WHERE "telegramChatId" = $1 ORDER BY "createdAt" DESC LIMIT 1`,
    [created.body.chat.id]
  );
  check('บันทึกผลการทดสอบลงประวัติ', logs.length === 1, `${logs.length} แถว`);
  check('ประวัติระบุช่องทางว่า telegram', logs[0]?.channel === 'telegram', logs[0]?.channel);

  // --- 3.5 เปิด/ปิด และลบ ---
  const paused = await json(await call(adminCookie, '/api/notifications/telegram', {
    method: 'PATCH', body: JSON.stringify({ id: created.body.chat.id, isActive: false }),
  }));
  check('ปิดใช้งานห้องได้', paused.status === 200 && paused.body.chat?.isActive === false);

  const removed = await json(await call(adminCookie, `/api/notifications/telegram?id=${created.body.chat.id}`, {
    method: 'DELETE',
  }));
  check('ลบห้องได้', removed.status === 200, `HTTP ${removed.status}`);
  const { rows: afterDelete } = await db.query(
    `SELECT count(*)::int AS n FROM telegram_routes WHERE "telegramChatId" = $1`,
    [created.body.chat.id]
  );
  check('ลบห้องแล้วการผูกเหตุการณ์หายตาม', afterDelete[0].n === 0);
  const { rows: keptLogs } = await db.query(
    `SELECT count(*)::int AS n FROM notification_logs WHERE channel = 'telegram' AND "companyId" = $1`,
    [company.id]
  );
  check('ประวัติการส่งยังอยู่หลังลบห้อง', keptLogs[0].n >= 1, `${keptLogs[0].n} แถว`);

  // --- 3.6 หน้าจอ ---
  const page = await call(adminCookie, '/settings/notifications');
  const html = Buffer.from(await page.arrayBuffer()).toString('utf8');
  check('หน้าตั้งค่าแจ้งเตือนเปิดได้', page.status === 200, `HTTP ${page.status}`);
  check('มีส่วนของ Telegram', html.includes('Telegram'));
  check('ยังมีส่วนของ LINE เหมือนเดิม', html.includes('LINE'));

  // ---- เก็บกวาด ----
  for (const id of chatIds) {
    await db.query(`DELETE FROM telegram_routes WHERE "telegramChatId" = $1`, [id]).catch(() => {});
    await db.query(`DELETE FROM telegram_chats WHERE id = $1`, [id]).catch(() => {});
  }
  await db.query(
    `DELETE FROM notification_logs WHERE channel = 'telegram' AND "createdAt" > now() - interval '10 minutes'`
  );
  await db.query(`DELETE FROM audit_logs WHERE action LIKE 'notification.telegram%'
                    AND "createdAt" > now() - interval '10 minutes'`);
  await db.query(`DELETE FROM users WHERE email LIKE 'tgchk-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
