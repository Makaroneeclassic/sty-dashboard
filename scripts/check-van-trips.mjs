/**
 * ตรวจการเพิ่มทริปรถจากใบเสนอราคา
 *   node scripts/check-van-trips.mjs
 *
 * สร้างใบเสนอราคาทดสอบ → ยืนยัน → สร้างทริปจากใบนั้น → ตรวจว่าเชื่อมกันถูก
 * แล้วลบทุกอย่างที่สร้างขึ้นทิ้ง
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';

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

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
console.log(`\nเข้าสู่ระบบ: HTTP ${login.status}`);
if (!login.ok) process.exit(1);
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
const api = (p, i = {}) => fetch(`${BASE}${p}`, { ...i, headers: { cookie, ...(i.headers ?? {}) } });
const post = (p, body) =>
  api(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

// ---- 1. เตรียมใบเสนอราคาที่ยืนยันแล้ว ------------------------------------------
console.log('\n1) ใบเสนอราคาที่ยืนยันแล้ว');
const quotationRes = await post('/api/sales', {
  docType: 'quotation',
  customerName: 'ลูกค้าทดสอบทริปรถ',
  customerPhone: '0800000000',
  issueDate: new Date().toISOString().slice(0, 10),
  items: [{ name: 'รับส่งสนามบิน', quantity: 1, unitPrice: 3500 }],
});
const quotation = await quotationRes.json();
check('สร้างใบเสนอราคาได้', quotationRes.ok, JSON.stringify(quotation).slice(0, 200));

const docId = quotation.document?.id;
if (docId) await db.query(`UPDATE sales_documents SET status = 'accepted' WHERE id = $1`, [docId]);

const listed = await (await api('/api/van/quotations')).json();
check(
  'ใบที่ยืนยันแล้วขึ้นในรายการของหน้ารถตู้',
  (listed.quotations ?? []).some((q) => q.id === docId),
  JSON.stringify(listed).slice(0, 200)
);

// ---- 2. สร้างทริป -------------------------------------------------------------
console.log('\n2) เพิ่มทริปรถ');
const pickup = new Date(Date.now() + 3 * 86_400_000);
const back = new Date(Date.now() + 4 * 86_400_000);

const badDates = await post('/api/van/trips', {
  quotationId: docId,
  customerName: 'ลูกค้าทดสอบทริปรถ',
  pickupAt: back.toISOString(),
  returnAt: pickup.toISOString(),
});
check('เวลาส่งคืนก่อนเวลารับรถ ถูกปฏิเสธ', badDates.status === 400, `HTTP ${badDates.status}`);

const tripRes = await post('/api/van/trips', {
  quotationId: docId,
  customerName: 'ลูกค้าทดสอบทริปรถ',
  customerPhone: '0800000000',
  pickupAt: pickup.toISOString(),
  returnAt: back.toISOString(),
  pickupLocation: 'สุวรรณภูมิ',
  dropoffLocation: 'โรงแรมสยาม',
  passengerCount: 4,
  category: 'รับสนามบิน',
});
const trip = await tripRes.json();
check('สร้างทริปจากใบเสนอราคาได้', tripRes.status === 201, JSON.stringify(trip).slice(0, 200));
check('การจองถูกตั้งเป็นยืนยันแล้ว', trip.booking?.status === 'CONFIRMED', trip.booking?.status);
// ยอดที่ยกมาคือยอดสุทธิของใบ (รวม VAT ถ้าบริษัทจดทะเบียน) ไม่ใช่ราคาก่อนภาษี
check(
  'ยอดเงินดึงจากใบเสนอราคา',
  Number(trip.trip?.quotedTotal) === Number(quotation.document?.grandTotal),
  `ทริป ${trip.trip?.quotedTotal} · ใบเสนอราคา ${quotation.document?.grandTotal}`
);
check('ทริปผูกกับการจอง', trip.trip?.bookingId === trip.booking?.id);
check('หมายเหตุอ้างอิงเลขที่ใบเสนอราคา', (trip.booking?.notes ?? '').includes(quotation.document?.docNumber), trip.booking?.notes);

const relinked = await db.query(`SELECT "tripId" FROM van_bookings WHERE id = $1`, [trip.booking?.id]);
check('การจองชี้กลับไปที่ทริป', relinked.rows[0]?.tripId === trip.trip?.id, JSON.stringify(relinked.rows[0]));

const reused = await (await api('/api/van/quotations')).json();
check(
  'ใบที่ใช้สร้างทริปแล้วถูกทำเครื่องหมายว่าใช้ไปแล้ว',
  reused.quotations?.find((q) => q.id === docId)?.used === true,
  JSON.stringify(reused.quotations?.find((q) => q.id === docId) ?? {}).slice(0, 160)
);

const strayQuotation = await post('/api/van/trips', {
  quotationId: '00000000-0000-4000-8000-000000000000',
  customerName: 'ทดสอบ',
  pickupAt: pickup.toISOString(),
  returnAt: back.toISOString(),
});
check('ใบเสนอราคาที่ไม่มีอยู่ ถูกปฏิเสธ', strayQuotation.status === 400, `HTTP ${strayQuotation.status}`);

// ---- 3. เก็บกวาด --------------------------------------------------------------
if (trip.trip?.id) {
  await db.query(`UPDATE van_bookings SET "tripId" = NULL WHERE "tripId" = $1`, [trip.trip.id]);
  await db.query(`DELETE FROM van_trips WHERE id = $1`, [trip.trip.id]);
}
if (trip.booking?.id) await db.query(`DELETE FROM van_bookings WHERE id = $1`, [trip.booking.id]);
if (docId) {
  await db.query(`DELETE FROM sales_document_items WHERE "documentId" = $1`, [docId]);
  await db.query(`DELETE FROM sales_documents WHERE id = $1`, [docId]);
}
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
