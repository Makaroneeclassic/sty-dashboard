/**
 * ตรวจการลงเวลาเข้างาน
 *   node scripts/check-attendance.mjs
 *
 * ล้างรายการของวันนี้ก่อนเริ่ม เพื่อให้รันซ้ำได้จากสถานะเดียวกัน
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';
import { lateOf, workDateOf, validateLocation, summarise, describeDevice } from '../lib/attendance.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
// ต้องเป็นบัญชีที่ผูกกับข้อมูลพนักงาน — บัญชีเจ้าของระบบไม่มีแถวพนักงาน จึงลงเวลาไม่ได้
const EMAIL = process.env.LOGIN_EMAIL ?? TEST_STAFF.email;
const PASSWORD = process.env.LOGIN_PASSWORD ?? TEST_STAFF.password;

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

// ---- 1. ตรรกะล้วน ------------------------------------------------------------
console.log('\n1) ตรรกะการคิดเวลา');
const at = (hhmm) => new Date(`2026-08-25T${hhmm}:00.000+07:00`);
check('เข้างาน 08:50 = ตรงเวลา', lateOf({ at: at('08:50'), workStartTime: '09:00', graceMinutes: 15 }).status === 'present');
check('เข้างาน 09:15 พอดี = ยังไม่สาย', lateOf({ at: at('09:15'), workStartTime: '09:00', graceMinutes: 15 }).status === 'present');
const late = lateOf({ at: at('09:20'), workStartTime: '09:00', graceMinutes: 15 });
check('เข้างาน 09:20 = สาย 20 นาที', late.status === 'late' && late.lateMinutes === 20, JSON.stringify(late));
check(
  'วันทำงานคิดตามเวลาไทย (ตีหนึ่งไทยยังเป็นวันเดียวกัน)',
  workDateOf(new Date('2026-08-25T01:00:00.000+07:00')) === '2026-08-25',
  workDateOf(new Date('2026-08-25T01:00:00.000+07:00'))
);
check('ไม่มีพิกัด = ไม่ผ่าน', validateLocation({}) != null);
check('พิกัดคลาดเคลื่อน 9 กม. = ไม่ผ่าน', validateLocation({ lat: 13.7, lng: 100.5, accuracy: 9000 }) != null);
check('พิกัดปกติ = ผ่าน', validateLocation({ lat: 13.7, lng: 100.5, accuracy: 20 }) === null);
check('สรุปเดือนนับสายถูก', summarise([{ status: 'late', lateMinutes: 5 }, { status: 'present' }]).late === 1);
check(
  'อ่านอุปกรณ์จาก user-agent ของ iPhone ได้',
  describeDevice(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
  ) === 'iPhone · Safari',
  describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Safari/604.1')
);
check(
  'Edge ไม่ถูกอ่านเป็น Chrome',
  describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36 Edg/120') === 'Windows · Edge'
);

// ---- 2. ล้างรายการของวันนี้ ----------------------------------------------------
const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();
await db.query(`DELETE FROM attendances WHERE "workDate" = $1`, [workDateOf()]);

// ---- 3. ผ่าน API --------------------------------------------------------------
const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
console.log(`\nเข้าสู่ระบบ: HTTP ${login.status}`);
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
const api = (p, i = {}) => fetch(`${BASE}${p}`, { ...i, headers: { cookie, ...(i.headers ?? {}) } });
const post = (p, body) =>
  api(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

console.log('\n2) การเช็คอินผ่าน API');
const noGeo = await post('/api/attendance/check-in', {});
check('เช็คอินโดยไม่มีพิกัด ถูกปฏิเสธ', noGeo.status === 400, `HTTP ${noGeo.status}`);

const UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const first = await api('/api/attendance/check-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'user-agent': UA },
  body: JSON.stringify({ lat: 13.7563, lng: 100.5018, accuracy: 25 }),
});
const firstData = await first.json();
check('เช็คอินครั้งแรกสำเร็จ', first.status === 201, JSON.stringify(firstData).slice(0, 160));
check('บันทึกพิกัดไว้จริง', Number(firstData.attendance?.checkInLat) === 13.7563, firstData.attendance?.checkInLat);
check(
  'บันทึกอุปกรณ์ที่เช็คอิน',
  firstData.attendance?.checkInDevice === 'iPhone · Safari',
  firstData.attendance?.checkInDevice
);

const again = await post('/api/attendance/check-in', { lat: 13.7563, lng: 100.5018, accuracy: 25 });
const againData = await again.json();
check('กดซ้ำไม่สร้างแถวใหม่', again.status === 200 && againData.already === true, `HTTP ${again.status}`);
check('เวลาที่บันทึกยังเป็นครั้งแรก', againData.attendance?.checkInAt === firstData.attendance?.checkInAt);

const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM attendances WHERE "workDate" = $1`, [workDateOf()]);
check('ฐานข้อมูลมีแถวเดียวสำหรับวันนี้', rows[0].n === 1, `พบ ${rows[0].n} แถว`);

console.log('\n3) ประวัติและการลงเวลาออกงาน');
const history = await (await api(`/api/attendance?month=${workDateOf().slice(0, 7)}`)).json();
check('ประวัติคืนรายการของวันนี้', (history.rows ?? []).length >= 1, JSON.stringify(history).slice(0, 160));
check('สรุปมีจำนวนวัน', history.summary?.days >= 1, JSON.stringify(history.summary));

const out = await post('/api/attendance/check-out', { lat: 13.7563, lng: 100.5018, accuracy: 25 });
// เปิดใช้การลงเวลาออกงานแล้ว — รายละเอียดการคิดชั่วโมงอยู่ใน check-attendance-payroll.mjs
const outData = await out.json();
check('ลงเวลาออกงานได้', out.status === 200 && Boolean(outData.attendance?.checkOutAt), `HTTP ${out.status}`);
check('คิดชั่วโมงทำงานของวันให้', outData.attendance?.workedMinutes != null, String(outData.attendance?.workedMinutes));

await db.query(`DELETE FROM attendances WHERE "workDate" = $1`, [workDateOf()]);
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
