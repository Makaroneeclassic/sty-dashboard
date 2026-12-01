/**
 * ตรวจการเชื่อมต่อ Cloudflare D1 และเตรียมตารางประวัติแชท
 *
 *   node scripts/check-d1.mjs           ตรวจอย่างเดียว
 *   node scripts/check-d1.mjs --init    สร้างตารางให้ด้วย
 *
 * ทำงานได้แม้ PostgreSQL ยังต่อไม่ได้ เพราะอ่านค่าจาก .env โดยตรง
 * (ในระบบจริงจะอ่านจากหน้าตั้งค่าก่อน แล้วค่อย fallback มาที่ .env)
 */

import 'dotenv/config';

const API_BASE = 'https://api.cloudflare.com/client/v4';

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const databaseId = process.env.D1_DATABASE_ID;

const line = (label, value) => console.log(`  ${label.padEnd(24)} ${value}`);

console.log('\n=== ตรวจ Cloudflare D1 ===\n');

const missing = [
  !accountId && 'CLOUDFLARE_ACCOUNT_ID',
  !apiToken && 'CLOUDFLARE_API_TOKEN',
  !databaseId && 'D1_DATABASE_ID',
].filter(Boolean);

if (missing.length) {
  console.log(`✗ ยังไม่ได้ตั้งค่า: ${missing.join(', ')}`);
  process.exit(1);
}

line('account', accountId);
line('database', databaseId);

async function query(sql, params = []) {
  const res = await fetch(`${API_BASE}/accounts/${accountId}/d1/database/${databaseId}/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ sql, params }),
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || payload.success === false) {
    const message = payload.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
    throw new Error(message);
  }
  return payload.result?.[0]?.results ?? [];
}

// ---- ข้อมูลฐานข้อมูล ----
try {
  const info = await fetch(`${API_BASE}/accounts/${accountId}/d1/database/${databaseId}`, {
    headers: { authorization: `Bearer ${apiToken}` },
    signal: AbortSignal.timeout(15_000),
  }).then((r) => r.json());

  if (info.success) {
    line('ชื่อฐานข้อมูล', info.result?.name ?? '-');
    line('ภูมิภาค', info.result?.running_in_region ?? info.result?.region ?? '-');
  }
} catch {
  /* ไม่สำคัญพอที่จะหยุด */
}

// ---- ทดสอบ query ----
const started = Date.now();
try {
  await query('SELECT 1 AS ok');
  line('การเชื่อมต่อ', `✓ สำเร็จ (${Date.now() - started} ms)`);
} catch (err) {
  line('การเชื่อมต่อ', `✗ ${err.message}`);
  console.log('\n  → ถ้าขึ้น 7403/9109 แปลว่า token ไม่มีสิทธิ์ D1 Edit');
  console.log('    ถ้าขึ้น 7404 แปลว่า database id ไม่ตรง');
  process.exit(1);
}

// ---- ตาราง ----
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ai_conversations (
     id TEXT PRIMARY KEY, company_id TEXT NOT NULL, user_id TEXT NOT NULL,
     title TEXT NOT NULL DEFAULT 'การสนทนาใหม่', provider TEXT NOT NULL DEFAULT 'xai',
     model TEXT NOT NULL, is_pinned INTEGER NOT NULL DEFAULT 0,
     message_count INTEGER NOT NULL DEFAULT 0, last_message_at TEXT,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_conv_user ON ai_conversations (user_id, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS ai_messages (
     id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, role TEXT NOT NULL,
     content TEXT NOT NULL, provider TEXT, model TEXT, prompt_tokens INTEGER,
     completion_tokens INTEGER, latency_ms INTEGER, error_message TEXT, created_at TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_msg_conv ON ai_messages (conversation_id, created_at)`,
];

if (process.argv.includes('--init')) {
  console.log('\n→ สร้างตาราง (idempotent)');
  for (const sql of SCHEMA) {
    await query(sql);
  }
  console.log('  ✓ เรียบร้อย');
}

const tables = await query(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`);
console.log('');
line('ตารางในฐานข้อมูล', tables.length ? tables.map((t) => t.name).join(', ') : '(ยังว่าง)');

if (tables.some((t) => t.name === 'ai_conversations')) {
  const [c] = await query('SELECT COUNT(*) AS n FROM ai_conversations WHERE deleted_at IS NULL');
  const [m] = await query('SELECT COUNT(*) AS n FROM ai_messages');
  line('ประวัติที่เก็บอยู่', `${c?.n ?? 0} บทสนทนา · ${m?.n ?? 0} ข้อความ`);
} else {
  console.log('\n  → ยังไม่มีตาราง รันคำสั่งนี้เพื่อสร้าง:  node scripts/check-d1.mjs --init');
  console.log('    หรือกดปุ่ม "สร้างตารางบน D1" ที่หน้า ตั้งค่าระบบ');
}

console.log('');
