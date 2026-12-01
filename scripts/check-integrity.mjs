/**
 * ตรวจความสอดคล้องของข้อมูลจริงในฐานข้อมูล
 *   node scripts/check-integrity.mjs
 *
 * ไม่ใช่การทดสอบโค้ด แต่เป็นการถามฐานข้อมูลว่า "มีแถวที่ไม่ควรมีอยู่ไหม" — บั๊ก
 * ตรรกะที่หลุดผ่านการทดสอบมักโผล่ตรงนี้ก่อน เช่น ยอดชำระบนเอกสารไม่ตรงกับผลรวม
 * ของงวดที่รับจริง หรือของในคลังติดลบ
 */

import 'dotenv/config';
import pg from 'pg';

const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

let problems = 0;

async function probe(label, sql, explain) {
  const { rows } = await db.query(sql);
  if (rows.length === 0) {
    console.log(`  ✓ ${label}`);
    return;
  }
  problems += rows.length;
  console.log(`  ✗ ${label} — พบ ${rows.length} รายการ`);
  if (explain) console.log(`     ${explain}`);
  rows.slice(0, 5).forEach((r) => console.log(`     ${JSON.stringify(r)}`));
}

console.log('\n1) เอกสารขาย');
await probe(
  'ยอดที่ชำระบนเอกสารตรงกับผลรวมงวดที่รับจริง',
  `SELECT d."docNumber", d."paidAmount", COALESCE(SUM(p.amount), 0) AS "sumPayments"
     FROM sales_documents d
     LEFT JOIN sales_payments p ON p."documentId" = d.id
    WHERE d."deletedAt" IS NULL
    GROUP BY d.id
   HAVING ABS(d."paidAmount" - COALESCE(SUM(p.amount), 0)) > 0.01
      AND COALESCE(SUM(p.amount), 0) > 0`,
  'paidAmount ควรเป็นผลรวมของ sales_payments เสมอ'
);
await probe(
  'ยอดสุทธิไม่ติดลบ',
  `SELECT "docNumber", "grandTotal" FROM sales_documents WHERE "deletedAt" IS NULL AND "grandTotal" < 0`
);
await probe(
  'เลขที่เอกสารไม่ซ้ำภายในบริษัทเดียวกัน',
  `SELECT "companyId", "docNumber", count(*) FROM sales_documents WHERE "deletedAt" IS NULL
    GROUP BY 1,2 HAVING count(*) > 1`
);
await probe(
  'ใบที่แปลงแล้วชี้ไปยังเอกสารที่มีอยู่จริง',
  `SELECT d."docNumber" FROM sales_documents d
    WHERE d."convertedFromId" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM sales_documents s WHERE s.id = d."convertedFromId")`
);

console.log('\n2) คลังสินค้าและวัตถุดิบ');
await probe(
  'ของในคลังสินค้าไม่ติดลบ',
  `SELECT sku, name, quantity FROM inventory_items WHERE quantity < 0`
);
await probe(
  'ล็อตวัตถุดิบไม่ติดลบ',
  `SELECT id, "materialId", "remainingQuantity" FROM ctr_inventory_lots WHERE "remainingQuantity" < 0`
);
await probe(
  'ยอดคงเหลือของวัตถุดิบตรงกับผลรวมของล็อต',
  // นับเฉพาะล็อต active — ของที่กักไว้ (quarantined) หรือหมดอายุ ไม่ใช่ของที่หยิบใช้ได้
  // จึงไม่ควรอยู่ในยอดคงเหลือที่ใช้ตัดสต๊อก
  `SELECT m.sku, m."totalStock", COALESCE(SUM(l."remainingQuantity"), 0) AS lots
     FROM ctr_materials m
     LEFT JOIN ctr_inventory_lots l ON l."materialId" = m.id AND l.status = 'active'
    WHERE m."deletedAt" IS NULL
    GROUP BY m.id
   HAVING ABS(m."totalStock" - COALESCE(SUM(l."remainingQuantity"), 0)) > 0.01`,
  'totalStock ควรเท่ากับผลรวม remainingQuantity ของล็อตที่ยังหยิบใช้ได้'
);

console.log('\n3) รถตู้');
// การจองที่ยืนยันแล้วแต่ยังไม่มีคนกดรับงานยังไม่มีทริป (ทริปถูกสร้างตอนกดรับงาน)
// ที่ผิดจริงคืองานที่ออกเดินทางหรือปิดไปแล้วแต่ไม่มีทริป — ต้นทุนและกำไรของงานนั้นหายไปเลย
await probe(
  'งานที่เดินทางแล้ว/ปิดแล้วมีทริปผูกอยู่',
  `SELECT id, "customerName", "pickupAt", status FROM van_bookings
    WHERE status IN ('IN_PROGRESS','COMPLETED') AND "tripId" IS NULL`,
  'งานที่ทำไปแล้วต้องมีทริปไว้เก็บต้นทุน–กำไร'
);
await probe(
  'ทริปไม่มีเวลาส่งคืนก่อนเวลารับรถ',
  `SELECT b.id, b."pickupAt", b."returnAt" FROM van_bookings b WHERE b."returnAt" <= b."pickupAt"`
);
await probe(
  'ทริปที่ปิดงานแล้วมีต้นทุนบันทึกไว้',
  `SELECT id, "customerName" FROM van_trips
    WHERE status = 'COMPLETED' AND ("actualTotalCost" IS NULL OR "actualTotalCost" = 0)`,
  'ปิดงานแล้วแต่ต้นทุนเป็นศูนย์ = กำไรที่รายงานจะเกินจริง'
);

console.log('\n4) คน เวลา และวันลา');
await probe(
  'ไม่มีการลงเวลาซ้ำวันเดียวกัน',
  `SELECT "employeeId", "workDate", count(*) FROM attendances
    GROUP BY 1,2 HAVING count(*) > 1`
);
await probe(
  'วันลาคงเหลือไม่ติดลบ',
  `SELECT "employeeId", year, remaining FROM leave_balances WHERE remaining < 0`
);
await probe(
  'พนักงานที่ผูกบัญชีไว้ ชี้ไปยังผู้ใช้ที่มีอยู่จริง',
  `SELECT e."employeeCode" FROM employees e
    WHERE e."userId" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = e."userId" AND u."deletedAt" IS NULL)`
);
await probe(
  'บัญชีผู้ใช้หนึ่งบัญชีไม่ผูกกับพนักงานหลายคน',
  `SELECT "userId", count(*) FROM employees WHERE "userId" IS NOT NULL GROUP BY 1 HAVING count(*) > 1`
);

console.log('\n5) งานที่เปิดจากใบเสนอราคา');
for (const [label, table, column] of [
  ['ออเดอร์หม้อโปรด', 'ctr_orders', 'salesDocumentId'],
  ['การจองสถานที่', 'venue_bookings', 'salesDocumentId'],
  ['โครงการเอเจนซี่', 'marketing_projects', 'salesDocumentId'],
]) {
  await probe(
    `${label} ชี้ไปยังใบเสนอราคาที่มีอยู่จริงและบริษัทเดียวกัน`,
    `SELECT t.id FROM ${table} t
       JOIN sales_documents d ON d.id = t."${column}"
      WHERE t."${column}" IS NOT NULL AND d."companyId" <> t."companyId"`
  );
  await probe(
    `${label} ไม่เปิดซ้ำจากใบเดียวกัน`,
    `SELECT "${column}", count(*) FROM ${table}
      WHERE "${column}" IS NOT NULL GROUP BY 1 HAVING count(*) > 1`
  );
}

await db.end();
console.log(`\n${problems === 0 ? 'ไม่พบความผิดปกติ' : `พบ ${problems} รายการที่ควรตรวจ`}\n`);
process.exit(0);
