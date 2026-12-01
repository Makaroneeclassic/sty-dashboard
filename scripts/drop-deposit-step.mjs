/**
 * เอาขั้น "รับมัดจำแล้ว" ออกจากลำดับงานของหม้อโปรด
 *   node scripts/drop-deposit-step.mjs            ดูว่าจะเปลี่ยนอะไร
 *   node scripts/drop-deposit-step.mjs --confirm  เปลี่ยนจริง
 *
 * การรับเงินถูกบันทึกไว้ที่ใบเสนอราคาแล้ว การให้ครัวมากดซ้ำอีกขั้นหนึ่งจึงเป็นงาน
 * ที่ไม่ได้เพิ่มข้อมูลอะไร แถมออเดอร์ที่ลูกค้าจ่ายสดหน้างานจะค้างอยู่ขั้นนี้ตลอด
 *
 * ไม่ลบแถวสถานะทิ้ง เพราะประวัติการเปลี่ยนสถานะ (ctr_order_status_history) อ้างถึงอยู่
 * — ลบแล้วประวัติเก่าจะอ่านไม่ออก ปิดไม่ให้เข้าถึงได้ด้วยการตัดเส้นทางเข้าแทน
 */

import 'dotenv/config';
import { openDb } from './test-login.mjs';

const confirm = process.argv.includes('--confirm');
const db = openDb();
await db.connect();

const { rows: statuses } = await db.query(
  `SELECT id, code, "nameTh", "companyId" FROM ctr_order_statuses WHERE code IN ('quoted','deposit_paid','pre_prep')`
);
const byCompany = new Map();
for (const s of statuses) {
  if (!byCompany.has(s.companyId)) byCompany.set(s.companyId, {});
  byCompany.get(s.companyId)[s.code] = s.id;
}

const { rows: stuck } = await db.query(
  `SELECT o.id, o."orderNumber"
     FROM ctr_orders o JOIN ctr_order_statuses s ON s.id = o."currentStatusId"
    WHERE s.code = 'deposit_paid' AND o."deletedAt" IS NULL`
);
const { rows: routes } = await db.query(
  `SELECT t.id, f.code AS from_code, tt.code AS to_code
     FROM ctr_order_status_transitions t
     JOIN ctr_order_statuses f ON f.id = t."fromStatusId"
     JOIN ctr_order_statuses tt ON tt.id = t."toStatusId"
    WHERE f.code = 'deposit_paid' OR tt.code = 'deposit_paid'`
);

console.log(`\nออเดอร์ที่ค้างอยู่ขั้น "รับมัดจำแล้ว": ${stuck.length}`);
for (const o of stuck.slice(0, 10)) console.log(`  ${o.orderNumber}`);
if (stuck.length > 10) console.log(`  … และอีก ${stuck.length - 10}`);
console.log(`เส้นทางที่เกี่ยวกับขั้นนี้: ${routes.length}`);
for (const r of routes) console.log(`  ${r.from_code} -> ${r.to_code}`);

if (!confirm) {
  console.log('\nยังไม่ได้เปลี่ยน — สั่งอีกครั้งด้วย --confirm\n');
  await db.end();
  process.exit(0);
}

await db.query('BEGIN');
try {
  // 1. ย้ายออเดอร์ที่ค้างอยู่ไปขั้น "เตรียมของ" ซึ่งเป็นขั้นถัดไปตามลำดับเดิม
  for (const [companyId, codes] of byCompany) {
    if (!codes.deposit_paid || !codes.pre_prep) continue;
    await db.query(
      `UPDATE ctr_orders SET "currentStatusId" = $1, "statusChangedAt" = now(), "updatedAt" = now()
        WHERE "companyId" = $2 AND "currentStatusId" = $3 AND "deletedAt" IS NULL`,
      [codes.pre_prep, companyId, codes.deposit_paid]
    );
  }

  // 2. ตัดเส้นทางเข้า-ออกของขั้นนี้ทิ้ง จะได้ไม่มีใครกดเข้าไปได้อีก
  await db.query(
    `DELETE FROM ctr_order_status_transitions t
      USING ctr_order_statuses s
      WHERE (t."fromStatusId" = s.id OR t."toStatusId" = s.id) AND s.code = 'deposit_paid'`
  );

  // 3. ต่อเส้นทางตรงจาก "รออนุมัติ" ไป "เตรียมของ" แทนที่ทางเดิมที่ผ่านมัดจำ
  for (const [companyId, codes] of byCompany) {
    if (!codes.quoted || !codes.pre_prep) continue;
    await db.query(
      `INSERT INTO ctr_order_status_transitions ("companyId", "fromStatusId", "toStatusId", "requiresNote", description)
       VALUES ($1, $2, $3, false, 'เริ่มเตรียมของ')
       ON CONFLICT ("companyId", "fromStatusId", "toStatusId") DO NOTHING`,
      [companyId, codes.quoted, codes.pre_prep]
    );
  }

  // 4. ซ่อนขั้นนี้จากกระดานครัว แต่ยังเก็บแถวไว้ให้ประวัติเก่าอ่านออก
  await db.query(
    `UPDATE ctr_order_statuses
        SET description = 'เลิกใช้แล้ว — การรับเงินบันทึกที่ใบเสนอราคา'
      WHERE code = 'deposit_paid'`
  );

  await db.query('COMMIT');
} catch (err) {
  await db.query('ROLLBACK');
  console.error('\nเปลี่ยนไม่สำเร็จ ข้อมูลเดิมยังอยู่ครบ:', err.message, '\n');
  await db.end();
  process.exit(1);
}

const { rows: [left] } = await db.query(
  `SELECT count(*)::int AS n FROM ctr_orders o JOIN ctr_order_statuses s ON s.id = o."currentStatusId"
    WHERE s.code = 'deposit_paid' AND o."deletedAt" IS NULL`
);
console.log(`\nเรียบร้อย — ออเดอร์ที่ยังค้างขั้นนี้: ${left.n}\n`);
await db.end();
