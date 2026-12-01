/**
 * เติมวันส่งของออเดอร์หม้อโปรดจากระบบเดิม
 *   node scripts/backfill-delivery-date.mjs            ดูว่าจะเติมกี่รายการ
 *   node scripts/backfill-delivery-date.mjs --confirm  เติมจริง
 *
 * ระบบเดิมเก็บ orders.delivery_date / delivery_time ไว้ แต่ตอนย้ายข้อมูลรอบแรก
 * ตาราง ctr_orders ยังไม่มีคอลัมน์นี้ ข้อมูลจึงตกหล่นไปเงียบ ๆ — ตัวนำเข้าไม่ได้
 * รายงานว่าข้ามอะไร เพราะมันแม็พเฉพาะคอลัมน์ที่มีอยู่ทั้งสองฝั่ง
 *
 * ต้องเปิด CATERING_DATABASE_URL ใน .env ชั่วคราวก่อนรัน
 */

import 'dotenv/config';
import mysql from 'mysql2/promise';
import { openDb } from './test-login.mjs';

const confirm = process.argv.includes('--confirm');
const url = process.env.CATERING_DATABASE_URL;

if (!url) {
  console.error(
    '\nยังไม่ได้เปิด CATERING_DATABASE_URL ใน .env\n' +
    'เอาเครื่องหมาย # หน้าบรรทัดนั้นออกชั่วคราว แล้วรันใหม่ (ปิดกลับหลังเติมเสร็จ)\n'
  );
  process.exit(1);
}

const my = await mysql.createConnection(url);
const pg = openDb();
await pg.connect();

const [legacy] = await my.query(
  `SELECT order_number, delivery_date, delivery_time
     FROM orders
    WHERE delivery_date IS NOT NULL`
);
console.log(`\nระบบเดิมมีวันส่ง ${legacy.length} ออเดอร์`);

const { rows: missing } = await pg.query(
  `SELECT "orderNumber" FROM ctr_orders WHERE "deliveryDate" IS NULL`
);
const need = new Set(missing.map((r) => r.orderNumber));
const todo = legacy.filter((r) => need.has(r.order_number));

console.log(`ฝั่งนี้ยังไม่มีวันส่ง ${need.size} ออเดอร์ · เติมได้ ${todo.length} ออเดอร์\n`);
for (const r of todo.slice(0, 10)) {
  console.log(`  ${r.order_number} -> ${String(r.delivery_date).slice(0, 15)} ${r.delivery_time ?? ''}`);
}
if (todo.length > 10) console.log(`  … และอีก ${todo.length - 10} รายการ`);

if (!confirm) {
  console.log('\nยังไม่ได้เติม — สั่งอีกครั้งด้วย --confirm\n');
  await my.end();
  await pg.end();
  process.exit(0);
}

let filled = 0;
for (const r of todo) {
  const { rowCount } = await pg.query(
    `UPDATE ctr_orders
        SET "deliveryDate" = $2,
            "deliveryTime" = COALESCE($3, "deliveryTime"),
            "updatedAt" = now()
      WHERE "orderNumber" = $1 AND "deliveryDate" IS NULL`,
    [r.order_number, r.delivery_date, r.delivery_time ? String(r.delivery_time) : null]
  );
  filled += rowCount;
}

const { rows: [left] } = await pg.query(
  `SELECT count(*)::int AS n FROM ctr_orders WHERE "deliveryDate" IS NULL`
);
console.log(`\nเติมวันส่งแล้ว ${filled} ออเดอร์ · ยังไม่มีวันส่งอีก ${left.n} ออเดอร์\n`);

await my.end();
await pg.end();
