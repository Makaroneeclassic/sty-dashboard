/**
 * แปลง prisma/schema.prisma จาก MySQL เป็น PostgreSQL
 *
 * รันครั้งเดียวตอนย้ายฐานข้อมูล เก็บไว้เป็นหลักฐานว่าการแปลงทำอะไรบ้าง
 * (และให้ตรวจย้อนได้ว่าไม่มีชนิดข้อมูลไหนถูกแปลงผิด)
 *
 *   node scripts/to-postgres.mjs           # ดูว่าจะเปลี่ยนอะไรบ้าง
 *   node scripts/to-postgres.mjs --write   # เขียนทับจริง
 */

import { readFile, writeFile } from 'fs/promises';

const SCHEMA = new URL('../prisma/schema.prisma', import.meta.url);

/** ชนิดข้อมูลที่ MySQL กับ PostgreSQL ต่างกัน */
const RULES = [
  {
    from: /provider = "mysql"/g,
    to: 'provider = "postgresql"',
    why: 'เปลี่ยน datasource provider',
  },
  {
    // MySQL ไม่มีชนิด UUID จึงใช้ CHAR(36) แทน — PostgreSQL มี uuid ในตัว
    // ซึ่งเก็บเป็น 16 ไบต์ เทียบเท่ากันเร็วกว่า และ index เล็กกว่าครึ่งหนึ่ง
    from: /@db\.Char\(36\)/g,
    to: '@db.Uuid',
    why: 'CHAR(36) -> uuid ดั้งเดิมของ PostgreSQL',
  },
  {
    // DATETIME ของ MySQL ไม่มี timezone — timestamptz เก็บ UTC จริงและแปลงให้ตอนอ่าน
    from: /@db\.DateTime\(3\)/g,
    to: '@db.Timestamptz(3)',
    why: 'DATETIME(3) -> timestamptz(3) (เก็บ UTC พร้อม timezone)',
  },
  {
    // PostgreSQL มี text เดียวไม่มีการแบ่ง TINY/MEDIUM/LONG
    from: /@db\.MediumText/g,
    to: '@db.Text',
    why: 'MEDIUMTEXT -> text',
  },
];

const original = await readFile(SCHEMA, 'utf8');
let output = original;
const summary = [];

for (const rule of RULES) {
  const count = (output.match(rule.from) ?? []).length;
  if (count > 0) output = output.replace(rule.from, rule.to);
  summary.push({ แปลง: rule.why, จำนวน: count });
}

console.table(summary);

const write = process.argv.includes('--write');
if (write) {
  await writeFile(SCHEMA, output, 'utf8');
  console.log('\n✅ เขียนทับ prisma/schema.prisma แล้ว');
} else {
  console.log('\n(ยังไม่เขียนไฟล์ — ใส่ --write เพื่อบันทึกจริง)');
}
