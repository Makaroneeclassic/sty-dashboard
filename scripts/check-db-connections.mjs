/**
 * ดูว่าฐานข้อมูลรับการเชื่อมต่อได้อีกเท่าไร และตอนนี้ใครถือไว้บ้าง
 *   node scripts/check-db-connections.mjs
 *
 * DigitalOcean แพ็กเกจเล็กให้จำนวนการเชื่อมต่อน้อยมาก พอแอปเปิด pool ค้างไว้
 * บวกกับสคริปต์ตรวจระบบที่เปิดของตัวเอง ก็เต็มเพดานได้ง่าย ๆ — อาการที่เห็นคือ
 * "remaining connection slots are reserved for roles with the SUPERUSER attribute"
 * และก่อนจะถึงขั้นนั้น หน้าเว็บจะช้าลงเพราะทุก query ต้องรอคิวขอ connection
 */

import 'dotenv/config';
import { openDb } from './test-login.mjs';

const db = openDb();
await db.connect();

const { rows: [limit] } = await db.query(`SHOW max_connections`);
const { rows: [reserved] } = await db.query(`SHOW superuser_reserved_connections`);
const { rows: [used] } = await db.query(`SELECT count(*)::int AS n FROM pg_stat_activity`);

const max = Number(limit.max_connections);
const keep = Number(reserved.superuser_reserved_connections);
const usable = max - keep;

console.log(`\nเพดานการเชื่อมต่อ ${max} · กันไว้ให้ superuser ${keep} · ใช้ได้จริง ${usable}`);
console.log(`ใช้อยู่ตอนนี้ ${used.n} · เหลือ ${usable - used.n}\n`);

const { rows } = await db.query(`
  SELECT application_name, state, count(*)::int AS n,
         -- แปลงเป็นวินาทีตรงนี้ ไม่งั้น pg คืน interval มาเป็น object ที่ปริ้นออกมาอ่านไม่ได้
         COALESCE(max(EXTRACT(EPOCH FROM (now() - state_change)))::int, 0) AS idle_seconds
    FROM pg_stat_activity
   WHERE datname = current_database()
   GROUP BY application_name, state
   ORDER BY n DESC`);

console.log('ใครถือไว้บ้าง:');
for (const r of rows) {
  const who = r.application_name?.trim() || '(ไม่ระบุชื่อ)';
  const idle = r.idle_seconds > 0 ? ` · ค้างนานสุด ${r.idle_seconds} วิ` : '';
  console.log(`  ${String(r.n).padStart(3)}  ${who} — ${r.state ?? '-'}${idle}`);
}

// การเชื่อมต่อที่ค้างอยู่ในสถานะ idle in transaction คือของที่ลืมปิด — กินสล็อตฟรี ๆ
const { rows: [stuck] } = await db.query(`
  SELECT count(*)::int AS n FROM pg_stat_activity
   WHERE state = 'idle in transaction' AND now() - state_change > interval '1 minute'`);
if (stuck.n > 0) console.log(`\n⚠ มี ${stuck.n} การเชื่อมต่อค้างในทรานแซกชันเกิน 1 นาที — กินสล็อตโดยไม่ได้ใช้งาน`);

if (used.n > usable * 0.8) {
  console.log('\n⚠ ใช้ไปเกิน 80% ของเพดานแล้ว — หน้าเว็บจะเริ่มช้าเพราะต้องรอคิวขอ connection');
}

await db.end();
