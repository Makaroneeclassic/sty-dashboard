/**
 * ล้างข้อมูลการใช้งานทั้งหมด เหลือไว้เฉพาะสิ่งที่ตั้งค่าไว้เอง
 *   node scripts/wipe-data.mjs            ดูว่าจะลบอะไรบ้าง (ไม่ลบจริง)
 *   node scripts/wipe-data.mjs --confirm  ลบจริง
 *
 * ต้องสำรองข้อมูลด้วย scripts/backup-db.mjs ก่อนเสมอ — สคริปต์นี้กู้กลับเองไม่ได้
 *
 * สิ่งที่เก็บไว้แบ่งเป็นสองพวก:
 *   1. ที่ผู้ใช้สั่งให้เก็บ — บัญชี owner · วันหยุดประจำปี · ข้อมูลบริษัท + VAT
 *   2. ตารางอ้างอิงที่ระบบต้องใช้ถึงจะทำงานได้ — ประเภทการลา สายธุรกิจ การตั้งค่า
 *      แจ้งเตือน ถ้าล้างไปด้วยจะกลายเป็นระบบที่เปิดได้แต่สร้างอะไรไม่ได้เลย
 *
 * ตัดด้วย TRUNCATE ... CASCADE ครั้งเดียวทุกตาราง จึงไม่ต้องเรียงลำดับตาม foreign key
 * และไม่มีจังหวะที่ข้อมูลค้างครึ่ง ๆ กลาง ๆ ระหว่างทาง
 */

import 'dotenv/config';
import { openDb } from './test-login.mjs';

/** ตารางที่ไม่ถูกแตะเลย */
const KEEP = new Set([
  // ผู้ใช้สั่งให้เก็บ
  'companies',
  'company_holidays',
  'users', // ลบเฉพาะบัญชีที่ไม่ใช่ owner ด้านล่าง ไม่ได้ truncate ทั้งตาราง
  // ตั้งค่าที่ผูกกับบริษัท ไม่ใช่ข้อมูลการใช้งาน
  'departments',
  'leave_types',
  'business_lines',
  'external_systems',
  'line_groups',
  'notification_settings',
]);

const confirm = process.argv.includes('--confirm');

const db = openDb();
await db.connect();

const { rows: tables } = await db.query(
  `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT LIKE '\\_%' ORDER BY tablename`
);

const targets = tables.map((t) => t.tablename).filter((t) => !KEEP.has(t));

// นับก่อนลบ เพื่อรายงานว่าลบอะไรไปเท่าไร — เลขนี้คือสิ่งที่เทียบกับไฟล์สำรองได้
const counts = {};
for (const t of targets) {
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM "${t}"`);
  if (rows[0].n > 0) counts[t] = rows[0].n;
}
const { rows: extraUsers } = await db.query(`SELECT count(*)::int AS n FROM users WHERE role <> 'owner'`);
const { rows: owners } = await db.query(`SELECT email FROM users WHERE role = 'owner' ORDER BY email`);

const totalRows = Object.values(counts).reduce((a, b) => a + b, 0) + extraUsers[0].n;

console.log(`\nจะล้าง ${Object.keys(counts).length} ตาราง · ${totalRows.toLocaleString('th-TH')} แถว`);
for (const [t, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(n).padStart(6)}  ${t}`);
}
console.log(`  ${String(extraUsers[0].n).padStart(6)}  users (เฉพาะที่ไม่ใช่ owner)`);
console.log(`\nเก็บไว้: ${[...KEEP].join(' · ')}`);
console.log(`บัญชี owner ที่เหลือ: ${owners.map((o) => o.email).join(' · ')}`);

if (!confirm) {
  console.log('\nยังไม่ได้ลบ — สั่งอีกครั้งด้วย --confirm ถ้าต้องการลบจริง\n');
  await db.end();
  process.exit(0);
}

if (owners.length === 0) {
  console.error('\nไม่พบบัญชี owner — หยุดไว้ก่อน ไม่งั้นจะเข้าระบบไม่ได้อีกเลย\n');
  await db.end();
  process.exit(1);
}

const quoted = targets.map((t) => `"${t}"`).join(', ');
await db.query('BEGIN');
try {
  await db.query(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
  // ทำหลัง truncate เพราะแถวที่อ้างถึงผู้ใช้เหล่านี้ถูกล้างไปแล้ว การลบจึงไม่ติด foreign key
  await db.query(`DELETE FROM users WHERE role <> 'owner'`);
  await db.query('COMMIT');
} catch (err) {
  await db.query('ROLLBACK');
  console.error('\nล้างไม่สำเร็จ ข้อมูลยังอยู่ครบ:', err.message, '\n');
  await db.end();
  process.exit(1);
}

const { rows: after } = await db.query(`SELECT count(*)::int AS n FROM users`);
console.log(`\nล้างเรียบร้อย — เหลือผู้ใช้ ${after[0].n} บัญชี\n`);
await db.end();
