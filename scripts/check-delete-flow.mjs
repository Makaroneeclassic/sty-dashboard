/**
 * ตรวจการลบรายการจริงผ่าน API — ลบ · หายจากรายการ · กู้คืน
 *   node scripts/check-delete-flow.mjs
 *
 * ตรวจของจริงทั้งวงจร เพราะจุดที่พังเงียบที่สุดคือ "ลบแล้วแต่ยังโผล่อยู่"
 * ซึ่งการอ่านโค้ดอย่างเดียวไม่การันตี — ต้องยิงจริงแล้วดูว่ารายการหายไปจริงไหม
 */

import 'dotenv/config';
import { openDb, loginAsTestOwner } from './test-login.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

const db = openDb();
await db.connect();
const session = await loginAsTestOwner(BASE, { prefix: 'delflow' });

/**
 * เปิดสวิตช์ก่อนทดสอบ แล้วคืนค่าเดิมตอนจบ
 *
 * สวิตช์นี้ปิดเป็นค่าตั้งต้น การทดสอบจึงต้องเปิดเอง — และต้องคืนค่าเดิมเสมอ
 * ไม่งั้นการรันเทสต์จะไปเปิดฟีเจอร์ลบทิ้งไว้บนระบบจริงโดยไม่มีใครรู้
 */
const { rows: [priorSetting] } = await db.query(
  `SELECT value FROM system_settings WHERE key = 'records.deleteEnabled'`
);
async function setSwitch(on) {
  if (on) {
    await db.query(
      `INSERT INTO system_settings (key, value, "isSecret", category, "updatedAt")
       VALUES ('records.deleteEnabled', '1', false, 'records', now())
       ON CONFLICT (key) DO UPDATE SET value = '1', "updatedAt" = now()`
    );
  } else {
    await db.query(`DELETE FROM system_settings WHERE key = 'records.deleteEnabled'`);
  }
  // ตัวอ่านค่าตั้งค่ามีแคช 15 วินาที — รอให้หมดอายุก่อน ไม่งั้นจะอ่านค่าเก่า
  await new Promise((r) => setTimeout(r, 16_000));
}
await setSwitch(true);
const api = (p, init = {}) =>
  fetch(`${BASE}${p}`, {
    ...init,
    headers: { cookie: session.cookie, 'content-type': 'application/json', ...(init.headers ?? {}) },
  });

let customerId = null;

try {
  // ---- เตรียมรายการทดสอบ (ลูกค้ารถตู้ — ไม่กระทบข้อมูลจริงและมี id เป็นตัวเลข) ----
  console.log('\n1) เตรียมรายการทดสอบ');
  const stamp = Date.now().toString().slice(-6);
  const { rows: [made] } = await db.query(
    `INSERT INTO van_customers ("companyId", name, "fullName", phone, "createdAt", "updatedAt")
     VALUES ($1, $2, $2, '000-0000000', now(), now()) RETURNING id`,
    [session.companyId, `ลูกค้าทดสอบลบ ${stamp}`]
  );
  customerId = made.id;
  check('สร้างรายการทดสอบได้', Boolean(customerId), String(customerId));

  // ---- 2. ดูผลกระทบก่อนลบ ---------------------------------------------------------
  console.log('\n2) ถามผลกระทบก่อนลบ');
  const preview = await api(`/api/records/van_customer/${customerId}`);
  const previewBody = await preview.json();
  check('ขอดูผลกระทบได้', preview.ok, `HTTP ${preview.status} ${JSON.stringify(previewBody).slice(0, 100)}`);
  check('บอกชนิดรายการ', previewBody.label === 'ลูกค้ารถตู้', previewBody.label);
  check('บอกชื่อรายการ', String(previewBody.title ?? '').includes(stamp), previewBody.title);
  check('ยังไม่ถูกลบ', previewBody.alreadyDeleted === false);
  check('ไม่มีอะไรห้ามลบ', !previewBody.blocked, previewBody.blocked);

  // ---- 3. ลบแล้วต้องหายจากรายการจริง -----------------------------------------------
  console.log('\n3) ลบแล้วหายจากรายการ');
  const before = await api('/api/van/customers');
  const beforeBody = await before.json().catch(() => ({}));
  const listOf = (b) => b.customers ?? b.rows ?? [];
  const seenBefore = listOf(beforeBody).some((c) => c.id === customerId);

  const del = await api(`/api/records/van_customer/${customerId}`, { method: 'DELETE' });
  const delBody = await del.json();
  check('ลบได้', del.ok, `HTTP ${del.status} ${JSON.stringify(delBody).slice(0, 120)}`);

  // แถวต้องยังอยู่ในฐานข้อมูล แค่ถูกประทับเวลาไว้ — ไม่ใช่หายไปจริง
  const { rows: [row] } = await db.query(
    `SELECT id, "deletedAt" FROM van_customers WHERE id = $1`, [customerId]
  );
  check('ข้อมูลยังอยู่ในฐานข้อมูล', Boolean(row));
  check('ถูกประทับเวลาว่าลบแล้ว', Boolean(row?.deletedAt));

  if (seenBefore) {
    const after = await api('/api/van/customers');
    const afterBody = await after.json().catch(() => ({}));
    check('หายไปจากรายการแล้ว', !listOf(afterBody).some((c) => c.id === customerId));
  } else {
    // ถ้า API รายการไม่ได้คืนลูกค้ารายนี้ตั้งแต่แรก ให้ตรวจผ่านหน้าเว็บแทน
    const page = await api('/van');
    const html = await page.text();
    check('หายไปจากหน้าจอแล้ว', !html.includes(`ลูกค้าทดสอบลบ ${stamp}`));
  }

  // ---- 4. ลบซ้ำไม่ได้ ---------------------------------------------------------------
  console.log('\n4) กันการลบซ้ำและกู้คืน');
  const again = await api(`/api/records/van_customer/${customerId}`, { method: 'DELETE' });
  check('ลบซ้ำไม่ได้', again.status === 400, `HTTP ${again.status}`);

  const restore = await api(`/api/records/van_customer/${customerId}`, {
    method: 'POST',
    body: JSON.stringify({ action: 'restore' }),
  });
  check('กู้คืนได้', restore.ok, `HTTP ${restore.status}`);
  const { rows: [restored] } = await db.query(
    `SELECT "deletedAt" FROM van_customers WHERE id = $1`, [customerId]
  );
  check('กลับมาไม่ถูกลบแล้ว', restored?.deletedAt === null);

  // ---- 5. สิทธิ์ ---------------------------------------------------------------------
  console.log('\n5) สิทธิ์');
  const anon = await fetch(`${BASE}/api/records/van_customer/${customerId}`, { method: 'DELETE' });
  check('ไม่ได้เข้าสู่ระบบ ลบไม่ได้', anon.status === 401 || anon.status === 403, `HTTP ${anon.status}`);

  // พนักงานทั่วไปต้องลบไม่ได้ แม้จะเข้าระบบแล้วก็ตาม
  const staff = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier: 'check-staff@example.com', password: 'CheckSuite2569!' }),
  });
  if (staff.ok) {
    const cookie = (staff.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
    const asStaff = await fetch(`${BASE}/api/records/van_customer/${customerId}`, {
      method: 'DELETE',
      headers: { cookie },
    });
    check('พนักงานทั่วไปลบไม่ได้', asStaff.status === 403, `HTTP ${asStaff.status}`);
  } else {
    console.log('  · ข้าม (เข้าสู่ระบบด้วยบัญชีพนักงานไม่ได้)');
  }

  // ---- 6. ชนิดและรหัสที่ไม่ถูกต้อง ---------------------------------------------------
  console.log('\n6) ค่าที่ไม่ถูกต้อง');
  const badType = await api('/api/records/ไม่มีชนิดนี้/1', { method: 'DELETE' });
  check('ชนิดรายการที่ไม่รู้จัก ถูกปฏิเสธ', badType.status === 404, `HTTP ${badType.status}`);

  const badId = await api('/api/records/van_customer/ไม่ใช่ตัวเลข', { method: 'DELETE' });
  check('รหัสผิดรูปแบบ ถูกปฏิเสธ', badId.status === 400, `HTTP ${badId.status}`);

  const missing = await api('/api/records/van_customer/99999999', { method: 'DELETE' });
  check('รายการที่ไม่มีอยู่ ถูกปฏิเสธ', missing.status === 404, `HTTP ${missing.status}`);

  // ---- 7. รายการที่ห้ามลบ -------------------------------------------------------------
  console.log('\n7) รายการที่ห้ามลบ');
  const { rows: [paidOrder] } = await db.query(
    `SELECT id, "orderNumber" FROM ctr_orders
      WHERE "actualMaterialCost" > 0 AND "deletedAt" IS NULL LIMIT 1`
  );
  if (paidOrder) {
    const blocked = await api(`/api/records/ctr_order/${paidOrder.id}`);
    const blockedBody = await blocked.json();
    check('ออเดอร์ที่เบิกวัตถุดิบแล้ว ถูกกันไว้', Boolean(blockedBody.blocked), blockedBody.blocked);

    const tryDelete = await api(`/api/records/ctr_order/${paidOrder.id}`, { method: 'DELETE' });
    check('กดลบก็ยังลบไม่ได้', tryDelete.status === 400, `HTTP ${tryDelete.status}`);
  } else {
    console.log('  · ข้าม (ไม่มีออเดอร์ที่เบิกวัตถุดิบไปแล้ว)');
  }

  // ---- 8. บันทึกลงประวัติ --------------------------------------------------------------
  console.log('\n8) ประวัติการใช้งาน');
  const { rows: audits } = await db.query(
    `SELECT action, "entityType", "entityId" FROM audit_logs
      WHERE action IN ('record.delete','record.restore') AND "entityId" = $1
      ORDER BY "createdAt" DESC LIMIT 2`,
    [String(customerId)]
  );
  check('การลบถูกบันทึกไว้', audits.some((a) => a.action === 'record.delete'));
  check('การกู้คืนถูกบันทึกไว้', audits.some((a) => a.action === 'record.restore'));

  // ---- 9. ปิดสวิตช์แล้วลบไม่ได้ ---------------------------------------------------
  console.log('\n9) ปิดสวิตช์ในหน้าตั้งค่าแล้วลบไม่ได้');
  await setSwitch(false);

  const offPreview = await api(`/api/records/van_customer/${customerId}`);
  check('ปิดแล้วขอดูผลกระทบไม่ได้', offPreview.status === 403, `HTTP ${offPreview.status}`);

  // การซ่อนปุ่มบนหน้าจอไม่ใช่การปิดฟีเจอร์ — ยิง API ตรงต้องโดนปฏิเสธด้วย
  const offDelete = await api(`/api/records/van_customer/${customerId}`, { method: 'DELETE' });
  const offBody = await offDelete.json();
  check('ปิดแล้วยิง API ตรงก็ลบไม่ได้', offDelete.status === 403, `HTTP ${offDelete.status}`);
  check('บอกวิธีเปิดกลับ', /ตั้งค่าระบบ/.test(offBody.error ?? ''), offBody.error);

  const { rows: [untouched] } = await db.query(
    `SELECT "deletedAt" FROM van_customers WHERE id = $1`, [customerId]
  );
  check('ข้อมูลไม่ถูกแตะ', untouched?.deletedAt === null);

  // หน้าจอต้องไม่วาดปุ่มเมื่อสวิตช์ปิด
  const page = await api('/leave?status=all');
  const html = await page.text();
  check('หน้าจอไม่แสดงปุ่มลบเมื่อปิดสวิตช์', !html.includes('ลบรายการนี้'), 'ยังเจอปุ่มลบ');
} finally {
  // คืนค่าสวิตช์ให้เหมือนก่อนรันเทสต์เสมอ
  if (priorSetting) {
    await db.query(
      `INSERT INTO system_settings (key, value, "isSecret", category, "updatedAt")
       VALUES ('records.deleteEnabled', $1, false, 'records', now())
       ON CONFLICT (key) DO UPDATE SET value = $1, "updatedAt" = now()`,
      [priorSetting.value]
    );
  } else {
    await db.query(`DELETE FROM system_settings WHERE key = 'records.deleteEnabled'`);
  }

  if (customerId) {
    await db.query(`DELETE FROM audit_logs WHERE "entityId" = $1 AND action LIKE 'record.%'`, [String(customerId)]);
    await db.query(`DELETE FROM van_customers WHERE id = $1`, [customerId]);
  }
  await db.end();
  await session.cleanup();
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
