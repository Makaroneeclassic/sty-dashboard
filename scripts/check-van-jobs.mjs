/**
 * ตรวจขั้นตอนงานรถตู้ครบวง
 *   node scripts/check-van-jobs.mjs
 *
 * เพิ่มรถ → เพิ่มคนขับ → เพิ่มลูกค้า → เปิดทริป → รับงาน → เริ่มงาน → จบงาน → รีวิว
 * แล้วลบทุกอย่างที่สร้างขึ้นทิ้ง
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';
import { canAccept, validateStart, validateFinish, reviewTotals, sumOtherCosts } from '../lib/van-job.js';
import { resolvePlace, coordsOf, isMapUrl } from '../lib/maps.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const EMAIL = process.env.LOGIN_EMAIL ?? TEST_OWNER.email;
const PASSWORD = process.env.LOGIN_PASSWORD ?? TEST_OWNER.password;

let pass = 0;
let fail = 0;
const check = (label, condition, detail) => {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
  }
};

// ---- 1. กติกาล้วน ---------------------------------------------------------------
console.log('\n1) กติกาของขั้นตอนงาน');
const future = new Date(Date.now() + 3 * 86_400_000);
const past = new Date(Date.now() - 3_600_000);
check('กดรับงานล่วงหน้าไม่ได้', canAccept({ pickupAt: future, status: 'CONFIRMED' }).ok === false);
check('งานที่ถึงเวลาแล้วกดรับได้', canAccept({ pickupAt: past, status: 'CONFIRMED' }).ok === true);
check('งานที่ยกเลิกแล้วกดรับไม่ได้', canAccept({ pickupAt: past, status: 'CANCELLED' }).ok === false);

check('เริ่มงานโดยไม่มีเลขไมล์ ไม่ผ่าน', validateStart({ mileage: 0, exteriorImgs: ['a'], interiorImgs: ['b'] }) != null);
check('เริ่มงานโดยไม่มีรูปรอบคัน ไม่ผ่าน', validateStart({ mileage: 100, exteriorImgs: [], interiorImgs: ['b'] }) != null);
check('เริ่มงานโดยไม่มีรูปภายใน ไม่ผ่าน', validateStart({ mileage: 100, exteriorImgs: ['a'], interiorImgs: [] }) != null);
check('เริ่มงานครบทุกอย่าง ผ่าน', validateStart({ mileage: 100, exteriorImgs: ['a'], interiorImgs: ['b'] }) === null);

check(
  'เลขไมล์ตอนจบน้อยกว่าตอนเริ่ม ไม่ผ่าน',
  validateFinish({ mileage: 90, exteriorImgs: ['a'], startMileage: 100 }) != null
);
check('จบงานปกติ ผ่าน', validateFinish({ mileage: 250, exteriorImgs: ['a'], startMileage: 100 }) === null);

console.log('\n2) การคิดต้นทุนตอนรีวิว');
const totals = reviewTotals({
  car: { depreciationPerDay: 500, otherDailyCost: 100, kmPerLiter: 0.1, currentFuelPrice: 35, driverOtRate: 100 },
  driverDailyWage: 800,
  trip: { actualDistance: 200, estDays: 1, actualTollCost: 120, actualOtHours: 2, quotedTotal: 5000 },
  otherCosts: [{ label: 'ค่าที่จอดรถ', amount: 80 }],
});
// 500 + 100 + (200 × 0.1 × 35 = 700) + 120 + 800 + 200 = 2420 · บวกค่าอื่น 80 = 2500
check('ต้นทุนรวมถูกต้อง', totals.totalCost === 2500, String(totals.totalCost));
check('กำไรสุทธิถูกต้อง', totals.netProfit === 2500, String(totals.netProfit));
check('รวมค่าใช้จ่ายอื่นเฉพาะที่เป็นตัวเลขบวก', sumOtherCosts([{ amount: 50 }, { amount: -5 }, { amount: 'x' }]) === 50);

console.log('\n3) สถานที่บน Google Maps');
check('รู้จักลิงก์ google maps', isMapUrl('https://www.google.com/maps/@13.75,100.5,15z'));
check('ข้อความธรรมดาไม่ใช่ลิงก์', !isMapUrl('สนามบินสุวรรณภูมิ'));
check('ชื่อสถานที่ถูกทำเป็นลิงก์ค้นหา', resolvePlace('สนามบินสุวรรณภูมิ').url.includes('/maps/search/'));
check('ลิงก์ที่วางมาถูกใช้ตามเดิม', resolvePlace('https://maps.app.goo.gl/abc').url === 'https://maps.app.goo.gl/abc');
const coords = coordsOf('https://www.google.com/maps/@13.7563,100.5018,15z');
check('อ่านพิกัดจากลิงก์ได้', coords?.lat === 13.7563 && coords?.lng === 100.5018, JSON.stringify(coords));

// ---- 4. ผ่าน API จริง ------------------------------------------------------------
console.log('\n4) เพิ่มรถ คนขับ ลูกค้า');
const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!login.ok) {
  console.error('เข้าสู่ระบบไม่สำเร็จ');
  process.exit(1);
}
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
const api = (p, i = {}) => fetch(`${BASE}${p}`, { ...i, headers: { cookie, ...(i.headers ?? {}) } });
const post = (p, body) =>
  api(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const stamp = Date.now().toString().slice(-6);

// เปิดการเชื่อมต่อฐานข้อมูลไว้ตั้งแต่ต้น — ใช้ทั้งสร้างข้อมูลจำลองของระบบเดิม
// (การจองที่ไม่มีทริป) และเก็บกวาดตอนจบ
const dbUrl = new URL(process.env.DATABASE_URL);
dbUrl.searchParams.delete('sslmode');
const db0 = new pg.Client({ connectionString: dbUrl.toString(), ssl: { rejectUnauthorized: false } });
await db0.connect();

const carRes = await post('/api/van/cars', {
  carName: `รถทดสอบ ${stamp}`,
  fuelEfficiency: 10,
  currentFuelPrice: 35,
  depreciationPerDay: 500,
  otherDailyCost: 100,
  driverOtRate: 100,
  currentMileage: 50000,
});
const carData = await carRes.json();
check('เพิ่มรถได้', carRes.status === 201, JSON.stringify(carData).slice(0, 160));
check('แปลง กม./ลิตร เป็นค่าที่ระบบเดิมใช้', Math.abs(Number(carData.car?.kmPerLiter) - 0.1) < 1e-9, carData.car?.kmPerLiter);

const driverRes = await post('/api/van/drivers', {
  fullName: `คนขับทดสอบ ${stamp}`,
  username: `test_driver_${stamp}`,
  password: 'driver123',
  employmentType: 'parttime',
  dailyWage: 800,
});
const driverData = await driverRes.json();
check('เพิ่มคนขับได้', driverRes.status === 201, JSON.stringify(driverData).slice(0, 160));
check('บันทึกรูปแบบการจ้าง', driverData.driver?.employmentType === 'parttime', driverData.driver?.employmentType);
check('ไม่ส่งรหัสผ่านกลับมา', driverData.driver?.password === undefined);

const weakPass = await post('/api/van/drivers', { fullName: 'x', username: `x_${stamp}`, password: '123' });
check('รหัสผ่านสั้นเกินไป ถูกปฏิเสธ', weakPass.status === 400, `HTTP ${weakPass.status}`);

const customerRes = await post('/api/van/customers', {
  name: `ลูกค้าทดสอบ ${stamp}`,
  phone: '0812345678',
  lineId: 'test-line',
  organisation: 'บริษัททดสอบ จำกัด',
  address: '99/1 ถ.สุขุมวิท',
});
const customerData = await customerRes.json();
check('เพิ่มลูกค้าได้', customerRes.status === 201, JSON.stringify(customerData).slice(0, 160));

const dupRes = await post('/api/van/customers', { name: `ลูกค้าทดสอบ ${stamp}` });
check('ชื่อลูกค้าซ้ำถูกปฏิเสธ', dupRes.status === 409, `HTTP ${dupRes.status}`);

const patchRes = await api(`/api/van/customers/${customerData.customer.id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ phone: '0899999999', notes: 'ลูกค้าประจำ' }),
});
const patched = await patchRes.json();
check('แก้ไขข้อมูลลูกค้าได้', patchRes.ok && patched.customer?.phone === '0899999999', JSON.stringify(patched).slice(0, 160));
check('ข้อมูลเดิมไม่ถูกล้างตอนแก้ทีละช่อง', patched.customer?.organisation === 'บริษัททดสอบ จำกัด', patched.customer?.organisation);

console.log('\n4b) แก้ไขและเปิด-ปิดการใช้งาน');
const carPatch = await api(`/api/van/cars/${carData.car.id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ isActive: false }),
});
const carPatched = await carPatch.json();
check('ปิดการใช้งานรถได้', carPatch.ok && carPatched.car?.isActive === false, JSON.stringify(carPatched).slice(0, 120));

const carEdit = await api(`/api/van/cars/${carData.car.id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ fuelEfficiency: 8, isActive: true }),
});
const carEdited = await carEdit.json();
check('แก้อัตราสิ้นเปลืองแล้วแปลงค่าถูก', Math.abs(Number(carEdited.car?.kmPerLiter) - 0.125) < 1e-9, carEdited.car?.kmPerLiter);
check('เปิดใช้งานกลับได้', carEdited.car?.isActive === true);
check('ช่องที่ไม่ได้ส่งมาไม่ถูกล้าง', Number(carEdited.car?.depreciationPerDay) === 500, carEdited.car?.depreciationPerDay);

const driverPatch = await api(`/api/van/drivers/${driverData.driver.id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ isActive: false, dailyWage: 900 }),
});
const driverPatched = await driverPatch.json();
check('ปิดการใช้งานคนขับได้ (isBanned)', driverPatch.ok && driverPatched.driver?.isBanned === true, JSON.stringify(driverPatched).slice(0, 120));
check('แก้ค่าแรงได้', Number(driverPatched.driver?.dailyWage) === 900, driverPatched.driver?.dailyWage);
check('ไม่คืน hash รหัสผ่านออกมา', driverPatched.driver?.password === undefined);

const shortPass = await api(`/api/van/drivers/${driverData.driver.id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ password: '123' }),
});
check('เปลี่ยนรหัสผ่านสั้นเกินไป ถูกปฏิเสธ', shortPass.status === 400, `HTTP ${shortPass.status}`);

// คืนค่าคนขับกลับ (เปิดใช้งาน + ค่าแรง 800) ก่อนไปทดสอบขั้นตอนงาน
await api(`/api/van/drivers/${driverData.driver.id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ isActive: true, dailyWage: 800 }),
});

// คืนค่ารถกลับเป็น 10 กม./ลิตร ก่อนไปทดสอบขั้นตอนงาน — ไม่งั้นต้นทุนที่คาดไว้
// ในหัวข้อถัดไปจะไม่ตรง เพราะเพิ่งแก้อัตราสิ้นเปลืองไปเมื่อครู่
await api(`/api/van/cars/${carData.car.id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ fuelEfficiency: 10 }),
});

console.log('\n4c) แนวโน้มรายเดือนและรายวัน');
const trendRes = await api('/api/van/trend?months=12');
const trendData = await trendRes.json();
check('ดึงแนวโน้ม 12 เดือนได้', trendRes.ok && trendData.months === 12, JSON.stringify(trendData).slice(0, 120));
check('มีข้อมูลค่าซ่อมประกบมาด้วย', Array.isArray(trendData.maintTrend));

const badRange = await (await api('/api/van/trend?months=999')).json();
check('ช่วงเวลานอกรายการถูกดันกลับเป็นค่าปลอดภัย', badRange.months === 6, String(badRange.months));

const badPeriod = await api('/api/van/trend?period=สิงหาคม');
check('รูปแบบเดือนผิด ถูกปฏิเสธ', badPeriod.status === 400, `HTTP ${badPeriod.status}`);

const somePeriod = trendData.trend?.[trendData.trend.length - 1]?.period;
if (somePeriod) {
  const dailyRes = await api(`/api/van/trend?period=${somePeriod}`);
  const dailyData = await dailyRes.json();
  check('เจาะดูรายวันของเดือนได้', dailyRes.ok && Array.isArray(dailyData.days), JSON.stringify(dailyData).slice(0, 120));
  check(
    'รายวันมีทั้งทริปและงานซ่อมในโครงเดียวกัน',
    (dailyData.days ?? []).every((d) => Array.isArray(d.trips) && Array.isArray(d.maintenance))
  );
}

// ---- 5. ทริปครบวง ----------------------------------------------------------------
console.log('\n5) เปิดงาน → รับงาน → เริ่มงาน → จบงาน → รีวิว');
const pickupAt = new Date(Date.now() - 2 * 3_600_000);
const returnAt = new Date(Date.now() + 6 * 3_600_000);

const tripRes = await post('/api/van/trips', {
  customerId: customerData.customer.id,
  customerName: `ลูกค้าทดสอบ ${stamp}`,
  customerPhone: '0812345678',
  pickupAt: pickupAt.toISOString(),
  returnAt: returnAt.toISOString(),
  pickupLocation: 'สนามบินสุวรรณภูมิ',
  dropoffLocation: 'https://maps.app.goo.gl/testlink',
  carId: carData.car.id,
  driverId: driverData.driver.id,
  passengerCount: 4,
  price: 5000,
});
const tripData = await tripRes.json();
check('เปิดทริปได้', tripRes.status === 201, JSON.stringify(tripData).slice(0, 200));
check('ชื่อสถานที่ถูกทำเป็นลิงก์แผนที่', (tripData.booking?.pickupMapUrl ?? '').includes('/maps/search/'), tripData.booking?.pickupMapUrl);
check('ลิงก์ที่วางมาเก็บตามเดิม', tripData.booking?.dropoffMapUrl === 'https://maps.app.goo.gl/testlink', tripData.booking?.dropoffMapUrl);

const tripId = tripData.trip?.id;
const act = (body) => post(`/api/van/trips/${tripId}`, body);

// ยังไม่รับงานก็เริ่มงานไม่ได้
const earlyStart = await act({ action: 'start', mileage: 50100, exteriorImgs: [], interiorImgs: [] });
check('เริ่มงานก่อนรับงานไม่ได้', earlyStart.status === 409, `HTTP ${earlyStart.status}`);

const acceptRes = await post(`/api/van/bookings/${tripData.booking.id}`, { action: 'accept' });
const accepted = await acceptRes.json();
check('รับงานได้เมื่อถึงเวลาแล้ว', acceptRes.ok && accepted.trip?.status === 'ACCEPTED', JSON.stringify(accepted).slice(0, 160));

// งานที่ย้ายมาจากระบบเดิมไม่มีแถวทริป — กดรับงานแล้วต้องสร้างให้เอง
const legacyBooking = await db0.query(
  `INSERT INTO van_bookings ("companyId", "customerName", "pickupAt", "returnAt", status, "estimatedPrice", "createdAt", "updatedAt")
   VALUES ((SELECT id FROM companies WHERE "isActive" ORDER BY (code = 'RUSTY') DESC, code LIMIT 1), $1, NOW() - INTERVAL '2 hours', NOW() + INTERVAL '4 hours', 'CONFIRMED', 3000, NOW(), NOW())
   RETURNING id`,
  [`งานเก่าไม่มีทริป ${stamp}`]
);
const legacyId = legacyBooking.rows[0].id;
const legacyAccept = await post(`/api/van/bookings/${legacyId}`, { action: 'accept' });
const legacyData = await legacyAccept.json();
check(
  'งานเก่าที่ไม่มีทริป กดรับงานแล้วระบบสร้างทริปให้',
  legacyAccept.ok && legacyData.created === true && legacyData.trip?.status === 'ACCEPTED',
  JSON.stringify(legacyData).slice(0, 160)
);
check('ยอดเงินยกมาจากการจอง', Number(legacyData.trip?.quotedTotal) === 3000, legacyData.trip?.quotedTotal);

const acceptTwice = await post(`/api/van/bookings/${legacyId}`, { action: 'accept' });
check('กดรับงานซ้ำไม่ได้', acceptTwice.status === 409, `HTTP ${acceptTwice.status}`);

const futureBooking = await db0.query(
  `INSERT INTO van_bookings ("companyId", "customerName", "pickupAt", "returnAt", status, "createdAt", "updatedAt")
   VALUES ((SELECT id FROM companies WHERE "isActive" ORDER BY (code = 'RUSTY') DESC, code LIMIT 1), $1, NOW() + INTERVAL '3 days', NOW() + INTERVAL '4 days', 'CONFIRMED', NOW(), NOW())
   RETURNING id`,
  [`งานอนาคต ${stamp}`]
);
const futureAccept = await post(`/api/van/bookings/${futureBooking.rows[0].id}`, { action: 'accept' });
check('งานในอนาคตกดรับล่วงหน้าไม่ได้', futureAccept.status === 409, `HTTP ${futureAccept.status}`);

const noPhoto = await act({ action: 'start', mileage: 50100, exteriorImgs: [], interiorImgs: [] });
check('เริ่มงานโดยไม่มีรูป ถูกปฏิเสธ', noPhoto.status === 400, `HTTP ${noPhoto.status}`);

// อัปโหลดรูปจริงเพื่อให้ผ่านการตรวจ key
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFklEQVR42mNk+M9QzzCKRsEoGgWjAAB1WwPtd0Y+CQAAAABJRU5ErkJggg==',
  'base64'
);
const uploadPhoto = async (name) => {
  const form = new FormData();
  form.append('file', new Blob([PNG], { type: 'image/png' }), name);
  form.append('purpose', 'van');
  const res = await api('/api/uploads/photo', { method: 'POST', body: form });
  return (await res.json()).key;
};

const [ext1, int1, odo1] = await Promise.all([
  uploadPhoto('ext.png'),
  uploadPhoto('int.png'),
  uploadPhoto('odo.png'),
]);
check('อัปโหลดรูปงานรถตู้ได้', Boolean(ext1 && int1 && odo1));

const strayKey = await act({
  action: 'start',
  mileage: 50100,
  exteriorImgs: ['company/other/photos/van/x.png'],
  interiorImgs: [int1],
});
check('รูปที่ไม่ใช่ของบริษัทถูกตัดทิ้ง', strayKey.status === 400, `HTTP ${strayKey.status}`);

const startRes = await act({
  action: 'start',
  mileage: 50100,
  mileageOcr: 50100,
  odometerImg: odo1,
  exteriorImgs: [ext1],
  interiorImgs: [int1],
});
const started = await startRes.json();
check('เริ่มงานได้', startRes.ok && started.trip?.status === 'IN_PROGRESS', JSON.stringify(started).slice(0, 160));
check('บันทึกเลขไมล์ตอนเริ่ม', Number(started.trip?.startMileage) === 50100, started.trip?.startMileage);

const backwards = await act({ action: 'finish', mileage: 50000, exteriorImgs: [ext1] });
check('ไมล์ถอยหลังตอนจบงาน ถูกปฏิเสธ', backwards.status === 400, `HTTP ${backwards.status}`);

const finishRes = await act({ action: 'finish', mileage: 50300, odometerImg: odo1, exteriorImgs: [ext1] });
const finished = await finishRes.json();
check('จบงานได้', finishRes.ok && finished.trip?.status === 'PENDING_REVIEW', JSON.stringify(finished).slice(0, 160));
check('คิดระยะทางจากไมล์ให้อัตโนมัติ', Number(finished.trip?.actualDistance) === 200, finished.trip?.actualDistance);

const reviewRes = await act({
  action: 'review',
  distance: 200,
  tollCost: 120,
  otHours: 2,
  otherCosts: [{ label: 'ค่าที่จอดรถ', amount: 80 }],
  reviewNote: 'ตรวจแล้ว',
});
const reviewed = await reviewRes.json();
check('รีวิวปิดยอดได้', reviewRes.ok && reviewed.trip?.status === 'COMPLETED', JSON.stringify(reviewed).slice(0, 200));
check('ต้นทุนจริงตรงกับที่คิดไว้', Number(reviewed.trip?.actualTotalCost) === 2500, reviewed.trip?.actualTotalCost);
check('กำไรสุทธิถูกบันทึก', Number(reviewed.trip?.netProfit) === 2500, reviewed.trip?.netProfit);
check('งานนับเป็นรายได้ต่อเมื่อรีวิวแล้ว', Boolean(reviewed.trip?.completedAt), reviewed.trip?.completedAt);

const twice = await act({ action: 'review', distance: 200 });
check('รีวิวซ้ำไม่ได้', twice.status === 409, `HTTP ${twice.status}`);

// ---- 6. เก็บกวาด -----------------------------------------------------------------
await db0.query(`UPDATE van_bookings SET "tripId" = NULL WHERE "customerName" LIKE $1`, [`%${stamp}%`]);
await db0.query(`DELETE FROM van_trips WHERE "customerName" LIKE $1 OR id = $2`, [`%${stamp}%`, tripId]);
await db0.query(`DELETE FROM van_bookings WHERE "customerName" LIKE $1`, [`%${stamp}%`]);
await db0.query(`DELETE FROM van_bookings WHERE id = $1`, [tripData.booking?.id]);
await db0.query(`DELETE FROM van_cars WHERE id = $1`, [carData.car?.id]);
await db0.query(`DELETE FROM van_drivers WHERE id = $1`, [driverData.driver?.id]);
await db0.query(`DELETE FROM van_customers WHERE id = $1`, [customerData.customer?.id]);
await db0.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
