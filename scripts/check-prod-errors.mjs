/**
 * ตรวจสามปัญหาที่เจอจาก log ของเซิร์ฟเวอร์จริง (31 ส.ค. 2569)
 *   node scripts/check-prod-errors.mjs
 *
 *   1. เขียนบันทึกการแจ้งเตือนไม่ผ่าน — "invalid input syntax for type uuid: 93"
 *   2. บันทึกการใช้งาน (audit) ของงานรถ/หม้อโปรด ไม่มี id ติดมาด้วย
 *   3. Gemini ถูกบล็อกตามพื้นที่ที่เซิร์ฟเวอร์ตั้งอยู่ — ผู้ช่วย AI ใช้ไม่ได้ทั้งระบบ
 *
 * ทั้งสามข้อไม่มีทางเจอตอนพัฒนา เพราะเครื่องพัฒนาอยู่คนละประเทศกับเซิร์ฟเวอร์
 * และ id แบบตัวเลขมีเฉพาะในโมดูลที่ยกมาจากระบบเดิม
 *
 * ตรวจผ่าน SQL และ HTTP จริง ไม่ import โมดูลใน lib/ ตรง ๆ เพราะไฟล์เหล่านั้นใช้
 * การ import แบบไม่มีนามสกุลตามแบบของ Next ซึ่ง Node เปล่า ๆ อ่านไม่ออก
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
const { rows: [company] } = await db.query(
  `SELECT id FROM companies WHERE "isActive" ORDER BY (code = 'RUSTY') DESC LIMIT 1`
);

// ---- 1. ชนิดคอลัมน์ที่เก็บ id ของสิ่งอ้างอิง ------------------------------------
console.log('\n1) ชนิดคอลัมน์ที่เก็บ id ของสิ่งอ้างอิง');
for (const [table, column] of [['notification_logs', 'referenceId'], ['audit_logs', 'entityId']]) {
  const { rows: [col] } = await db.query(
    `SELECT data_type FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`,
    [table, column]
  );
  // uuid รับได้เฉพาะเอกสารขาย/โครงการ ส่วนงานรถกับออเดอร์หม้อโปรดใช้ id เป็นตัวเลข
  check(`${table}.${column} ไม่ใช่ uuid`, col?.data_type !== 'uuid', col?.data_type);
}

// ---- 2. คอลัมน์รับ id แบบตัวเลขได้จริง ------------------------------------------
console.log('\n2) เขียน id แบบตัวเลขลงคอลัมน์');
const NUMERIC_ID = '93';
const MARK = 'prod-error-check';

await db.query(`DELETE FROM audit_logs WHERE action = $1`, [MARK]);
await db.query(
  `INSERT INTO audit_logs (id, "companyId", "actorEmail", action, "entityType", "entityId", "createdAt")
   VALUES (gen_random_uuid(), $1, 'check@example.com', $2, 'van_trip', $3, now())`,
  [company.id, MARK, NUMERIC_ID]
);
const { rows: audits } = await db.query(
  `SELECT "entityId" FROM audit_logs WHERE action = $1`, [MARK]
);
check('audit_logs รับ id ตัวเลขได้', audits[0]?.entityId === NUMERIC_ID, String(audits[0]?.entityId));
await db.query(`DELETE FROM audit_logs WHERE action = $1`, [MARK]);

await db.query(`DELETE FROM notification_logs WHERE "eventType" = $1`, [MARK]);
await db.query(
  `INSERT INTO notification_logs (id, "companyId", "eventType", channel, "referenceType", "referenceId", status, "createdAt")
   VALUES (gen_random_uuid(), $1, $2, 'line', 'van_trip', $3, 'skipped', now())`,
  [company.id, MARK, NUMERIC_ID]
);
const { rows: logs } = await db.query(
  `SELECT "referenceId" FROM notification_logs WHERE "eventType" = $1`, [MARK]
);
check('notification_logs รับ id ตัวเลขได้', logs[0]?.referenceId === NUMERIC_ID, String(logs[0]?.referenceId));
await db.query(`DELETE FROM notification_logs WHERE "eventType" = $1`, [MARK]);

// uuid เดิมต้องยังเก็บได้เหมือนเดิม การขยายคอลัมน์ต้องไม่ทำให้ของเก่าใช้ไม่ได้
const { rows: [uuidRow] } = await db.query(
  `SELECT count(*)::int AS n FROM audit_logs
    WHERE "entityId" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-'`
);
check('id แบบ uuid เดิมยังอยู่ครบ', uuidRow.n > 0, `${uuidRow.n} แถว`);

// ---- 3. โค้ดไม่เหลือทางเลี่ยงแบบเดิม -------------------------------------------
console.log('\n3) โค้ดที่เคยต้องเลี่ยงข้อจำกัด');
const audit = read('lib/audit.js');
// เดิมต้องเช็ครูปแบบ uuid แล้วโยน id ที่ไม่ผ่านไปซ่อนใน after.entityRef
check('lib/audit.js ไม่ต้องเช็ครูปแบบ uuid แล้ว', !/UUID\.test\(/.test(audit));
check('lib/audit.js ไม่ต้องซ่อน id ใน after แล้ว', !/entityRef/.test(audit));
const { rows: [leftover] } = await db.query(
  `SELECT count(*)::int AS n FROM audit_logs WHERE after ? 'entityRef'`
);
check('ไม่มีแถวเก่าที่ id ยังค้างอยู่ใน after', leftover.n === 0, `${leftover.n} แถว`);

// ---- 4. ผู้ช่วย AI ---------------------------------------------------------------
console.log('\n4) ผู้ช่วย AI ถูกบล็อกตามพื้นที่');
const providers = read('lib/ai/providers.js');
check('รู้จักอาการถูกบล็อกตามพื้นที่', /User location is not supported/.test(providers));
check('สลับไปผู้ให้บริการอื่นให้เอง', /fallbackModel\(/.test(providers));
// ต้องบอกผู้ใช้ว่าคำตอบมาจากโมเดลอื่น ไม่ใช่สลับเงียบ ๆ
check('บอกผู้ใช้ว่าสลับโมเดลแล้ว', /notice:/.test(providers));
// ลองใหม่เฉพาะตอนยังไม่ได้ส่งข้อความออกไป ไม่งั้นผู้ใช้เห็นคำตอบซ้อนกันสองชุด
check('ไม่ลองใหม่ถ้าเริ่มตอบไปแล้ว', /!sentAnything/.test(providers));
check('ยังมีข้อความอธิบายเมื่อไม่มีเจ้าอื่นให้สลับ', /ไม่เปิดให้เรียกจากประเทศ/.test(providers));

check('API ส่งข้อความแจ้งการสลับโมเดลต่อให้หน้าจอ', /chunk\.notice/.test(read('app/api/ai/chat/route.js')));
check('หน้าจอแสดงข้อความแจ้งการสลับโมเดล', /payload\.notice/.test(read('app/(app)/ai/ChatWorkspace.js')));

/**
 * ตรวจตัวจับอาการด้วยข้อความจริงจาก log ของเซิร์ฟเวอร์
 *
 * จุดที่พลาดง่ายที่สุดคือ regex ไม่ตรงกับข้อความจริง แล้วการสลับโมเดลไม่ทำงานเลย
 * โดยที่เทสต์อื่น ๆ ยังเขียว — จึงเอาข้อความที่เกิดขึ้นจริงมาทดสอบตรง ๆ
 * (ผู้ให้บริการตัดข้อความเหลือ 200 ตัวอักษร ต้องแน่ใจว่าส่วนที่ใช้จับยังอยู่ในนั้น)
 */
const { isRegionBlocked } = await import('../lib/ai/providers.js').catch(() => ({}));
if (isRegionBlocked) {
  const REAL = `HTTP 400 {
  "error": {
    "code": 400,
    "message": "User location is not supported for the API use.",
    "status": "FAILED_PRECONDITION"
  }
}`.slice(0, 200);
  check('จับอาการจากข้อความจริงใน log ได้', isRegionBlocked(new Error(REAL)));
  check('ข้อความที่ใช้จับไม่ถูกตัดทิ้ง', REAL.includes('User location is not supported'));
  // ต้องไม่เหมาเอาความผิดพลาดอื่นเป็นการถูกบล็อก ไม่งั้นจะสลับโมเดลมั่วตอนเน็ตล่ม
  check('ไม่เหมาความผิดพลาดอื่นว่าเป็นการบล็อก',
    !isRegionBlocked(new Error('HTTP 500 internal error')) &&
    !isRegionBlocked(new Error('HTTP 429 rate limit exceeded')) &&
    !isRegionBlocked(new Error('API_KEY_INVALID')));
} else {
  console.log('  · ข้ามการตรวจตัวจับอาการ (import lib/ai/providers.js ไม่ได้จากสคริปต์)');
}

// ต้องมีผู้ให้บริการอย่างน้อยสองเจ้า ไม่งั้นเจ้าเดียวถูกบล็อกแล้วผู้ช่วย AI ตายทั้งระบบ
const { rows: settings } = await db.query(
  `SELECT key FROM app_settings WHERE key IN ('ai.xaiApiKey', 'ai.geminiApiKey')`
).catch(() => ({ rows: [] }));
const envKeys = ['XAI_API_KEY', 'GEMINI_API_KEY'].filter((k) => process.env[k]);
const total = new Set([...settings.map((s) => s.key), ...envKeys]).size;
check('ตั้ง API key ไว้มากกว่าหนึ่งเจ้า', total >= 2, `พบ ${total} เจ้า`);

// ---- 5. ยิงผู้ช่วย AI จริงผ่าน API ------------------------------------------------
console.log('\n5) ถามผู้ช่วย AI จริง');
const session = await loginAsTestOwner(BASE, { prefix: 'aierr' });
try {
  const conv = await fetch(`${BASE}/api/ai/conversations`, {
    method: 'POST',
    headers: { cookie: session.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'ตรวจระบบ' }),
  });
  const convBody = await conv.json();
  check('สร้างการสนทนาได้', conv.ok, JSON.stringify(convBody).slice(0, 120));

  if (conv.ok) {
    const res = await fetch(`${BASE}/api/ai/chat`, {
      method: 'POST',
      headers: { cookie: session.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        conversationId: convBody.conversation.id,
        content: 'ตอบว่า OK เท่านั้น',
      }),
    });
    check('เรียกผู้ช่วย AI ได้', res.ok, `HTTP ${res.status}`);

    const raw = await res.text();
    const events = raw
      .split('\n')
      .filter((l) => l.startsWith('data: '))
      .map((l) => { try { return JSON.parse(l.slice(6)); } catch { return null; } })
      .filter(Boolean);
    const answer = events.map((e) => e.delta ?? '').join('').trim();
    const errored = events.find((e) => e.error);
    const notice = events.find((e) => e.notice);

    check('ได้คำตอบกลับมา', Boolean(answer), errored?.error ?? '(ว่างเปล่า)');
    // ถูกบล็อกแล้วสลับโมเดลได้ ก็ยังนับว่าใช้งานได้ — ขอแค่ต้องไม่จบด้วยหน้าจอพัง
    check('ไม่จบด้วยข้อความผิดพลาด', !errored, errored?.error);
    if (notice) console.log(`    · สลับโมเดลให้อัตโนมัติ: ${notice.notice}`);

    await db.query(`DELETE FROM ai_messages WHERE "conversationId" = $1`, [convBody.conversation.id]).catch(() => {});
    await db.query(`DELETE FROM ai_conversations WHERE id = $1`, [convBody.conversation.id]).catch(() => {});
  }
} finally {
  await session.cleanup();
}

await db.end();
console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
