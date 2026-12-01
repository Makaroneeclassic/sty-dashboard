/**
 * ตรวจว่าระบบอ่าน–เขียนข้อมูลจากที่เก็บที่ตั้งใจไว้เท่านั้น
 *   node scripts/check-datasources.mjs
 *
 * ที่เก็บข้อมูลที่ระบบใช้มีสองที่ และเป็นแบบนี้โดยตั้งใจ:
 *   1. PostgreSQL (DigitalOcean) — ข้อมูลระบบทั้งหมด
 *   2. Cloudflare D1            — ประวัติแชท AI อย่างเดียว
 *
 * ส่วนฐานข้อมูล MySQL ของระบบเดิมทั้งสามชุด (office_2 / carcar / catering)
 * ถูกย้ายข้อมูลเข้ามาครบแล้ว จึงต้องไม่มีใครเชื่อมต่อไปอีก — สคริปต์นี้มีไว้จับ
 * ตอนที่มีคนเผลอเปิดกลับมา หรือเผลอตั้งสายธุรกิจให้อ่านจากฐานข้อมูลภายนอก
 */

import 'dotenv/config';
import pg from 'pg';

let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

const EXPECTED_HOST = 'db-pgsql-sgp1-73392-do-user-4681703-0.f.db.ondigitalocean.com';

console.log('\n1) ฐานข้อมูลหลัก');
const url = new URL(process.env.DATABASE_URL);
check('ต่อกับ PostgreSQL ของ DigitalOcean', url.host.startsWith(EXPECTED_HOST), url.host);
check('ใช้การเชื่อมต่อแบบเข้ารหัส', /sslmode=require/.test(process.env.DATABASE_URL));

console.log('\n2) ฐานข้อมูลเดิมต้องไม่ถูกเชื่อมต่ออีก');
for (const [key, label] of [
  ['LEGACY_MYSQL_URL', 'ระบบหลังบ้านเดิม (office_2)'],
  ['CATERING_DATABASE_URL', 'หม้อโปรดเดิม (catering)'],
  ['VAN_DATABASE_URL', 'รถตู้เดิม (carcar)'],
]) {
  check(`ปิด ${key} แล้ว — ${label}`, !process.env[key], 'ยังมีค่าอยู่ใน .env');
}

console.log('\n3) ประวัติแชท AI เก็บที่ Cloudflare D1 (ตั้งใจให้เป็นแบบนี้)');
const d1Ready =
  Boolean(process.env.CLOUDFLARE_ACCOUNT_ID) &&
  Boolean(process.env.CLOUDFLARE_API_TOKEN) &&
  Boolean(process.env.D1_DATABASE_ID);
check('ตั้งค่า D1 ครบทั้งสามค่า', d1Ready);

if (d1Ready) {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/d1/database/${process.env.D1_DATABASE_ID}/query`;
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sql: 'SELECT COUNT(*) AS n FROM ai_conversations WHERE deleted_at IS NULL',
      }),
    });
    const body = await res.json();
    const n = body?.result?.[0]?.results?.[0]?.n;
    check('เชื่อมต่อ D1 ได้และอ่านประวัติแชทได้', body.success === true, JSON.stringify(body.errors));
    if (body.success) console.log(`      (${n} บทสนทนาที่ยังไม่ถูกลบ)`);
  } catch (err) {
    check('เชื่อมต่อ D1 ได้', false, err.message);
  }
}

console.log('\n4) สายธุรกิจทุกสายอ่านจากฐานข้อมูลหลัก');
const clean = new URL(process.env.DATABASE_URL);
clean.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: clean.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const { rows: lines } = await db.query(
  `SELECT slug, integration, config FROM business_lines ORDER BY "sortOrder"`
);
check('มีสายธุรกิจในระบบ', lines.length > 0, `${lines.length} สาย`);
check(
  'ไม่มีสายไหนตั้งเป็น external_db',
  lines.every((l) => l.integration === 'internal'),
  lines.filter((l) => l.integration !== 'internal').map((l) => `${l.slug}=${l.integration}`).join(', ')
);
check(
  'ไม่มีสายไหนอ้างถึงฐานข้อมูลภายนอกใน config',
  lines.every((l) => !l.config?.databaseUrlEnv),
  lines.filter((l) => l.config?.databaseUrlEnv).map((l) => l.slug).join(', ')
);

await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
process.exitCode = fail === 0 ? 0 : 1;
