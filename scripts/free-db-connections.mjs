/**
 * คืนสล็อตการเชื่อมต่อที่ค้างอยู่เฉย ๆ ให้ฐานข้อมูล
 *   node scripts/free-db-connections.mjs            ดูว่าจะปิดอันไหน
 *   node scripts/free-db-connections.mjs --confirm  ปิดจริง
 *
 * ฐานข้อมูลแพ็กเกจนี้มี 25 สล็อต ใช้ได้จริง 22 — สคริปต์ที่ตายกลางคันหรือ pool
 * ของโพรเซสที่ปิดไปแล้วยังถือสล็อตค้างไว้จนกว่า PostgreSQL จะเก็บกวาดเอง
 * พอเต็มแล้วแม้แต่หน้าเข้าสู่ระบบก็ตอบ 500 เพราะขอ connection ไม่ได้
 *
 * ปิดเฉพาะที่สถานะ idle เท่านั้น — ตัวที่กำลังทำงาน (active) และตัวที่ค้างอยู่กลาง
 * ทรานแซกชันไม่แตะ เพราะอาจกำลังเขียนข้อมูลจริงอยู่ ส่วน pool ของแอปจะเปิด
 * connection ใหม่ให้เองเมื่อต้องใช้ การปิดตัว idle จึงไม่กระทบผู้ใช้
 */

import 'dotenv/config';
import { openDb } from './test-login.mjs';

const confirm = process.argv.includes('--confirm');
const IDLE_SECONDS = Number(process.argv[process.argv.indexOf('--seconds') + 1]) || 60;

const db = openDb();
await db.connect();

const { rows: [limit] } = await db.query(`SHOW max_connections`);
const { rows: [reserved] } = await db.query(`SHOW superuser_reserved_connections`);
const usable = Number(limit.max_connections) - Number(reserved.superuser_reserved_connections);

const { rows: candidates } = await db.query(
  `SELECT pid, state, EXTRACT(EPOCH FROM (now() - state_change))::int AS idle_seconds
     FROM pg_stat_activity
    WHERE datname = current_database()
      AND pid <> pg_backend_pid()
      AND state = 'idle'
      AND now() - state_change > make_interval(secs => $1)
    ORDER BY state_change`,
  [IDLE_SECONDS]
);

const { rows: [used] } = await db.query(
  `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()`
);

console.log(`\nใช้อยู่ ${used.n} จาก ${usable} สล็อต`);
console.log(`ค้างในสถานะ idle เกิน ${IDLE_SECONDS} วินาที: ${candidates.length} รายการ`);
for (const c of candidates) console.log(`  pid ${c.pid} · ค้างมา ${c.idle_seconds} วิ`);

if (candidates.length === 0) {
  console.log('\nไม่มีอะไรต้องคืน\n');
  await db.end();
  process.exit(0);
}

if (!confirm) {
  console.log('\nยังไม่ได้ปิด — สั่งอีกครั้งด้วย --confirm ถ้าต้องการคืนสล็อตจริง\n');
  await db.end();
  process.exit(0);
}

let closed = 0;
for (const c of candidates) {
  const { rows: [r] } = await db.query(`SELECT pg_terminate_backend($1) AS ok`, [c.pid]);
  if (r.ok) closed += 1;
}

const { rows: [after] } = await db.query(
  `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()`
);
console.log(`\nคืนสล็อตแล้ว ${closed} รายการ · ตอนนี้ใช้อยู่ ${after.n} จาก ${usable}\n`);

await db.end();
