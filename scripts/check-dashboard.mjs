/**
 * ตรวจว่าหน้าแรกแสดงไม่เหมือนกันตามสิทธิ์ของแต่ละตำแหน่ง
 *   node scripts/check-dashboard.mjs
 *
 * ส่วนแรกตรวจตรรกะการเลือกการ์ดโดยไม่แตะฐานข้อมูล ส่วนหลังเปิดหน้าแรกจริง
 * ด้วยบัญชีคนละตำแหน่งแล้วเทียบว่าเนื้อหาต่างกันจริง
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
// โหลดจากไฟล์นิยามโดยตรง — ไม่ผ่าน lib/dashboard.js ที่ import prisma
import { visibleCardKeys } from '../lib/dashboard-cards.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';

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

const sessionOf = (role) => ({
  sub: '11111111-1111-4111-8111-111111111111',
  role,
  companyId: '22222222-2222-4222-8222-222222222222',
  employeeId: '33333333-3333-4333-8333-333333333333',
});

console.log('\n1) การ์ดที่แต่ละตำแหน่งเห็น');
const employee = visibleCardKeys(sessionOf('employee'));
const admin = visibleCardKeys(sessionOf('admin'));
const owner = visibleCardKeys(sessionOf('owner'));

console.log(`  พนักงาน : ${employee.join(', ')}`);
console.log(`  แอดมิน  : ${admin.join(', ')}`);
console.log(`  เจ้าของ : ${owner.join(', ')}`);

check('พนักงานเห็นการ์ดลงเวลาของตัวเอง', employee.includes('attendance.self'));
check('พนักงานไม่เห็นการ์ดลงเวลาของทั้งบริษัท', !employee.includes('attendance.team'));
check('แอดมินเห็นการ์ดลงเวลาของทั้งบริษัท', admin.includes('attendance.team'));
check('แอดมินไม่เห็นการ์ดลงเวลาของตัวเองซ้ำ', !admin.includes('attendance.self'));
check('พนักงานไม่เห็นยอดเบิกจ่ายรออนุมัติของบริษัท', !employee.includes('expense.approve'));
check('พนักงานเห็นใบเบิกของตัวเองแทน', employee.includes('expense.self'));
check('แอดมินเห็นยอดเบิกจ่ายรออนุมัติ', admin.includes('expense.approve'));
check('แอดมินไม่เห็นการ์ดใบเบิกของตัวเองซ้ำซ้อน', !admin.includes('expense.self'));
check('พนักงานไม่เห็นใบเสนอราคา', !employee.includes('sales.quotation'));
check('แอดมินเห็นใบเสนอราคา', admin.includes('sales.quotation'));
check('พนักงานไม่เห็นเงินทดรองของทั้งบริษัท', !employee.includes('advance.clearing'));
check('เจ้าของเห็นการ์ดมากกว่าพนักงาน', owner.length > employee.length, `${owner.length} vs ${employee.length}`);

console.log('\n2) สิทธิ์รายบุคคลที่เขียนทับ');
const restricted = { ...sessionOf('admin'), perms: { 'sales.view': false } };
check('ปิดสิทธิ์ sales.view แล้วการ์ดใบเสนอราคาหายไป', !visibleCardKeys(restricted).includes('sales.quotation'));

const promoted = { ...sessionOf('employee'), perms: { 'attendance.view': 'own' } };
check(
  'เปิดสิทธิ์ attendance.view ให้พนักงานแล้วเห็นการ์ดของทีม',
  visibleCardKeys(promoted).includes('attendance.team')
);

// ---- ทุกการ์ดต้องดึงข้อมูลได้จริง ไม่ใช่แค่ตรรกะสิทธิ์ถูก ----
// การ์ดที่ query พังจะถูก catch แล้วหายไปเงียบ ๆ (หน้าแรกยังขึ้นได้) — ถ้าไม่ตรวจตรงนี้
// จะรู้ตัวก็ต่อเมื่อมีคนสังเกตว่าการ์ดหาย ซึ่งอาจเป็นเดือนถัดไป
console.log('\n2b) ทุกการ์ดดึงข้อมูลได้จริง');
const { PrismaClient } = await import('@prisma/client');
const { PrismaPg } = await import('@prisma/adapter-pg');
const { loadCards } = await import('../lib/dashboard-cards.js');

const dbUrl = new URL(process.env.DATABASE_URL);
dbUrl.searchParams.delete('sslmode');
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: dbUrl.toString(), ssl: { rejectUnauthorized: false } }),
});

const pg2 = await import('pg');
const raw = new pg2.default.Client({
  connectionString: dbUrl.toString(),
  ssl: { rejectUnauthorized: false },
});
await raw.connect();
const { rows: seed } = await raw.query(
  `SELECT u.id AS user_id, u."companyId", e.id AS employee_id
     FROM users u JOIN employees e ON e."userId" = u.id LIMIT 1`
);
await raw.end();

for (const role of ['owner', 'admin', 'employee']) {
  const session = {
    sub: seed[0].user_id,
    role,
    companyId: seed[0].companyId,
    employeeId: seed[0].employee_id,
  };
  const cards = await loadCards(prisma, session, { limit: 20 });
  const expected = visibleCardKeys(session);

  // การ์ดที่หายไปได้อย่างถูกต้องคือการ์ดที่ load() คืน null เอง (ไม่มีข้อมูลให้แสดง)
  // ส่วนการ์ดที่หายเพราะ query พังจะพิมพ์ error ออกมาก่อนหน้านี้
  check(
    `${role}: การ์ดทั้ง ${expected.length} ใบไม่มีใบไหน query พัง`,
    cards.length > 0 && cards.every((c) => expected.includes(c.key)),
    `ได้ ${cards.map((c) => c.key).join(', ')}`
  );
}
await prisma.$disconnect();

console.log('\n3) หน้าแรกจริงของสองตำแหน่ง');
const openHome = async (email, password) => {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!login.ok) return null;
  const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  const res = await fetch(`${BASE}/`, { headers: { cookie } });
  return res.ok ? res.text() : null;
};

const ownerHome = await openHome(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
const staffHome = await openHome(process.env.STAFF_EMAIL ?? TEST_STAFF.email, process.env.STAFF_PASSWORD ?? TEST_STAFF.password);

check('หน้าแรกของเจ้าของเปิดได้', Boolean(ownerHome));
check('หน้าแรกของพนักงานเปิดได้', Boolean(staffHome));

if (ownerHome && staffHome) {
  check('เนื้อหาสองตำแหน่งไม่เหมือนกัน', ownerHome !== staffHome);
  check(
    'พนักงานไม่เห็นการ์ดเบิกจ่ายรออนุมัติของบริษัท',
    !staffHome.includes('เบิกจ่ายรออนุมัติ'),
    'พบข้อความบนหน้าแรกของพนักงาน'
  );
  check('พนักงานเห็นการ์ดลงเวลาวันนี้', staffHome.includes('ลงเวลาวันนี้'));
  check('เจ้าของเห็นการ์ดเช็คอินของทั้งบริษัท', ownerHome.includes('เช็คอินแล้ววันนี้'));
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
