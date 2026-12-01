/**
 * ตรวจการลงเวลาออกงาน · ขอบเขตที่ทำงาน (geofence) · และการต่อเวลาเข้าเงินเดือน
 *   node scripts/check-attendance-payroll.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';
import {
  workedMinutesOf,
  earlyLeaveOf,
  distanceMeters,
  checkGeofence,
  formatMinutes,
  summarise,
} from '../lib/attendance.js';
import { resolvePayrollPeriod } from '../lib/payroll.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

// ---- 1. สูตรคำนวณ (ไม่แตะฐานข้อมูล) ------------------------------------------
console.log('\n1) สูตรคำนวณ');
const inAt = new Date('2026-08-20T02:00:00.000Z');  // 09:00 ไทย
const outAt = new Date('2026-08-20T11:00:00.000Z'); // 18:00 ไทย
check('ทำงาน 9 ชม. หักพัก 60 นาที = 8:00', formatMinutes(workedMinutesOf({ checkInAt: inAt, checkOutAt: outAt, breakMinutes: 60 })) === '8:00');
check('ไม่มีเวลาออก = null', workedMinutesOf({ checkInAt: inAt }) === null);
check(
  'อยู่สั้นกว่าเวลาพัก ไม่ถูกหักพักจนติดลบ',
  workedMinutesOf({ checkInAt: inAt, checkOutAt: new Date('2026-08-20T02:30:00.000Z'), breakMinutes: 60 }) === 30
);
check('ออก 17:00 เลิกงาน 18:00 = กลับก่อน 60 นาที', earlyLeaveOf({ at: new Date('2026-08-20T10:00:00.000Z'), workEndTime: '18:00' }) === 60);
check('ออกหลังเลิกงานไม่ติดลบ', earlyLeaveOf({ at: new Date('2026-08-20T12:00:00.000Z'), workEndTime: '18:00' }) === 0);
check('ปิดระบบตรวจสาย = ไม่นับกลับก่อน', earlyLeaveOf({ at: new Date('2026-08-20T08:00:00.000Z'), workEndTime: '18:00', enabled: false }) === 0);

// สยามพารากอน → เซ็นทรัลเวิลด์ ประมาณ 1.2 กม.
const d = distanceMeters(13.7462, 100.5347, 13.7466, 100.5397);
check('ระยะทางคำนวณได้ใกล้เคียงความจริง', d > 400 && d < 700, `${d} ม.`);
check('จุดเดียวกัน = 0 เมตร', distanceMeters(13.7, 100.5, 13.7, 100.5) === 0);

const office = { officeLat: 13.7462, officeLng: 100.5347, geofenceRadiusM: 200, geofenceStrict: true };
check('อยู่ในรัศมี ผ่าน', checkGeofence({ lat: 13.7463, lng: 100.5348, company: office }).outside === false);
const far = checkGeofence({ lat: 13.7600, lng: 100.5600, company: office });
check('อยู่นอกรัศมีและบังคับ = ถูกบล็อก', far.blocked === true && far.error?.includes('ห่างจากที่ทำงาน'), far.error);
const soft = checkGeofence({ lat: 13.76, lng: 100.56, company: { ...office, geofenceStrict: false } });
check('ไม่บังคับ = ไม่บล็อกแต่ติดธง', soft.blocked === false && soft.outside === true);
check('บริษัทที่ไม่ได้ตั้งค่า = ไม่ตรวจ', checkGeofence({ lat: 1, lng: 1, company: {} }).distance === null);

const sum = summarise([
  { status: 'late', lateMinutes: 20, workedMinutes: 400, earlyLeaveMinutes: 0, checkInAt: inAt, checkOutAt: outAt },
  { status: 'present', lateMinutes: 0, workedMinutes: 480, earlyLeaveMinutes: 30, checkInAt: inAt, checkOutAt: outAt },
  { status: 'present', lateMinutes: 0, workedMinutes: null, earlyLeaveMinutes: 0, checkInAt: inAt, checkOutAt: null },
]);
check('สรุป: 3 วัน สาย 1 ครั้ง 20 นาที', sum.days === 3 && sum.late === 1 && sum.lateMinutes === 20);
check('สรุป: ชั่วโมงรวม 880 นาที', sum.workedMinutes === 880, sum.workedMinutes);
check('สรุป: นับวันที่ลืมกดออก', sum.openDays === 1);
check('สรุป: นับครั้งที่กลับก่อน', sum.earlyLeave === 1);

// ---- 2. ยิงจริงผ่าน API -------------------------------------------------------
console.log('\n2) ลงเวลาเข้า–ออกจริง');
const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const cookie = await login(process.env.STAFF_EMAIL ?? TEST_STAFF.email, process.env.STAFF_PASSWORD ?? TEST_STAFF.password);
if (!cookie) { console.error('เข้าสู่ระบบด้วยบัญชีพนักงานไม่สำเร็จ'); process.exit(1); }
const post = (p, b) => fetch(`${BASE}${p}`, {
  method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b),
});

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const { rows: [staff] } = await db.query(
  `SELECT e.id, e."companyId" FROM employees e JOIN users u ON u.id = e."userId" WHERE u.email = '${TEST_STAFF.email}'`
);

/**
 * พนักงานทดสอบถูกตั้ง isActive = false ไว้ (ไม่ให้ไปปนกับพนักงานจริงในหน้ารายชื่อ)
 * แต่รอบเงินเดือนหยิบเฉพาะพนักงานที่ยังทำงานอยู่ — ชุดนี้จึงเปิดเองเฉพาะตอนรัน
 * แล้วปิดคืนตอนจบเสมอ ไม่ทิ้งพนักงานทดสอบไว้ในสถานะทำงานอยู่
 */
await db.query(`UPDATE employees SET "isActive" = true WHERE id = $1`, [staff.id]);
const { rows: [before] } = await db.query(`SELECT * FROM companies WHERE id = $1`, [staff.companyId]);

// เก็บสถานะเดิมของวันนี้ไว้ แล้วล้างเพื่อทดสอบตั้งแต่ต้น
const todayKey = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const { rows: [kept] } = await db.query(
  `SELECT * FROM attendances WHERE "employeeId" = $1 AND "workDate" = $2`, [staff.id, todayKey]
);
await db.query(`DELETE FROM attendances WHERE "employeeId" = $1 AND "workDate" = $2`, [staff.id, todayKey]);

// ปิด geofence ก่อน เพื่อทดสอบเส้นทางปกติ
await db.query(
  `UPDATE companies SET "geofenceRadiusM" = NULL, "workEndTime" = '18:00', "breakMinutes" = 60 WHERE id = $1`,
  [staff.companyId]
);

const HERE = { lat: 13.7462, lng: 100.5347, accuracy: 20 };

const outFirst = await post('/api/attendance/check-out', HERE);
check('ยังไม่เข้างาน กดออกไม่ได้', outFirst.status === 404, `HTTP ${outFirst.status}`);

const inRes = await post('/api/attendance/check-in', HERE);
const inData = await inRes.json();
check('เช็คอินสำเร็จ', inRes.status === 201, JSON.stringify(inData).slice(0, 160));

const outRes = await post('/api/attendance/check-out', HERE);
const outData = await outRes.json();
check('ลงเวลาออกสำเร็จ', outRes.status === 200 && outData.attendance?.checkOutAt, JSON.stringify(outData).slice(0, 160));
check('คิดชั่วโมงทำงานให้', outData.attendance?.workedMinutes != null, outData.attendance?.workedMinutes);

const twice = await post('/api/attendance/check-out', HERE);
const twiceData = await twice.json();
check('กดออกซ้ำไม่เขียนทับเวลาเดิม', twiceData.already === true && twiceData.attendance?.checkOutAt === outData.attendance.checkOutAt);

// ---- 3. geofence บังคับ --------------------------------------------------------
console.log('\n3) ขอบเขตที่ทำงาน');
await db.query(
  `UPDATE companies SET "officeLat" = 13.7462, "officeLng" = 100.5347, "geofenceRadiusM" = 200, "geofenceStrict" = true WHERE id = $1`,
  [staff.companyId]
);
await db.query(`DELETE FROM attendances WHERE "employeeId" = $1 AND "workDate" = $2`, [staff.id, todayKey]);

const farRes = await post('/api/attendance/check-in', { lat: 13.79, lng: 100.59, accuracy: 20 });
const farData = await farRes.json();
check('อยู่ไกลและบังคับ = เช็คอินไม่ได้', farRes.status === 400 && farData.error?.includes('ห่างจากที่ทำงาน'), farData.error);

const nearRes = await post('/api/attendance/check-in', HERE);
const nearData = await nearRes.json();
check('อยู่ในรัศมี = เช็คอินได้', nearRes.status === 201, JSON.stringify(nearData).slice(0, 160));
check('บันทึกระยะห่างไว้ด้วย', Number(nearData.attendance?.checkInDistanceM) >= 0, nearData.attendance?.checkInDistanceM);
check('ไม่ติดธงนอกพื้นที่', nearData.attendance?.checkInOutside === false);

await db.query(`UPDATE companies SET "geofenceStrict" = false WHERE id = $1`, [staff.companyId]);
await db.query(`DELETE FROM attendances WHERE "employeeId" = $1 AND "workDate" = $2`, [staff.id, todayKey]);
const softRes = await post('/api/attendance/check-in', { lat: 13.79, lng: 100.59, accuracy: 20 });
const softData = await softRes.json();
check('ไม่บังคับ = เช็คอินได้แต่ติดธง', softRes.status === 201 && softData.attendance?.checkInOutside === true, JSON.stringify(softData).slice(0, 160));

// ---- 4. ไหลเข้าเงินเดือน --------------------------------------------------------
console.log('\n4) ต่อเข้ารอบเงินเดือน');
await db.query(`DELETE FROM attendances WHERE "employeeId" = $1 AND "workDate" = $2`, [staff.id, todayKey]);
await db.query(
  `INSERT INTO attendances (id, "companyId", "employeeId", "workDate", "checkInAt", "checkOutAt", status, "lateMinutes", "workedMinutes", "earlyLeaveMinutes", source, "createdAt", "updatedAt")
   VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '9 hours', now(), 'late', 25, 480, 15, 'manual', now(), now())`,
  [staff.companyId, staff.id, todayKey]
);

const owner = await login(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
// วันนี้อาจเลยวันตัดรอบไปแล้ว (เช่น 27 > 25) ซึ่งต้องเข้ารอบเดือนถัดไป —
// ใช้ฟังก์ชันเดียวกับที่ระบบใช้ ไม่ใช่เดาว่าเป็นรอบของเดือนปัจจุบัน
const { rows: [{ payrollCutoffDay }] } = await db.query(
  `SELECT COALESCE("payrollCutoffDay", 25) AS "payrollCutoffDay" FROM companies WHERE id = $1`,
  [staff.companyId]
);
const { period } = resolvePayrollPeriod(todayKey, Number(payrollCutoffDay));
const runRes = await fetch(`${BASE}/api/payroll`, {
  method: 'POST',
  headers: { cookie: owner, 'content-type': 'application/json' },
  body: JSON.stringify({ period }),
});
const runData = await runRes.json();
check('คำนวณรอบเงินเดือนได้', runRes.status === 201, JSON.stringify(runData).slice(0, 200));

const { rows: [slip] } = await db.query(
  `SELECT p.* FROM payslips p JOIN payroll_periods pp ON pp.id = p."periodId"
    WHERE p."employeeId" = $1 AND pp.period = $2`,
  [staff.id, period]
);
check('สลิปมีจำนวนวันที่มาทำงาน', Number(slip?.attendanceDays) >= 1, slip?.attendanceDays);
check('สลิปนับครั้งที่มาสาย', Number(slip?.lateCount) >= 1, slip?.lateCount);
check('สลิปเก็บนาทีสายรวม', Number(slip?.lateMinutes) >= 25, slip?.lateMinutes);
check('สลิปเก็บชั่วโมงทำงานรวม', Number(slip?.workedMinutes) >= 480, slip?.workedMinutes);
check('สลิปนับครั้งที่กลับก่อนเวลา', Number(slip?.earlyLeaveCount) >= 1, slip?.earlyLeaveCount);
check('การลงเวลาไม่ไปเปลี่ยนยอดเงิน', Number(slip?.netPay) > 0 && Number(slip?.otherDeduction) === 0, `net=${slip?.netPay} หัก=${slip?.otherDeduction}`);

// ---- คืนค่าเดิม ------------------------------------------------------------------
await db.query(
  `UPDATE companies SET "officeLat" = $2, "officeLng" = $3, "geofenceRadiusM" = $4, "geofenceStrict" = $5,
          "workEndTime" = $6, "breakMinutes" = $7 WHERE id = $1`,
  [staff.companyId, before.officeLat, before.officeLng, before.geofenceRadiusM, before.geofenceStrict ?? false,
   before.workEndTime ?? '18:00', before.breakMinutes ?? 60]
);
await db.query(`DELETE FROM attendances WHERE "employeeId" = $1 AND "workDate" = $2`, [staff.id, todayKey]);
await db.query(`UPDATE employees SET "isActive" = false WHERE id = $1`, [staff.id]);
if (kept) {
  await db.query(
    `INSERT INTO attendances (id, "companyId", "employeeId", "workDate", "checkInAt", status, "lateMinutes", source, "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
    [kept.id, kept.companyId, kept.employeeId, kept.workDate, kept.checkInAt, kept.status, kept.lateMinutes, kept.source, kept.createdAt]
  );
  console.log('  – คืนรายการลงเวลาเดิมของวันนี้แล้ว');
}
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
