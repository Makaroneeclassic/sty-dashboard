/**
 * สำรองข้อมูลทั้งฐานเป็นไฟล์ JSON
 *   node scripts/backup-db.mjs [ที่เก็บ]
 *
 * เขียนเองแทน pg_dump เพราะเครื่องนี้ไม่มีเครื่องมือของ PostgreSQL ติดตั้งไว้
 * ผลลัพธ์คือหนึ่งไฟล์ต่อหนึ่งตาราง พร้อม manifest ที่บอกจำนวนแถว — ตรวจได้ทันที
 * ว่าสำรองครบไหมโดยไม่ต้องเปิดไฟล์ใหญ่ ๆ อ่าน
 *
 * เก็บเป็น JSON ไม่ใช่ SQL เพราะจุดประสงค์คือ "กู้ข้อมูลกลับได้ถ้าลบพลาด" —
 * โครงตารางสร้างใหม่จาก Prisma schema ได้อยู่แล้ว สิ่งที่สร้างใหม่ไม่ได้คือข้อมูล
 */

import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { openDb } from './test-login.mjs';

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dir = process.argv[2] ?? join(process.cwd(), 'backups', `pg-${stamp}`);

const db = openDb();
await db.connect();

mkdirSync(dir, { recursive: true });

const { rows: tables } = await db.query(
  `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
);

const manifest = { takenAt: new Date().toISOString(), tables: {} };
let total = 0;

for (const { tablename } of tables) {
  const { rows } = await db.query(`SELECT * FROM "${tablename}"`);
  manifest.tables[tablename] = rows.length;
  total += rows.length;
  // เขียนทุกตารางแม้ตารางว่าง เพื่อให้รู้ว่า "ว่างจริง" ไม่ใช่ "สำรองไม่ครบ"
  writeFileSync(
    join(dir, `${tablename}.json`),
    // BigInt/Decimal ของ pg มาเป็นสตริงอยู่แล้ว ส่วน Buffer ต้องแปลงเองไม่งั้นได้ {type:'Buffer'}
    JSON.stringify(rows, (_k, v) => (Buffer.isBuffer(v) ? v.toString('base64') : v), 0),
    'utf8'
  );
}

writeFileSync(join(dir, '_manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
await db.end();

const filled = Object.entries(manifest.tables).filter(([, n]) => n > 0);
console.log(`สำรองแล้ว ${tables.length} ตาราง · ${total.toLocaleString('th-TH')} แถว`);
console.log(`  มีข้อมูล ${filled.length} ตาราง`);
console.log(`  เก็บที่ ${dir}`);
