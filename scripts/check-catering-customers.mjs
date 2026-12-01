/**
 * ตรวจทะเบียนลูกค้าหม้อโปรด และการเลือก/เพิ่มลูกค้าตอนเปิดออเดอร์
 *   node scripts/check-catering-customers.mjs
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import {
  customerFieldsOf,
  validateCustomer,
  nextCustomerCode,
  customerLabel,
  matchCustomerWhere,
  CUSTOMER_TYPES,
} from '../lib/catering-customer.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

console.log('\n1) กติกาข้อมูลลูกค้า');
check('มีประเภทลูกค้าให้เลือกสองแบบ', CUSTOMER_TYPES.length === 2);
check('ไม่กรอกชื่อ ไม่ผ่าน', validateCustomer(customerFieldsOf({})) !== null);
check('กรอกชื่ออย่างเดียวก็ผ่าน', validateCustomer(customerFieldsOf({ fullName: 'คุณสมชาย' })) === null);
check('เลขผู้เสียภาษีไม่ครบ 13 หลัก ไม่ผ่าน',
  validateCustomer(customerFieldsOf({ fullName: 'ก', taxId: '123' })) !== null);
check('อีเมลผิดรูปแบบ ไม่ผ่าน',
  validateCustomer(customerFieldsOf({ fullName: 'ก', email: 'ไม่ใช่อีเมล' })) !== null);
check('ตัดช่องที่ไม่ได้อยู่ในฟอร์มทิ้ง', customerFieldsOf({ fullName: 'ก', lifetimeValue: 999 }).lifetimeValue === undefined);
check('ประเภทที่ไม่รู้จักถอยเป็นบุคคลธรรมดา', customerFieldsOf({ fullName: 'ก', customerType: 'alien' }).customerType === 'individual');
check('รหัสลูกค้าขึ้นต้นด้วย CT-', nextCustomerCode().startsWith('CT-'));
check('รหัสลูกค้าไม่ซ้ำกันเอง', new Set(Array.from({ length: 50 }, () => nextCustomerCode())).size > 45);
check('ชื่อที่ใช้เรียกใช้ displayName ก่อน', customerLabel({ fullName: 'ก', displayName: 'ร้านป้าแดง' }) === 'ร้านป้าแดง');
check('ไม่มีชื่อเลยยังอ่านออก', customerLabel(null) === 'ไม่ระบุชื่อ');
check('จับคู่ด้วยเบอร์ได้', Boolean(matchCustomerWhere('c1', { phone: '081-234-5678' })));
check('ไม่มีทั้งชื่อและเบอร์ = ไม่จับคู่', matchCustomerWhere('c1', {}) === null);

console.log('\n2) ยิงจริงผ่าน API');
const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'CtrCust2569test';
const hash = await bcrypt.hash(PASSWORD, 10);
await db.query(`DELETE FROM users WHERE email LIKE 'ctrcust-%@example.com'`);
// เลือกบริษัทที่ seed สถานะออเดอร์หม้อโปรดไว้แล้ว — บริษัทอื่นเปิดออเดอร์ไม่ได้อยู่ดี
const { rows: [company] } = await db.query(
  `SELECT c.id FROM companies c
    WHERE c."isActive"
    ORDER BY (SELECT count(*) FROM ctr_order_statuses s WHERE s."companyId" = c.id) DESC, c.code
    LIMIT 1`
);
const { rows: statuses } = await db.query(
  `SELECT code FROM ctr_order_statuses WHERE "companyId" = $1`,
  [company.id]
);

const makeUser = async (role) => {
  const email = `ctrcust-${role}-${stamp}@example.com`;
  await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, now(), now())`,
    [company.id, email, `ทดสอบลูกค้าหม้อโปรด (${role})`, role, hash]
  );
  return email;
};
const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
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
      headers: {
        cookie,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
  const json = async (res) => ({ status: res.status, body: await res.json().catch(() => ({})) });

  const made = [];
  const orders = [];

  // --- 2.1 เพิ่มลูกค้า ---
  const noName = await json(await call(adminCookie, '/api/catering/customers', {
    method: 'POST', body: JSON.stringify({ phone: '0812345678' }),
  }));
  check('ไม่กรอกชื่อ ถูกปฏิเสธ', noName.status === 400, `HTTP ${noName.status}`);

  const staffTry = await call(staffCookie, '/api/catering/customers', {
    method: 'POST', body: JSON.stringify({ fullName: 'ห้ามผ่าน' }),
  });
  check('พนักงานทั่วไปเพิ่มลูกค้าไม่ได้', [401, 403].includes(staffTry.status), `HTTP ${staffTry.status}`);

  const phone = `08${stamp}00`.slice(0, 10);
  const createdA = await json(await call(adminCookie, '/api/catering/customers', {
    method: 'POST',
    body: JSON.stringify({
      fullName: `บริษัท ทดสอบปิ่นโต ${stamp} จำกัด`,
      displayName: `ปิ่นโต ${stamp}`,
      customerType: 'organization',
      phone,
      lineId: 'test-line',
      taxId: '0105512345678',
      notes: 'ไม่กินเผ็ด',
    }),
  }));
  check('เพิ่มลูกค้าได้', createdA.status === 201, `HTTP ${createdA.status} ${createdA.body.error ?? ''}`);
  check('ระบบออกรหัสลูกค้าให้เอง', createdA.body.customer?.customerCode?.startsWith('CT-'));
  check('เก็บประเภทนิติบุคคลไว้', createdA.body.customer?.customerType === 'organization');
  if (createdA.body.customer?.id) made.push(createdA.body.customer.id);

  const dupe = await json(await call(adminCookie, '/api/catering/customers', {
    method: 'POST', body: JSON.stringify({ fullName: 'คนละชื่อแต่เบอร์เดียวกัน', phone }),
  }));
  check('เบอร์ซ้ำถูกทัก ไม่สร้างซ้ำ', dupe.status === 409, `HTTP ${dupe.status}`);

  const noPhone = await json(await call(adminCookie, '/api/catering/customers', {
    method: 'POST', body: JSON.stringify({ fullName: `ลูกค้าไม่มีเบอร์ ${stamp}` }),
  }));
  check('ลูกค้าที่ยังไม่มีเบอร์ก็บันทึกได้', noPhone.status === 201, `HTTP ${noPhone.status} ${noPhone.body.error ?? ''}`);
  if (noPhone.body.customer?.id) made.push(noPhone.body.customer.id);

  // --- 2.2 ค้นหา ---
  const search = await json(await call(adminCookie, `/api/catering/customers?q=${encodeURIComponent(stamp)}`));
  check('ค้นด้วยชื่อเจอ', search.body.customers?.length >= 2, `${search.body.customers?.length} ราย`);
  const byPhone = await json(await call(adminCookie, `/api/catering/customers?q=${phone}`));
  check('ค้นด้วยเบอร์โทรเจอ', byPhone.body.customers?.some((c) => c.id === createdA.body.customer.id));
  const noMatch = await json(await call(adminCookie, '/api/catering/customers?q=ไม่มีทางมีชื่อนี้จริง'));
  check('ค้นไม่เจอคืนรายการว่าง', noMatch.body.customers?.length === 0);

  // --- 2.3 แก้ไข ---
  const edited = await json(await call(adminCookie, `/api/catering/customers/${createdA.body.customer.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ fullName: `แก้ชื่อแล้ว ${stamp}`, phone, notes: 'แพ้กุ้ง' }),
  }));
  check('แก้ไขข้อมูลลูกค้าได้', edited.status === 200, `HTTP ${edited.status} ${edited.body.error ?? ''}`);
  check('ชื่อถูกเปลี่ยน', edited.body.customer?.fullName === `แก้ชื่อแล้ว ${stamp}`);

  const badTax = await json(await call(adminCookie, `/api/catering/customers/${createdA.body.customer.id}`, {
    method: 'PATCH', body: JSON.stringify({ fullName: 'ก', taxId: '99' }),
  }));
  check('เลขผู้เสียภาษีผิดรูปแบบ ถูกปฏิเสธ', badTax.status === 400, `HTTP ${badTax.status}`);

  // --- 2.4 เปิดออเดอร์โดยเลือกลูกค้า ---
  if (statuses.some((s) => s.code === 'quoted')) {
    const order = await json(await call(adminCookie, '/api/catering/orders', {
      method: 'POST',
      body: JSON.stringify({
        customerId: createdA.body.customer.id,
        eventDate: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
        items: [{ itemName: 'ข้าวกล่องหมูทอด', quantity: 20, unitLabel: 'กล่อง', unitPrice: 60 }],
      }),
    }));
    check('เปิดออเดอร์โดยเลือกลูกค้าเดิมได้', order.status === 201, `HTTP ${order.status} ${order.body.error ?? ''}`);
    check('ออเดอร์ผูกกับลูกค้าที่เลือก', order.body.order?.customerId === createdA.body.customer.id);
    check('ยอดรวมคำนวณให้', Number(order.body.order?.totalAmount) === 1200, `ได้ ${order.body.order?.totalAmount}`);
    if (order.body.order?.id) orders.push(order.body.order.id);

    // --- 2.5 เปิดออเดอร์ให้ลูกค้าใหม่ (สร้างอัตโนมัติ) ---
    const autoPhone = `09${stamp}11`.slice(0, 10);
    const auto = await json(await call(adminCookie, '/api/catering/orders', {
      method: 'POST',
      body: JSON.stringify({
        customer: { fullName: `ลูกค้าใหม่อัตโนมัติ ${stamp}`, phone: autoPhone },
        eventDate: new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10),
        items: [{ itemName: 'ปิ่นโต 3 ชั้น', quantity: 5, unitLabel: 'ชุด', unitPrice: 200 }],
      }),
    }));
    check('เปิดออเดอร์ให้ลูกค้าใหม่ได้เลย', auto.status === 201, `HTTP ${auto.status} ${auto.body.error ?? ''}`);
    if (auto.body.order?.id) orders.push(auto.body.order.id);

    const { rows: autoRows } = await db.query(
      `SELECT id, "customerCode" FROM ctr_customers WHERE "companyId" = $1 AND phone = $2`,
      [company.id, autoPhone]
    );
    check('ลูกค้าใหม่ถูกเก็บเข้าทะเบียนให้อัตโนมัติ', autoRows.length === 1, `${autoRows.length} แถว`);
    if (autoRows[0]) made.push(autoRows[0].id);

    // สั่งซ้ำด้วยเบอร์เดิม ต้องใช้ลูกค้ารายเดิม ไม่สร้างแถวใหม่
    const again = await json(await call(adminCookie, '/api/catering/orders', {
      method: 'POST',
      body: JSON.stringify({
        customer: { fullName: `ลูกค้าใหม่อัตโนมัติ ${stamp} (สะกดต่าง)`, phone: autoPhone },
        eventDate: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10),
        items: [{ itemName: 'ปิ่นโต 3 ชั้น', quantity: 5, unitLabel: 'ชุด', unitPrice: 200 }],
      }),
    }));
    if (again.body.order?.id) orders.push(again.body.order.id);
    const { rows: afterAgain } = await db.query(
      `SELECT id FROM ctr_customers WHERE "companyId" = $1 AND phone = $2`,
      [company.id, autoPhone]
    );
    check('สั่งซ้ำด้วยเบอร์เดิมไม่สร้างลูกค้าซ้ำ', afterAgain.length === 1, `${afterAgain.length} แถว`);

    // --- 2.6 ลูกค้าที่ยังมีงานค้าง ลบไม่ได้ ---
    const blocked = await json(await call(adminCookie, `/api/catering/customers/${createdA.body.customer.id}`, {
      method: 'DELETE',
    }));
    check('ลูกค้าที่ยังมีออเดอร์ค้าง ลบไม่ได้', blocked.status === 409, `HTTP ${blocked.status}`);
  } else {
    console.log('  · ข้ามการทดสอบออเดอร์ — บริษัทนี้ยังไม่ได้ seed สถานะออเดอร์');
  }

  // --- 2.7 ลบลูกค้าที่ไม่มีงานค้าง ---
  const removed = await json(await call(adminCookie, `/api/catering/customers/${noPhone.body.customer.id}`, {
    method: 'DELETE',
  }));
  check('ลบลูกค้าที่ไม่มีงานค้างได้', removed.status === 200, `HTTP ${removed.status} ${removed.body.error ?? ''}`);
  const afterDelete = await json(await call(adminCookie, `/api/catering/customers?q=${encodeURIComponent(stamp)}`));
  check('ลบแล้วหายจากรายชื่อ',
    !afterDelete.body.customers?.some((c) => c.id === noPhone.body.customer.id));
  const { rows: stillThere } = await db.query(`SELECT "deletedAt" FROM ctr_customers WHERE id = $1`,
    [noPhone.body.customer.id]);
  check('ลบแบบ soft — แถวยังอยู่ ประวัติไม่พัง', stillThere[0]?.deletedAt != null);

  // --- 2.8 หน้าจอ ---
  const page = await call(adminCookie, '/catering');
  const html = Buffer.from(await page.arrayBuffer()).toString('utf8');
  check('หน้าหม้อโปรดเปิดได้', page.status === 200, `HTTP ${page.status}`);

  // ---- เก็บกวาด ----
  for (const id of orders) {
    await db.query(`DELETE FROM ctr_order_status_history WHERE "orderId" = $1`, [id]).catch(() => {});
    await db.query(`DELETE FROM ctr_order_items WHERE "orderId" = $1`, [id]).catch(() => {});
    await db.query(`DELETE FROM ctr_orders WHERE id = $1`, [id]).catch(() => {});
  }
  for (const id of made) {
    await db.query(`DELETE FROM ctr_customers WHERE id = $1`, [id]).catch(() => {});
  }
  await db.query(`DELETE FROM audit_logs WHERE action LIKE 'catering.customer.%'
                    AND "createdAt" > now() - interval '10 minutes'`);
  await db.query(`DELETE FROM users WHERE email LIKE 'ctrcust-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
