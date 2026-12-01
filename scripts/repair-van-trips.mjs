/**
 * สร้างทริปย้อนหลังให้งานรถที่ปิดไปแล้วแต่ไม่มีทริปผูกอยู่
 *   node scripts/repair-van-trips.mjs            ดูว่าจะสร้างให้ใครบ้าง (ยังไม่เขียน)
 *   node scripts/repair-van-trips.mjs --confirm  สร้างจริง
 *
 * ระบบเดิม (carcar) สร้างแถวทริปตอนคนขับกดออกรถ งานที่ถูกปิดโดยไม่ได้ผ่านขั้นนั้น
 * จึงมีแต่ใบจอง ไม่มีทริป — พอย้ายเข้ามาที่นี่ งานเหล่านั้นเลยไม่มีต้นทุนและกำไร
 * ทั้งที่เก็บเงินลูกค้าไปแล้ว รายงานรายได้–กำไรรายเดือนจึงขาดงานพวกนี้ไป
 *
 * ข้อมูลที่ใส่ให้ทริปมาจากใบจองล้วน ๆ ไม่ได้เดาอะไรเพิ่ม — เป็นวิธีเดียวกับที่ปุ่ม
 * "รับงาน" ในระบบทำอยู่แล้วเมื่อเจอใบจองที่ยังไม่มีทริป (ดู app/api/van/bookings/[id])
 *
 * ทุกแถวที่สร้างจากสคริปต์นี้ถูกกำกับไว้ใน driverRemarks ว่าเป็นการสร้างย้อนหลัง
 * เพื่อให้แยกออกจากทริปที่คนขับกรอกเองจริง ๆ
 */

import 'dotenv/config';
import { openDb } from './test-login.mjs';

const MARK = 'สร้างย้อนหลังจากใบจองตอนย้ายข้อมูล — ระบบเดิมไม่มีแถวทริปของงานนี้';
const confirm = process.argv.includes('--confirm');

const db = openDb();
await db.connect();

const { rows } = await db.query(
  `SELECT b.id, b."companyId", b."customerName", b."dropoffLocation", b.category,
          b."pickupAt", b."returnAt", b."estimatedPrice", b."carId", b."driverId",
          b."tripStartedAt", b."tripCompletedAt", b.status
     FROM van_bookings b
    WHERE b.status IN ('COMPLETED', 'IN_PROGRESS')
      AND b."tripId" IS NULL
    ORDER BY b.id`
);

if (rows.length === 0) {
  console.log('\nไม่มีงานที่ต้องซ่อม — ทุกงานที่ปิดแล้วมีทริปผูกอยู่ครบ\n');
  await db.end();
  process.exit(0);
}

console.log(`\nพบ ${rows.length} งานที่ปิดแล้วแต่ไม่มีทริป\n`);
for (const b of rows) {
  const price = Number(b.estimatedPrice ?? 0);
  console.log(
    `  #${b.id} · ${b.customerName ?? '-'} · ${b.dropoffLocation ?? '-'}\n` +
    `      รับรถ ${fmt(b.pickupAt)} · คืนรถ ${fmt(b.returnAt)} · ` +
    `${price ? price.toLocaleString('th-TH') + ' บาท' : 'ไม่ได้ระบุราคา'}`
  );
}

if (!confirm) {
  console.log('\nยังไม่ได้สร้าง — สั่งอีกครั้งด้วย --confirm ถ้าต้องการสร้างจริง\n');
  await db.end();
  process.exit(0);
}

let made = 0;
for (const b of rows) {
  await db.query('BEGIN');
  try {
    const { rows: [trip] } = await db.query(
      `INSERT INTO van_trips
         ("companyId", "bookingId", "customerName", destination, category, status,
          "estDays", "estPrice", "quotedTotal", "carId", "driverId",
          "travelStartAt", "completedAt", "driverRemarks", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $10, $11, $12, $13, now(), now())
       RETURNING id`,
      [
        b.companyId,
        b.id,
        b.customerName,
        b.dropoffLocation,
        b.category,
        /**
         * ปิดงานแล้วก็ยังไม่ตั้งเป็น COMPLETED
         *
         * ระบบเดิมไม่มีแถวทริปของงานพวกนี้ จึงไม่มีค่าน้ำมัน ค่าทางด่วน ค่าล่วงเวลา
         * หรือเลขไมล์เลย ถ้าตั้งเป็น "ปิดแล้ว" ระบบจะคิดว่าต้นทุนเป็นศูนย์แล้วรายงาน
         * กำไรเกินจริงทุกงาน — PENDING_REVIEW คือสถานะที่มีอยู่แล้วสำหรับ
         * "วิ่งจบแล้ว รอแอดมินกรอกต้นทุน" ซึ่งตรงกับความจริงของงานพวกนี้พอดี
         */
        b.status === 'COMPLETED' ? 'PENDING_REVIEW' : 'IN_PROGRESS',
        daysBetween(b.pickupAt, b.returnAt),
        b.estimatedPrice ?? null,
        b.carId,
        b.driverId,
        b.tripStartedAt ?? b.pickupAt,
        b.status === 'COMPLETED' ? (b.tripCompletedAt ?? b.returnAt) : null,
        MARK,
      ]
    );
    await db.query(`UPDATE van_bookings SET "tripId" = $1 WHERE id = $2`, [trip.id, b.id]);
    await db.query('COMMIT');
    made += 1;
    console.log(`  ✓ #${b.id} -> ทริป #${trip.id}`);
  } catch (err) {
    await db.query('ROLLBACK');
    console.log(`  ✗ #${b.id} — ${err.message}`);
  }
}

console.log(`\nสร้างทริปย้อนหลังแล้ว ${made} รายการ\n`);
await db.end();

/** จำนวนวันเช่า — เศษของวันปัดขึ้น ตรงกับที่ฝั่ง API ใช้ */
function daysBetween(from, to) {
  if (!from || !to) return 1;
  return Math.max(1, Math.ceil((new Date(to) - new Date(from)) / 86_400_000));
}

function fmt(value) {
  return value ? new Date(value).toLocaleDateString('th-TH', { dateStyle: 'medium' }) : '-';
}
