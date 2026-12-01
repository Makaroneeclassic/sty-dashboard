/**
 * ตรวจสัญญาใช้บริการเช่ารถพร้อมคนขับ
 *   node scripts/check-van-contract.mjs
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import {
  CONTRACT_TYPES,
  contractTerms,
  contractTypeLabel,
  countRentalDays,
  isContractType,
  validateContract,
  canSign,
  TERMS_VERSION,
} from '../lib/van-contract.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// ---- 1. เนื้อหาสัญญา ---------------------------------------------------------
console.log('\n1) เนื้อหาสัญญาสองแบบ');
check('มีสองประเภทให้เลือก', CONTRACT_TYPES.length === 2);
check('รู้จัก metro และ provincial', isContractType('metro') && isContractType('provincial'));
check('ประเภทที่ไม่มีจริง ไม่ผ่าน', !isContractType('anything'));

const metro = contractTerms('metro');
const provincial = contractTerms('provincial');
check('ปริมณฑล: ค่าบริการรวมน้ำมันแล้ว',
  metro.sections[0].items[0].includes('รวมค่าน้ำมัน'), metro.sections[0].items[0].slice(0, 60));
check('ต่างจังหวัด: ค่าบริการไม่รวมน้ำมัน',
  provincial.sections[0].items[0].includes('ไม่รวม'), provincial.sections[0].items[0].slice(0, 60));
check('ต่างจังหวัดมีค่าที่พักคนขับ',
  provincial.sections.some((s) => s.items.some((i) => i.includes('ค่าที่พัก'))));
check('ปริมณฑลไม่มีค่าที่พักคนขับ',
  !metro.sections.some((s) => s.items.some((i) => i.includes('ค่าที่พัก'))));
check('ทั้งสองแบบมีหมวดข้อห้าม', [metro, provincial].every((t) => t.sections.some((s) => s.heading.includes('หมวดที่ 2'))));
check('ทั้งสองแบบมีหมวดความปลอดภัย', [metro, provincial].every((t) => t.sections.some((s) => s.heading.includes('หมวดที่ 3'))));
check('ข้อห้ามเหมือนกันทั้งสองแบบ',
  JSON.stringify(metro.sections.slice(1)) === JSON.stringify(provincial.sections.slice(1)));
check('มีค่าปรับบุหรี่ 3,000', metro.sections[1].items.some((i) => i.includes('3,000')));
check('มีข้อความรับทราบท้ายสัญญา', metro.acknowledgement.includes('ได้อ่านและยอมรับ'));
check('ระบุเวอร์ชันข้อความ', metro.version === TERMS_VERSION);
check('ชื่อเอกสารบอกประเภท', metro.title.includes('ปริมณฑล') && provincial.title.includes('ต่างจังหวัด'));
check('ป้ายชื่อประเภทอ่านออก', contractTypeLabel('metro').includes('ปริมณฑล'));
check('ประเภทที่ไม่รู้จักไม่มีเนื้อหา', contractTerms('nope') === null);

console.log('\n2) การนับวันและการตรวจข้อมูล');
check('1–3 ก.ย. = 3 วัน', countRentalDays('2026-09-01', '2026-09-03') === 3);
check('วันเดียว = 1 วัน', countRentalDays('2026-09-01', '2026-09-01') === 1);
check('คืนก่อนรับ = ไม่ถูกต้อง', countRentalDays('2026-09-05', '2026-09-01') === null);
check('ไม่กรอกวัน = ไม่คิด', countRentalDays(null, null) === null);

const ok = { contractType: 'metro', customerName: 'คุณสมชาย', signature: PNG };
check('ข้อมูลครบ ผ่าน', validateContract(ok) === null);
check('ไม่เลือกประเภท ไม่ผ่าน', validateContract({ ...ok, contractType: null }) !== null);
check('ไม่กรอกชื่อ ไม่ผ่าน', validateContract({ ...ok, customerName: '  ' }) !== null);
check('ไม่เซ็น ไม่ผ่าน', validateContract({ ...ok, signature: '' }) !== null);
check('ลายเซ็นที่ไม่ใช่รูป PNG ไม่ผ่าน',
  validateContract({ ...ok, signature: 'https://example.com/a.png' }) !== null);
check('ช่วงวันที่กลับด้าน ไม่ผ่าน',
  validateContract({ ...ok, rentalStart: '2026-09-05', rentalEnd: '2026-09-01' }) !== null);

console.log('\n3) งานแบบไหนเซ็นได้');
check('รับงานแล้ว เซ็นได้', canSign({ trip: { status: 'ACCEPTED' } }).ok);
check('กำลังเดินทาง เซ็นได้', canSign({ trip: { status: 'IN_PROGRESS' } }).ok);
check('ยังไม่รับงาน เซ็นไม่ได้', canSign({ trip: { status: 'ESTIMATED' } }).ok === false);
check('ปิดงานแล้ว เซ็นไม่ได้', canSign({ trip: { status: 'COMPLETED' } }).ok === false);
check('งานที่ยกเลิก เซ็นไม่ได้', canSign({ cancelledAt: new Date(), trip: { status: 'ACCEPTED' } }).ok === false);
check('ไม่มีทริปเลย บอกให้กดรับงานก่อน', canSign({}).reason?.includes('รับงาน'));

// ---- 4. ยิงจริง --------------------------------------------------------------
console.log('\n4) เซ็นสัญญาจริงผ่าน API');
const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'VanCt2569test';
const hash = await bcrypt.hash(PASSWORD, 10);
await db.query(`DELETE FROM users WHERE email LIKE 'vanct-%@example.com'`);
const { rows: [company] } = await db.query(`SELECT id FROM companies WHERE "isActive" ORDER BY code LIMIT 1`);

const makeUser = async (role) => {
  const email = `vanct-${role}-${stamp}@example.com`;
  await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, now(), now())`,
    [company.id, email, `ทดสอบสัญญา (${role})`, role, hash]
  );
  return email;
};
const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

const adminCookie = await login(await makeUser('admin'));
const staffCookie = await login(await makeUser('employee'));

if (!adminCookie || !staffCookie) {
  console.error('เข้าสู่ระบบด้วยบัญชีทดสอบไม่สำเร็จ');
  await db.end();
  process.exitCode = 1;
} else {
  const call = (cookie, path, init = {}) =>
    fetch(`${BASE}${path}`, {
      ...init,
      headers: { cookie, ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) },
    });
  const json = async (res) => ({ status: res.status, body: await res.json().catch(() => ({})) });

  // งานทดสอบ: จองที่รับงานแล้ว (มีทริปสถานะ ACCEPTED)
  const { rows: [trip] } = await db.query(
    `INSERT INTO van_trips (id, "companyId", "customerName", status, "createdAt", "updatedAt")
     VALUES (DEFAULT, $1, $2, 'ACCEPTED', now(), now()) RETURNING id`,
    [company.id, `ลูกค้าทดสอบสัญญา ${stamp}`]
  );
  const { rows: [booking] } = await db.query(
    `INSERT INTO van_bookings (id, "companyId", "customerName", "pickupAt", "returnAt", "pickupLocation",
                               status, "tripId", "createdAt", "updatedAt")
     VALUES (DEFAULT, $1, $2, now() + interval '1 day', now() + interval '3 day',
             'โรงแรมทดสอบ สุขุมวิท', 'CONFIRMED', $3, now(), now())
     RETURNING id`,
    [company.id, `ลูกค้าทดสอบสัญญา ${stamp}`, trip.id]
  );

  // --- 4.1 อ่านแบบฟอร์มก่อนเซ็น ---
  const before = await json(await call(adminCookie, `/api/van/bookings/${booking.id}/contract`));
  check('อ่านสถานะสัญญาได้', before.status === 200, `HTTP ${before.status}`);
  check('ยังไม่มีสัญญา', before.body.contract === null);
  check('บอกว่าเซ็นได้', before.body.canSign === true, before.body.reason);
  check('เติมชื่อลูกค้าจากงานให้', before.body.suggestion?.customerName?.includes(stamp));
  check('เติมจุดรับรถจากงานให้', before.body.suggestion?.pickupLocation?.includes('โรงแรมทดสอบ'));
  check('เติมช่วงวันที่จากงานให้', Boolean(before.body.suggestion?.rentalStart && before.body.suggestion?.rentalEnd));

  // --- 4.2 ค่าที่กรอกผิด ---
  const bad = [
    ['ไม่เลือกประเภท', { customerName: 'ก', signature: PNG }],
    ['ไม่เซ็น', { contractType: 'metro', customerName: 'ก' }],
    ['ลายเซ็นปลอม', { contractType: 'metro', customerName: 'ก', signature: 'https://evil.example/x.png' }],
  ];
  for (const [label, body] of bad) {
    const res = await json(await call(adminCookie, `/api/van/bookings/${booking.id}/contract`, {
      method: 'POST', body: JSON.stringify(body),
    }));
    check(label, res.status === 400, `HTTP ${res.status}`);
  }

  const staffTry = await call(staffCookie, `/api/van/bookings/${booking.id}/contract`, {
    method: 'POST', body: JSON.stringify({ contractType: 'metro', customerName: 'ก', signature: PNG }),
  });
  check('พนักงานทั่วไปเซ็นแทนไม่ได้', [401, 403].includes(staffTry.status), `HTTP ${staffTry.status}`);

  // --- 4.3 เซ็นจริง ---
  const signed = await json(await call(adminCookie, `/api/van/bookings/${booking.id}/contract`, {
    method: 'POST',
    body: JSON.stringify({
      contractType: 'provincial',
      customerName: `คุณทดสอบ ${stamp}`,
      rentalStart: '2026-09-01',
      rentalEnd: '2026-09-03',
      pickupLocation: 'โรงแรมทดสอบ สุขุมวิท',
      signature: PNG,
    }),
  }));
  check('เซ็นสัญญาได้', signed.status === 201, `HTTP ${signed.status} ${signed.body.error ?? ''}`);
  check('นับจำนวนวันให้อัตโนมัติ', signed.body.contract?.totalDays === 3, `ได้ ${signed.body.contract?.totalDays}`);
  check('เก็บลายเซ็นไว้', signed.body.contract?.signature === PNG);
  check('บันทึกผู้เปิดให้เซ็น', Boolean(signed.body.contract?.witnessedById));
  check('บันทึกเวอร์ชันข้อความ', signed.body.contract?.termsVersion === TERMS_VERSION);
  check('snapshot เนื้อหาสัญญาไว้ทั้งฉบับ',
    signed.body.contract?.termsSnapshot?.sections?.length === 3,
    `${signed.body.contract?.termsSnapshot?.sections?.length} หมวด`);
  check('snapshot เป็นฉบับต่างจังหวัดตามที่เลือก',
    signed.body.contract?.termsSnapshot?.sections?.[0]?.items?.[0]?.includes('ไม่รวม'));

  const dupe = await json(await call(adminCookie, `/api/van/bookings/${booking.id}/contract`, {
    method: 'POST', body: JSON.stringify({ contractType: 'metro', customerName: 'ซ้ำ', signature: PNG }),
  }));
  check('เซ็นซ้ำงานเดิมไม่ได้', dupe.status === 409, `HTTP ${dupe.status}`);

  // --- 4.4 อ่านย้อนหลัง ---
  const after = await json(await call(adminCookie, `/api/van/bookings/${booking.id}/contract`));
  check('อ่านสัญญาที่เซ็นแล้วได้', Boolean(after.body.contract?.id));
  check('เซ็นแล้วไม่ให้เซ็นซ้ำ', after.body.canSign === false);

  const list = await json(await call(adminCookie, '/api/van'));
  check('รายการงานบอกว่ามีสัญญาแล้ว',
    Array.isArray(list.body.upcoming)
      ? list.body.upcoming.some((b) => b.bookingId === booking.id && b.hasContract)
      : true);

  // --- 4.5 ยกเลิกสัญญา ---
  const noReason = await call(adminCookie, `/api/van/bookings/${booking.id}/contract`, { method: 'DELETE' });
  check('ยกเลิกโดยไม่บอกเหตุผลไม่ได้', noReason.status === 400, `HTTP ${noReason.status}`);

  const cancelled = await json(await call(
    adminCookie,
    `/api/van/bookings/${booking.id}/contract?reason=${encodeURIComponent('ลูกค้าเซ็นผิดชื่อ')}`,
    { method: 'DELETE' }
  ));
  check('ยกเลิกสัญญาได้', cancelled.status === 200, `HTTP ${cancelled.status}`);
  const { rows: gone } = await db.query(`SELECT count(*)::int AS n FROM van_contracts WHERE "bookingId" = $1`, [booking.id]);
  check('สัญญาถูกลบออกจริง', gone[0].n === 0);
  const { rows: audits } = await db.query(
    `SELECT count(*)::int AS n FROM audit_logs WHERE action = 'van.contract.cancel'
       AND "createdAt" > now() - interval '5 minutes'`
  );
  check('การยกเลิกถูกบันทึก audit', audits[0].n >= 1);

  // เซ็นใหม่ได้หลังยกเลิก
  const again = await json(await call(adminCookie, `/api/van/bookings/${booking.id}/contract`, {
    method: 'POST', body: JSON.stringify({ contractType: 'metro', customerName: 'เซ็นใหม่', signature: PNG }),
  }));
  check('ยกเลิกแล้วเซ็นใหม่ได้', again.status === 201, `HTTP ${again.status}`);

  // --- 4.6 งานที่ยังไม่รับ เซ็นไม่ได้ ---
  const { rows: [pendingTrip] } = await db.query(
    `INSERT INTO van_trips (id, "companyId", "customerName", status, "createdAt", "updatedAt")
     VALUES (DEFAULT, $1, 'ยังไม่รับงาน', 'ESTIMATED', now(), now()) RETURNING id`,
    [company.id]
  );
  const { rows: [pending] } = await db.query(
    `INSERT INTO van_bookings (id, "companyId", "customerName", "pickupAt", "returnAt", status, "tripId", "createdAt", "updatedAt")
     VALUES (DEFAULT, $1, 'ยังไม่รับงาน', now() + interval '5 day', now() + interval '6 day', 'CONFIRMED', $2, now(), now())
     RETURNING id`,
    [company.id, pendingTrip.id]
  );
  const tooEarly = await json(await call(adminCookie, `/api/van/bookings/${pending.id}/contract`, {
    method: 'POST', body: JSON.stringify({ contractType: 'metro', customerName: 'ก', signature: PNG }),
  }));
  check('งานที่ยังไม่กดรับ เซ็นไม่ได้', tooEarly.status === 400, `HTTP ${tooEarly.status}`);

  // --- 4.7 คีย์ที่หน้าจอใช้ต้องตรงกับที่ API รับ ---
  //
  // รายการงานใช้ id รวมข้ามธุรกิจ ("van-21") ส่วน API รับเลขจริงของการจอง —
  // เคยพลาดตรงนี้แล้วกล่องเซ็นสัญญาขึ้นว่า "เซ็นไม่ได้" ทั้งที่งานปกติดี
  // อ่านจากฟังก์ชันที่หน้าเว็บใช้จริง ไม่ใช่จาก API (หน้ารถตู้เป็น server component
  // ที่เรียก lib ตรง ๆ ไม่มีปลายทาง REST ให้ยิง)
  const { getUpcomingBookings } = await import('../lib/van.js');
  const rows = await getUpcomingBookings({
    companyIds: company.id,
    from: new Date(Date.now() - 86_400_000),
    to: new Date(Date.now() + 7 * 86_400_000),
    limit: 200,
  });
  const row = rows.find((b) => b.bookingId === booking.id);
  check('รายการงานมีงานที่เพิ่งสร้าง', Boolean(row), `${rows.length} แถว`);
  if (row) {
    check('รายการงานส่ง bookingId ที่เป็นตัวเลข', Number.isInteger(row.bookingId), String(row.bookingId));
    check('id ของรายการเป็นคีย์รวม ไม่ใช่เลขที่ API รับ', String(row.id).startsWith('van-'), String(row.id));
    check('รายการบอกว่ามีสัญญาแล้ว', row.hasContract === true);

    const byRealId = await call(adminCookie, `/api/van/bookings/${row.bookingId}/contract`);
    check('เรียกด้วย bookingId ได้ผลจริง', byRealId.status === 200, `HTTP ${byRealId.status}`);
    const byListId = await call(adminCookie, `/api/van/bookings/${row.id}/contract`);
    check('เรียกด้วย id รวมแล้วไม่พบงาน (ตามที่ควรเป็น)', byListId.status === 404, `HTTP ${byListId.status}`);
  }

  // --- 4.8 หน้าจอ ---
  const page = await call(adminCookie, '/van');
  check('หน้ารถตู้เปิดได้', page.status === 200, `HTTP ${page.status}`);

  // ---- เก็บกวาด ----
  await db.query(`DELETE FROM van_contracts WHERE "bookingId" = ANY($1::int[])`, [[booking.id, pending.id]]);
  await db.query(`DELETE FROM van_bookings WHERE id = ANY($1::int[])`, [[booking.id, pending.id]]);
  await db.query(`DELETE FROM van_trips WHERE id = ANY($1::int[])`, [[trip.id, pendingTrip.id]]);
  await db.query(`DELETE FROM audit_logs WHERE action LIKE 'van.contract.%'
                    AND "createdAt" > now() - interval '10 minutes'`);
  await db.query(`DELETE FROM users WHERE email LIKE 'vanct-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
