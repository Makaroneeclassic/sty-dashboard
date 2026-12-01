/**
 * นำเข้าข้อมูลธุรกิจรถตู้ (thenext vip) จากฐานข้อมูล `carcar` เข้ามาที่ cloud db
 *
 *   node scripts/import-van.mjs [--company RUSTY]
 *
 * ระบบเดิมไม่มีแนวคิด "หลายบริษัท" ทุกแถวจึงถูกผูกเข้ากับบริษัทที่ระบุ
 * (ค่าเริ่มต้น RUSTY) และ id เดิมถูกคงไว้ทั้งหมดเพื่อไม่ต้องไล่แม็พ foreign key
 *
 * สองเรื่องที่ต้องจัดการเพราะโครงตารางเดิมกับใหม่ไม่ตรงกัน:
 *
 *   1. ตารางเดิมหลายตัว (driver, customer, trip) ไม่มีคอลัมน์ updatedAt
 *      แต่ตารางใหม่บังคับให้มี — เติมจาก createdAt ถ้ามี ไม่งั้นใช้เวลาปัจจุบัน
 *
 *   2. ข้อมูลเดิมมี foreign key ที่ชี้ไปยังแถวที่ถูกลบไปแล้ว (MySQL ไม่ได้บังคับ)
 *      ถ้าใส่เข้ามาตรง ๆ PostgreSQL จะปฏิเสธทั้งแถว — จึงล้างค่า FK ที่ชี้ไปยัง
 *      แถวที่ไม่มีจริงออกก่อน แล้วรายงานให้เห็นว่าล้างไปกี่รายการ
 *
 * รันซ้ำได้ — ใช้ ON CONFLICT DO NOTHING และขยับ sequence ให้ท้ายสุด
 */

import 'dotenv/config';
import { readFileSync } from 'fs';
import { mysqlPool, pgClient, copyTable, resetSequence, printSummary } from './lib/pg-copy.mjs';

function ssl() {
  const caPath = process.env.DATABASE_CA_CERT;
  if (caPath) {
    try {
      return { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true };
    } catch {
      /* ตกไปใช้แบบไม่ตรวจใบรับรอง */
    }
  }
  return { rejectUnauthorized: false };
}

const companyCode = process.argv.includes('--company')
  ? process.argv[process.argv.indexOf('--company') + 1]
  : 'RUSTY';

const vanUrl = process.env.VAN_DATABASE_URL;
if (!vanUrl) {
  console.error('❌ ยังไม่ได้ตั้ง VAN_DATABASE_URL ใน .env');
  process.exit(1);
}

console.log(`→ นำเข้าข้อมูลรถตู้ (thenext vip) เข้าบริษัท ${companyCode}\n`);

const source = mysqlPool(vanUrl);
const target = await pgClient(process.env.DATABASE_URL, ssl());

const { rows } = await target.query('SELECT id, name FROM companies WHERE code = $1', [companyCode]);
if (rows.length === 0) {
  console.error(`❌ ไม่พบบริษัทรหัส ${companyCode} — รัน npm run db:seed ก่อน`);
  await target.end();
  await source.end();
  process.exit(1);
}
const companyId = rows[0].id;
console.log(`  บริษัทปลายทาง: ${rows[0].name}\n`);

/** เติม companyId และ updatedAt ที่ตารางเดิมไม่มี */
const base = (row) => ({
  ...row,
  companyId,
  updatedAt: row.updatedAt ?? row.createdAt ?? new Date(),
});

const results = [];
const dropped = [];

async function run(step) {
  const result = await copyTable({ source, target, ...step });
  results.push(result);
  console.log(`${result.error ? '✗' : '✓'} ${step.to.padEnd(20)} ${result.copied}/${result.total ?? 0}`);
  return result;
}

// ---- ตารางแม่: ไม่มี foreign key ไปไหน ----
await run({
  from: 'carsetting',
  to: 'van_cars',
  // ระบบเดิมใช้ createdAt เป็น "วันที่รถเข้าประจำการ" ซึ่งความหมายต่างจาก
  // createdAt ของตารางใหม่ จึงย้ายไปคอลัมน์ที่ตั้งชื่อให้ตรงความหมาย
  rename: { createdAt: 'inServiceAt' },
  transform: (row) => ({ ...row, companyId, updatedAt: row.updatedAt ?? new Date() }),
});
await run({ from: 'driver', to: 'van_drivers', transform: base });
await run({ from: 'customer', to: 'van_customers', transform: base });
await run({ from: 'category', to: 'van_categories', transform: (row) => ({ ...row, companyId }) });

// ---- อ่าน id ที่นำเข้าสำเร็จ เพื่อล้าง FK ที่ชี้ไปยังแถวที่ไม่มีจริง ----
async function idSet(table) {
  const { rows: r } = await target.query(`SELECT id FROM "${table}"`);
  return new Set(r.map((x) => x.id));
}
const carIds = await idSet('van_cars');
const driverIds = await idSet('van_drivers');
const customerIds = await idSet('van_customers');

/** ล้างค่า FK ที่ชี้ไปยังแถวที่ไม่มีจริง แล้วนับไว้รายงาน */
function cleanFk(row, field, validIds, label) {
  if (row[field] != null && !validIds.has(row[field])) {
    dropped.push(`${label}#${row.id}.${field}=${row[field]}`);
    return { ...row, [field]: null };
  }
  return row;
}

await run({
  from: 'booking',
  to: 'van_bookings',
  transform: (raw) => {
    let row = base(raw);
    row = cleanFk(row, 'carId', carIds, 'booking');
    row = cleanFk(row, 'driverId', driverIds, 'booking');
    row = cleanFk(row, 'customerId', customerIds, 'booking');
    // tripId ชี้ไปยัง van_trips ซึ่งยังไม่ได้นำเข้า — ล้างทิ้งแล้วเชื่อมกลับท้ายสุด
    return { ...row, tripId: null, __tripId: raw.tripId };
  },
  skipColumns: ['__tripId'],
});

await run({
  from: 'trip',
  to: 'van_trips',
  transform: (raw) => {
    let row = base(raw);
    row = cleanFk(row, 'carId', carIds, 'trip');
    row = cleanFk(row, 'driverId', driverIds, 'trip');
    return row;
  },
});

await run({
  from: 'maintenance',
  to: 'van_maintenance',
  transform: (raw) => {
    let row = { ...raw, companyId };
    row = cleanFk(row, 'carId', carIds, 'maintenance');
    row = cleanFk(row, 'driverId', driverIds, 'maintenance');
    return row;
  },
});

// ---- เชื่อม booking กลับไปยัง trip หลังนำเข้าทริปครบแล้ว ----
// การจองอ้างถึงทริปด้วย tripId แต่ทริปถูกนำเข้าทีหลัง จึงต้องเชื่อมย้อนกลับ
// อัปเดตเฉพาะคู่ที่ทริปปลายทางมีอยู่จริง — ทริปที่ถูกลบไปแล้วจะปล่อยเป็น null
console.log('\n→ เชื่อมการจองกลับไปยังทริป');
const [bookingTripPairs] = await source.query(
  'SELECT id, tripId FROM booking WHERE tripId IS NOT NULL'
);
let relinked = 0;
for (const pair of bookingTripPairs) {
  const res = await target.query(
    `UPDATE van_bookings SET "tripId" = $1
      WHERE id = $2 AND EXISTS (SELECT 1 FROM van_trips t WHERE t.id = $1)`,
    [pair.tripId, pair.id]
  );
  relinked += res.rowCount;
}
console.log(`  ✓ เชื่อมคืนได้ ${relinked}/${bookingTripPairs.length} รายการ`);

// ---- sequence ต้องต่อจาก id สูงสุด ไม่งั้นแถวใหม่จะชน primary key ----
console.log('\n→ ขยับ sequence ให้ต่อจาก id ที่นำเข้ามา');
for (const table of ['van_cars', 'van_drivers', 'van_customers', 'van_categories', 'van_bookings', 'van_trips', 'van_maintenance']) {
  const moved = await resetSequence(target, table);
  if (moved) console.log(`  ✓ ${table}`);
}

console.log('');
printSummary(results);

if (dropped.length > 0) {
  console.log(`\n⚠ ล้างค่า foreign key ที่ชี้ไปยังแถวที่ไม่มีจริงในข้อมูลต้นทาง ${dropped.length} จุด`);
  console.log(`  ${dropped.slice(0, 8).join(', ')}${dropped.length > 8 ? ' …' : ''}`);
  console.log('  (MySQL ไม่ได้บังคับ foreign key ข้อมูลเดิมจึงมีการอ้างถึงแถวที่ถูกลบไปแล้ว)');
}

await target.end();
await source.end();
