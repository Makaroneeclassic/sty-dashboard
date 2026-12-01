/**
 * ล้างข้อมูลหม้อโปรดที่ชุดทดสอบสร้าง เพื่อให้รันทดสอบซ้ำได้จากสถานะเดียวกัน
 *
 *   node scripts/reset-catering-test.mjs
 *
 * ลบเฉพาะข้อมูลธุรกรรม (ออเดอร์ · ล็อต · การเคลื่อนไหว · ของเสีย · การชำระเงิน)
 * ตารางอ้างอิงที่ seed ไว้ (สถานะ กติกา วัตถุดิบ เมนู ลูกค้า) ไม่ถูกแตะ
 */

import 'dotenv/config';
import pg from 'pg';

const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode');

const client = new pg.Client({
  connectionString: url.toString(),
  ssl: { rejectUnauthorized: false },
});
await client.connect();

// เรียงตาม foreign key: ลูกก่อนแม่เสมอ
const STEPS = [
  ['การเคลื่อนไหวสต๊อก', 'DELETE FROM ctr_stock_movements'],
  ['บันทึกของเสีย', 'DELETE FROM ctr_waste_logs'],
  ['การใช้วัตถุดิบ', 'DELETE FROM ctr_order_materials_usage'],
  ['ต้นทุนอื่นของออเดอร์', 'DELETE FROM ctr_order_other_costs'],
  ['ประวัติสถานะ', 'DELETE FROM ctr_order_status_history'],
  ['การชำระเงิน', 'DELETE FROM ctr_payments'],
  ['รายการในออเดอร์', 'DELETE FROM ctr_order_items'],
  ['การจัดส่ง', 'DELETE FROM ctr_deliveries'],
  ['ออเดอร์', 'DELETE FROM ctr_orders'],
  ['ล็อตวัตถุดิบ', 'DELETE FROM ctr_inventory_lots'],
];

console.log('\n→ ล้างข้อมูลธุรกรรมของหม้อโปรด\n');
for (const [label, sql] of STEPS) {
  const res = await client.query(sql);
  console.log(`  ${String(res.rowCount).padStart(4)} ${label}`);
}

// ยอดคงเหลือของวัตถุดิบต้องกลับเป็นศูนย์ตามล็อตที่ถูกลบไป
const reset = await client.query(
  `UPDATE ctr_materials SET "totalStock" = 0, "totalStockValue" = 0, "avgCost" = NULL`
);
console.log(`  ${String(reset.rowCount).padStart(4)} ยอดคงเหลือวัตถุดิบ (คืนเป็นศูนย์)`);

const kept = await client.query(`
  SELECT 'สถานะออเดอร์' AS "ตาราง", COUNT(*)::int AS "คงเหลือ" FROM ctr_order_statuses
  UNION ALL SELECT 'กติกาเปลี่ยนสถานะ', COUNT(*) FROM ctr_order_status_transitions
  UNION ALL SELECT 'วัตถุดิบ', COUNT(*) FROM ctr_materials
  UNION ALL SELECT 'ลูกค้า', COUNT(*) FROM ctr_customers`);
console.log('\nตารางอ้างอิงที่คงไว้:');
console.table(kept.rows);

await client.end();
