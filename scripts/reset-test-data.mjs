/**
 * ล้างเฉพาะข้อมูลที่ชุดทดสอบ end-to-end สร้างขึ้น เพื่อให้รันชุดทดสอบซ้ำได้
 *
 *   node scripts/reset-test-data.mjs
 *
 * ชุดทดสอบปิดรอบเงินเดือนเป็นขั้นตอนสุดท้าย พอรันรอบสองจึงยื่น OT เข้ารอบนั้นไม่ได้
 * แล้วล้มต่อกันเป็นลูกโซ่ — สคริปต์นี้คืนสถานะให้เหมือนเพิ่ง seed เสร็จ
 *
 * ข้อมูลตั้งต้นจาก seed (PR-2569-0001, QT-2569-0001) และข้อมูลธุรกิจที่ย้ายมาจาก
 * ระบบเดิม (รถตู้ 223 แถว) ไม่ถูกแตะต้อง — เงื่อนไขระบุไว้ชัดในทุกคำสั่งลบ
 * และท้ายสคริปต์พิมพ์จำนวนคงเหลือให้ตรวจซ้ำ
 */

import 'dotenv/config';
import pg from 'pg';

const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode'); // ดู lib/db.js — pg ใหม่ตีความ require เป็น verify-full

const client = new pg.Client({
  connectionString: url.toString(),
  ssl: { rejectUnauthorized: false },
});
await client.connect();

const KEEP_PR = 'PR-2569-0001';
const KEEP_QT = 'QT-2569-0001';

// เรียงตาม foreign key: ลูกก่อนแม่เสมอ
const STEPS = [
  ['สลิปเงินเดือน', 'DELETE FROM payslips'],
  ['รอบเงินเดือน', 'DELETE FROM payroll_periods'],
  ['ใบเบิก OT', 'DELETE FROM overtime_requests'],

  ['ประวัติใบขอซื้อที่ทดสอบ',
    `DELETE FROM purchase_request_events
      WHERE "requestId" IN (SELECT id FROM purchase_requests WHERE "prNumber" <> $1)`,
    KEEP_PR],
  ['รายการในใบขอซื้อที่ทดสอบ',
    `DELETE FROM purchase_request_items
      WHERE "requestId" IN (SELECT id FROM purchase_requests WHERE "prNumber" <> $1)`,
    KEEP_PR],
  ['ใบขอซื้อที่ทดสอบ', 'DELETE FROM purchase_requests WHERE "prNumber" <> $1', KEEP_PR],

  ['รายการในเอกสารขายที่ทดสอบ',
    `DELETE FROM sales_document_items
      WHERE "documentId" IN (SELECT id FROM sales_documents WHERE "docNumber" <> $1)`,
    KEEP_QT],
  ['เอกสารขายที่ทดสอบ', 'DELETE FROM sales_documents WHERE "docNumber" <> $1', KEEP_QT],
];

console.log('\n→ ล้างข้อมูลที่ชุดทดสอบสร้าง\n');
for (const [label, sql, keep] of STEPS) {
  // PostgreSQL บังคับให้พารามิเตอร์ทุกตัวที่ส่งไปถูกใช้จริงในคำสั่ง
  // แต่ละคำสั่งจึงใช้ $1 ของตัวเอง ไม่ใช้ตัวยึดร่วมกันข้ามคำสั่ง
  const res = await client.query(sql, keep === undefined ? [] : [keep]);
  console.log(`  ${String(res.rowCount).padStart(4)} ${label}`);
}

// ไม่ต้องแตะเคาน์เตอร์เลขที่เอกสาร — nextDocNumber ใน lib/tax.js ปรับค่าให้ตรงกับ
// เลขสูงสุดที่มีอยู่จริงทุกครั้งที่ออกเลขใหม่ เลขจึงเดินต่อได้เองหลังลบข้อมูล

const left = await client.query(`
  SELECT 'purchase_requests' AS "ตาราง", COUNT(*)::int AS "คงเหลือ" FROM purchase_requests
  UNION ALL SELECT 'sales_documents', COUNT(*) FROM sales_documents
  UNION ALL SELECT 'payroll_periods', COUNT(*) FROM payroll_periods
  UNION ALL SELECT 'overtime_requests', COUNT(*) FROM overtime_requests
  UNION ALL SELECT 'van_trips (ต้องคง 88)', COUNT(*) FROM van_trips
  UNION ALL SELECT 'employees (ต้องคงครบ)', COUNT(*) FROM employees`);
console.log('\nคงเหลือหลังล้าง:');
console.table(left.rows);

await client.end();
