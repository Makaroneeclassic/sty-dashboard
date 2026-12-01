/**
 * ตรวจว่าข้อมูลที่นำเข้าจากระบบเดิมยังครบอยู่
 *   node scripts/check-import.mjs              เทียบกับค่าที่บันทึกไว้ตอนนำเข้า
 *   node scripts/check-import.mjs --baseline   บันทึกค่าปัจจุบันเป็นค่าอ้างอิงใหม่
 *
 * ตรวจสองแบบตามสถานการณ์:
 *
 *   ถ้ายังเปิด VAN_DATABASE_URL / CATERING_DATABASE_URL อยู่ — เทียบจำนวนแถวกับ
 *   MySQL เดิมโดยตรง ซึ่งเป็นการตรวจที่แน่นอนที่สุด ใช้ตอนเพิ่งนำเข้าเสร็จ
 *
 *   ถ้าปิดไปแล้ว (สถานะปกติหลังย้ายเสร็จ) — เทียบกับ import-baseline.json ที่บันทึก
 *   ไว้ตอนนำเข้า เพื่อจับกรณีข้อมูลหายไปเงียบ ๆ ภายหลัง เช่น ลบพลาดหรือ cascade
 *
 * ไม่ตรวจว่า "ตารางอื่นต้องว่าง" เพราะหลังนำเข้าเสร็จก็มีการใช้งานจริงต่อทันที
 * การยืนยันว่าล้างสำเร็จเป็นหน้าที่ของ scripts/wipe-data.mjs ตอนที่รันจริง
 */

import 'dotenv/config';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import mysql from 'mysql2/promise';
import { openDb } from './test-login.mjs';

const BASELINE = join(process.cwd(), 'scripts', 'import-baseline.json');
const writeBaseline = process.argv.includes('--baseline');

let pass = 0, fail = 0, skip = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};
const note = (l) => { skip++; console.log(`  · ${l}`); };

/** ตารางที่ข้อมูลมาจากระบบเดิมล้วน — ชื่อฝั่ง MySQL คู่กับชื่อฝั่ง PostgreSQL */
const SOURCES = [
  {
    name: 'รถตู้ (carcar)',
    env: 'VAN_DATABASE_URL',
    tables: [
      ['customer', 'van_customers'],
      ['booking', 'van_bookings'],
      ['trip', 'van_trips'],
      ['maintenance', 'van_maintenance'],
      ['category', 'van_categories'],
      ['carsetting', 'van_cars'],
      ['driver', 'van_drivers'],
    ],
  },
  {
    name: 'หม้อโปรด (catering)',
    env: 'CATERING_DATABASE_URL',
    tables: [
      ['customers', 'ctr_customers'],
      ['customer_addresses', 'ctr_customer_addresses'],
      ['suppliers', 'ctr_suppliers'],
      ['material_categories', 'ctr_material_categories'],
      ['materials', 'ctr_materials'],
      ['inventory_lots', 'ctr_inventory_lots'],
      ['stock_movements', 'ctr_stock_movements'],
      ['order_statuses', 'ctr_order_statuses'],
      ['quotations', 'ctr_quotations'],
      ['quotation_items', 'ctr_quotation_items'],
      ['orders', 'ctr_orders'],
      ['order_items', 'ctr_order_items'],
      ['order_status_history', 'ctr_order_status_history'],
      ['order_materials_usage', 'ctr_order_materials_usage'],
      ['payments', 'ctr_payments'],
      ['waste_logs', 'ctr_waste_logs'],
    ],
  },
];

const pg = openDb();
await pg.connect();

const current = {};
for (const source of SOURCES) {
  for (const [, dst] of source.tables) {
    const { rows } = await pg.query(`SELECT count(*)::int AS n FROM "${dst}"`);
    current[dst] = rows[0].n;
  }
}

if (writeBaseline) {
  writeFileSync(
    BASELINE,
    JSON.stringify({ recordedAt: new Date().toISOString(), counts: current }, null, 2),
    'utf8'
  );
  console.log(`บันทึกค่าอ้างอิงแล้ว ${Object.keys(current).length} ตาราง -> ${BASELINE}`);
  await pg.end();
  process.exit(0);
}

// ---- 1. เทียบกับต้นทาง หรือกับค่าอ้างอิง --------------------------------------
for (const source of SOURCES) {
  console.log(`\n${source.name}`);
  const url = process.env[source.env];

  if (url) {
    const my = await mysql.createConnection(url);
    for (const [src, dst] of source.tables) {
      const [[a]] = await my.query(`SELECT count(*) AS n FROM \`${src}\``);
      // ฝั่งใหม่มากกว่าได้ (มีการเพิ่มงานใหม่หลังย้าย) แต่น้อยกว่าไม่ได้ = ข้อมูลหาย
      check(`${src} -> ${dst}`, current[dst] >= Number(a.n), `เดิม ${a.n} · ใหม่ ${current[dst]}`);
    }
    await my.end();
    continue;
  }

  if (!existsSync(BASELINE)) {
    note(`${source.env} ปิดอยู่ และยังไม่มีค่าอ้างอิง — สั่ง --baseline หลังนำเข้าเสร็จ`);
    continue;
  }
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')).counts;

  /**
   * ค่าอ้างอิงที่บันทึกไว้ตอนนำเข้าใช้ไม่ได้แล้วถ้ามีการล้างข้อมูลธุรกิจ
   *
   * scripts/wipe-business.mjs ล้างงานของธุรกิจทิ้งโดยตั้งใจ — การเทียบกับค่าเดิม
   * จะรายงานว่า "ข้อมูลหาย" ทุกตาราง ทั้งที่เป็นสิ่งที่ผู้ใช้สั่งเอง
   *
   * ถ้าตารางว่างทั้งชุด แปลว่าถูกล้าง ไม่ใช่หายไปทีละนิด — กรณีนั้นให้บอกว่า
   * ต้องบันทึกค่าอ้างอิงใหม่ แทนที่จะขึ้นว่าไม่ผ่าน
   */
  const wiped = source.tables.every(([, dst]) => current[dst] === 0);
  if (wiped) {
    note(`${source.name}: ตารางว่างทั้งหมด — ถูกล้างข้อมูลไปแล้ว (สั่ง --baseline เพื่อบันทึกค่าอ้างอิงใหม่)`);
    continue;
  }

  for (const [, dst] of source.tables) {
    if (baseline[dst] == null) { note(`${dst} ไม่มีในค่าอ้างอิง`); continue; }
    check(`${dst} ไม่มีข้อมูลหายไป`, current[dst] >= baseline[dst],
      `เคยมี ${baseline[dst]} · ตอนนี้ ${current[dst]}`);
  }
}

// ---- 2. ความสอดคล้องภายในของข้อมูลที่นำเข้ามา ---------------------------------
// จำนวนแถวครบแล้วยังใช้งานไม่ได้ ถ้า foreign key ชี้ไปยังแถวที่ไม่มีอยู่จริง
console.log('\nความสอดคล้องของข้อมูลที่นำเข้า');
const orphan = async (label, sql) => {
  const { rows } = await pg.query(sql);
  check(label, rows[0].n === 0, `พบ ${rows[0].n} รายการ`);
};
await orphan('ออเดอร์ทุกใบมีลูกค้าอยู่จริง',
  `SELECT count(*)::int AS n FROM ctr_orders o LEFT JOIN ctr_customers c ON c.id = o."customerId" WHERE c.id IS NULL`);
await orphan('รายการในออเดอร์ทุกแถวมีออเดอร์อยู่จริง',
  `SELECT count(*)::int AS n FROM ctr_order_items i LEFT JOIN ctr_orders o ON o.id = i."orderId" WHERE o.id IS NULL`);
await orphan('การรับชำระทุกแถวมีออเดอร์อยู่จริง',
  `SELECT count(*)::int AS n FROM ctr_payments p LEFT JOIN ctr_orders o ON o.id = p."orderId" WHERE o.id IS NULL`);
await orphan('ล็อตวัตถุดิบทุกแถวมีวัตถุดิบอยู่จริง',
  `SELECT count(*)::int AS n FROM ctr_inventory_lots l LEFT JOIN ctr_materials m ON m.id = l."materialId" WHERE m.id IS NULL`);
await orphan('การจองรถที่ผูกทริปไว้ ทริปนั้นมีอยู่จริง',
  `SELECT count(*)::int AS n FROM van_bookings b LEFT JOIN van_trips t ON t.id = b."tripId" WHERE b."tripId" IS NOT NULL AND t.id IS NULL`);

// ทุกแถวต้องผูกกับบริษัท ไม่งั้นจะไม่โผล่ในหน้าจอเลยเพราะทุกหน้ากรองตามบริษัท
for (const table of ['ctr_orders', 'ctr_customers', 'van_trips', 'van_bookings', 'van_customers']) {
  await orphan(`${table} ผูกกับบริษัทครบทุกแถว`,
    `SELECT count(*)::int AS n FROM "${table}" t LEFT JOIN companies c ON c.id = t."companyId" WHERE c.id IS NULL`);
}

// ---- 3. sequence ต้องเดินต่อจาก id ที่นำเข้ามา --------------------------------
// ถ้า sequence ยังอยู่ที่ 1 การสร้างรายการใหม่จะชนกับ id เดิมทันทีในครั้งแรก
console.log('\nการสร้างรายการใหม่ต่อจากข้อมูลเดิม');
for (const table of ['ctr_orders', 'ctr_customers', 'van_trips', 'van_bookings', 'van_customers']) {
  const { rows: [top] } = await pg.query(`SELECT COALESCE(max(id), 0) AS "maxId" FROM "${table}"`);
  const { rows: [seq] } = await pg.query(
    `SELECT COALESCE(last_value, 0) AS "seq" FROM pg_sequences
     WHERE schemaname = 'public' AND sequencename = $1`,
    [`${table}_id_seq`]
  );
  // ตาราง id เป็น uuid ไม่มี sequence — ข้ามไป ไม่ใช่ความผิดพลาด
  if (!seq) { note(`${table} ใช้ id แบบ uuid ไม่มี sequence`); continue; }
  check(`${table} sequence เดินต่อจาก id เดิม`,
    Number(seq.seq) >= Number(top.maxId),
    `id สูงสุด ${top.maxId} · sequence ${seq.seq}`);
}

// ---- 4. สิ่งที่ต้องรอดจากการล้างข้อมูล ----------------------------------------
console.log('\nสิ่งที่ต้องยังอยู่');
const one = async (sql) => (await pg.query(sql)).rows[0];
const owners = await one(`SELECT count(*)::int AS n FROM users WHERE role = 'owner'`);
check('ยังมีบัญชี owner เข้าระบบได้', owners.n > 0, `${owners.n} บัญชี`);
const holidays = await one(`SELECT count(*)::int AS n FROM company_holidays`);
check('วันหยุดประจำปียังอยู่', holidays.n > 0, `${holidays.n} วัน`);
const companies = await one(`SELECT count(*)::int AS n FROM companies`);
check('ข้อมูลบริษัทยังอยู่', companies.n > 0, `${companies.n} บริษัท`);

await pg.end();
console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}${skip ? ` · ข้าม ${skip}` : ''}\n`);
process.exit(fail === 0 ? 0 : 1);
