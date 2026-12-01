/**
 * ล้างข้อมูลของธุรกิจใดธุรกิจหนึ่ง (รถตู้ / หม้อโปรด)
 *   node scripts/wipe-business.mjs van catering            ดูว่าจะลบอะไร
 *   node scripts/wipe-business.mjs van catering --confirm  ลบจริง
 *
 * ลบจริง ไม่ใช่ประทับ deletedAt — ต่างจากปุ่มลบรายการในหน้าเว็บ เพราะนี่คือการ
 * "เริ่มต้นใหม่" ของทั้งธุรกิจ ข้อมูลที่ถูกลบแบบกู้คืนได้จะยังกินพื้นที่และยังโผล่
 * ในรายงานที่นับรวมของที่ลบแล้ว
 *
 * ต้องสำรองด้วย scripts/backup-db.mjs ก่อนเสมอ
 *
 * ไม่แตะตารางตั้งค่าที่ต้องมีถึงจะเปิดธุรกิจต่อได้ (สถานะออเดอร์ · หมวดหมู่ ·
 * เส้นทางเปลี่ยนสถานะ) — ล้างไปด้วยแล้วจะเปิดออเดอร์แรกไม่ได้เลย
 */

import 'dotenv/config';
import { openDb } from './test-login.mjs';

/**
 * ตารางของแต่ละธุรกิจ เรียงจากลูกไปหาแม่
 *
 * ลำดับสำคัญ — ลบแม่ก่อนลูกจะติด foreign key ทั้งชุด
 */
const BUSINESS = {
  van: {
    label: 'รถตู้ (thenext vip)',
    tables: [
      'van_contracts',
      'van_maintenance',
      'van_bookings',
      'van_trips',
      'van_customers',
    ],
    // เก็บไว้: van_cars · van_drivers · van_categories (รถ คนขับ และหมวดงานยังใช้ต่อ)
    keep: ['van_cars', 'van_drivers', 'van_categories'],
  },
  catering: {
    label: 'หม้อโปรด',
    tables: [
      'ctr_order_materials_usage',
      'ctr_order_other_costs',
      'ctr_order_status_history',
      'ctr_order_items',
      'ctr_payments',
      'ctr_deliveries',
      'ctr_orders',
      'ctr_quotation_items',
      'ctr_quotation_versions',
      'ctr_quotations',
      'ctr_waste_logs',
      'ctr_stock_movements',
      'ctr_inventory_lot_logs',
      'ctr_inventory_lots',
      'ctr_customer_feedback',
      'ctr_customer_addresses',
      'ctr_customers',
      'ctr_recurring_order_templates',
      'ctr_production_batch_orders',
      'ctr_production_batches',
    ],
    // เก็บไว้: สถานะออเดอร์ · เส้นทางเปลี่ยนสถานะ · หมวดวัตถุดิบ · วัตถุดิบ · เมนู · ซัพพลายเออร์
    keep: [
      'ctr_order_statuses',
      'ctr_order_status_transitions',
      'ctr_material_categories',
      'ctr_materials',
      'ctr_menus',
      'ctr_menu_categories',
      'ctr_suppliers',
      'ctr_settings',
    ],
  },
};

const args = process.argv.slice(2);
const confirm = args.includes('--confirm');
const targets = args.filter((a) => !a.startsWith('--'));

if (targets.length === 0 || targets.some((t) => !BUSINESS[t])) {
  console.error(`\nใช้: node scripts/wipe-business.mjs <${Object.keys(BUSINESS).join('|')}> [--confirm]\n`);
  process.exit(1);
}

const db = openDb();
await db.connect();

const plan = [];
for (const key of targets) {
  const spec = BUSINESS[key];
  for (const table of spec.tables) {
    const { rows } = await db
      .query(`SELECT count(*)::int AS n FROM ${table}`)
      .catch(() => ({ rows: [{ n: -1 }] }));
    plan.push({ business: spec.label, table, count: rows[0].n });
  }
}

const total = plan.filter((p) => p.count > 0).reduce((s, p) => s + p.count, 0);
console.log(`\nจะล้าง ${total.toLocaleString('th-TH')} แถว`);
for (const p of plan) {
  if (p.count > 0) console.log(`  ${String(p.count).padStart(6)}  ${p.table}`);
  else if (p.count < 0) console.log(`       -  ${p.table} (ไม่มีตารางนี้)`);
}

console.log('\nเก็บไว้ (ตั้งค่าที่ต้องมีถึงจะเปิดธุรกิจต่อได้):');
for (const key of targets) console.log(`  ${BUSINESS[key].label}: ${BUSINESS[key].keep.join(' · ')}`);

if (!confirm) {
  console.log('\nยังไม่ได้ลบ — สั่งอีกครั้งด้วย --confirm ถ้าต้องการลบจริง\n');
  await db.end();
  process.exit(0);
}

const tables = plan.filter((p) => p.count >= 0).map((p) => `"${p.table}"`);
await db.query('BEGIN');
try {
  // ตัดครั้งเดียวทุกตาราง จึงไม่ต้องกังวลลำดับ foreign key และไม่มีจังหวะค้างครึ่งทาง
  await db.query(`TRUNCATE TABLE ${tables.join(', ')} RESTART IDENTITY CASCADE`);
  await db.query('COMMIT');
} catch (err) {
  await db.query('ROLLBACK');
  console.error('\nล้างไม่สำเร็จ ข้อมูลยังอยู่ครบ:', err.message, '\n');
  await db.end();
  process.exit(1);
}

console.log('\nล้างเรียบร้อย — ตรวจยอดคงเหลือ:');
for (const p of plan.filter((x) => x.count >= 0)) {
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM ${p.table}`);
  if (rows[0].n > 0) console.log(`  ⚠ ${p.table} ยังเหลือ ${rows[0].n}`);
}

/**
 * ต้นทุน/สต๊อกที่ค้างบนวัตถุดิบต้องรีเซ็ตด้วย
 *
 * ล็อตถูกล้างไปแล้ว แต่ยอดรวมที่แคชไว้บนแถววัตถุดิบยังค้าง — หน้าคลังจะโชว์
 * "มีของ 20 กก." ทั้งที่ไม่มีล็อตสักใบ ซึ่งอ่านแล้วขัดกันเอง
 */
if (targets.includes('catering')) {
  const { rowCount } = await db.query(
    `UPDATE ctr_materials SET "totalStock" = 0, "totalStockValue" = 0, "avgCost" = NULL`
  );
  console.log(`  รีเซ็ตยอดคงคลังของวัตถุดิบ ${rowCount} รายการ`);
}

console.log('');
await db.end();
