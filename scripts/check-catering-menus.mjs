/**
 * ตรวจทะเบียนเมนู/เซตอาหารของหม้อโปรด และรายงานยอดขายรายเมนู
 *   node scripts/check-catering-menus.mjs
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import {
  menuFieldsOf,
  validateMenu,
  marginOf,
  nextMenuCode,
  normaliseName,
  matchMenuByName,
  periodKeyOf,
  periodLabel,
  summariseMenuSales,
  formatMenuSalesForAi,
  SALES_PERIODS,
} from '../lib/catering-menu.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

// ---- 1. กติกาของเมนู ---------------------------------------------------------
console.log('\n1) กติกาข้อมูลเมนู');
check('มีช่วงเวลาสรุปยอด 3 แบบ', SALES_PERIODS.length === 3);
check('ไม่กรอกชื่อ ไม่ผ่าน', validateMenu(menuFieldsOf({ unitPrice: 100 })) !== null);
check('ราคาเป็น 0 ไม่ผ่าน', validateMenu(menuFieldsOf({ name: 'ชุดเล็ก', unitPrice: 0 })) !== null);
check('ชื่อ + ราคา ผ่าน', validateMenu(menuFieldsOf({ name: 'ชุดเล็ก', unitPrice: 120 })) === null);
check('ต้นทุนสูงกว่าราคาขาย ไม่ผ่าน',
  validateMenu(menuFieldsOf({ name: 'ก', unitPrice: 100, estimatedCost: 150 })) !== null);
check('เวลาปรุงเกิน 24 ชม. ไม่ผ่าน',
  validateMenu(menuFieldsOf({ name: 'ก', unitPrice: 100, cookTimeMinutes: 2000 })) !== null);
check('หน่วยนับตั้งต้นเป็น "ชุด"', menuFieldsOf({ name: 'ก', unitPrice: 1 }).unitLabel === 'ชุด');
check('ตัดช่องที่ไม่อยู่ในฟอร์มทิ้ง', menuFieldsOf({ name: 'ก', unitPrice: 1, estimatedMargin: 99 }).estimatedMargin === undefined);

check('กำไร 40% เมื่อทุน 60 ขาย 100', marginOf({ unitPrice: 100, estimatedCost: 60 }) === 40);
check('ไม่กรอกต้นทุน = ไม่คิดกำไร', marginOf({ unitPrice: 100, estimatedCost: null }) === null);
check('รหัสเมนูแรกคือ MENU-001', nextMenuCode([]) === 'MENU-001');
check('รหัสถัดไปนับต่อจากเลขสูงสุด', nextMenuCode(['MENU-001', 'MENU-007', 'X-9']) === 'MENU-008');

// ---- 2. การจับคู่ชื่อกับเมนู ---------------------------------------------------
console.log('\n2) จับคู่ชื่อรายการกับเมนู');
const MENUS = [
  { id: 1, name: 'ปิ่นโตชุดเล็ก (3 อย่าง)' },
  { id: 2, name: 'ปิ่นโตชุดกลาง (4 อย่าง)' },
  { id: 3, name: 'ข้าวกล่องหมูทอด' },
];
check('ชื่อตรงเป๊ะ', matchMenuByName(MENUS, 'ปิ่นโตชุดเล็ก (3 อย่าง)')?.id === 1);
check('เว้นวรรคต่างกันก็ยังตรง', matchMenuByName(MENUS, 'ปิ่นโตชุดเล็ก(3อย่าง)')?.id === 1);
check('ชื่อเมนูอยู่ในข้อความยาว', matchMenuByName(MENUS, 'ค่าอาหาร ข้าวกล่องหมูทอด จำนวน 50 กล่อง')?.id === 3);
check('เลือกเมนูที่ตรงยาวที่สุด', matchMenuByName(MENUS, 'สั่งปิ่นโตชุดกลาง (4 อย่าง) 20 ชุด')?.id === 2);
check('ชื่อที่ไม่เกี่ยวกัน ไม่จับคู่มั่ว', matchMenuByName(MENUS, 'ค่าขนส่ง') === null);
check('ข้อความสั้นเกินไป ไม่จับคู่', matchMenuByName(MENUS, 'ก') === null);
check('normaliseName ตัดสัญลักษณ์ทิ้ง', normaliseName(' ปิ่นโต-ชุด_เล็ก ') === 'ปิ่นโตชุดเล็ก');

// ---- 3. การสรุปยอด -----------------------------------------------------------
console.log('\n3) สรุปยอดขายรายเมนู');
check('คีย์รายวัน', periodKeyOf('2026-08-28T00:00:00Z', 'day') === '2026-08-28');
check('คีย์รายเดือน', periodKeyOf('2026-08-28T00:00:00Z', 'month') === '2026-08');
check('สัปดาห์เริ่มวันจันทร์', periodKeyOf('2026-08-28T00:00:00Z', 'week') === 'W2026-08-24');
check('วันจันทร์อยู่สัปดาห์ของตัวเอง', periodKeyOf('2026-08-24T00:00:00Z', 'week') === 'W2026-08-24');
check('วันอาทิตย์ยังอยู่สัปดาห์เดิม', periodKeyOf('2026-08-30T00:00:00Z', 'week') === 'W2026-08-24');
check('ป้ายเดือนเป็น พ.ศ.', periodLabel('2026-08', 'month') === 'ส.ค. 2569');

const ROWS = [
  { orderId: 1, menuId: 1, menuName: 'ชุดเล็ก', estimatedCost: 60, eventDate: '2026-08-03', quantity: 10, lineTotal: 1200 },
  { orderId: 1, menuId: 2, menuName: 'ชุดกลาง', estimatedCost: null, eventDate: '2026-08-03', quantity: 5, lineTotal: 900 },
  { orderId: 2, menuId: 1, menuName: 'ชุดเล็ก', estimatedCost: 60, eventDate: '2026-08-10', quantity: 20, lineTotal: 2400 },
  { orderId: 3, menuId: null, menuName: 'ค่าขนส่ง', eventDate: '2026-08-10', quantity: 1, lineTotal: 500 },
];
const summary = summariseMenuSales(ROWS, { period: 'month' });
check('ยอดขายรวมถูกต้อง', summary.totals.revenue === 5000, `ได้ ${summary.totals.revenue}`);
check('นับจำนวนออเดอร์ไม่ซ้ำ', summary.totals.orders === 3, `ได้ ${summary.totals.orders}`);
check('นับเฉพาะเมนูที่ผูกแล้ว', summary.totals.menus === 2, `ได้ ${summary.totals.menus}`);
check('เมนูขายดีอันดับ 1 คือชุดเล็ก', summary.menus[0].name === 'ชุดเล็ก' && summary.menus[0].revenue === 3600);
check('รวมยอดของเมนูเดียวกันข้ามออเดอร์', summary.menus[0].orders === 2);
check('สัดส่วนยอดขายคิดถูก', summary.menus[0].share === 72, `ได้ ${summary.menus[0].share}`);
check('กำไรประเมินจากต้นทุนบนเมนู', summary.menus[0].estimatedProfit === 1800, `ได้ ${summary.menus[0].estimatedProfit}`);
check('เมนูที่ไม่มีต้นทุน ไม่เดากำไร', summary.menus.find((m) => m.name === 'ชุดกลาง').estimatedProfit === null);
check('รายการที่ไม่ผูกเมนูยังถูกนับในยอดรวม',
  summary.menus.some((m) => m.menuId === null && m.revenue === 500));
check('บอกความครอบคลุมของรายงาน', summary.coverage.linkedPercent === 90, `ได้ ${summary.coverage.linkedPercent}`);
check('เส้นเวลารายเดือนรวมเป็นก้อนเดียว', summary.series.length === 1 && summary.series[0].revenue === 5000);
check('เส้นเวลารายวันแยกสองวัน', summariseMenuSales(ROWS, { period: 'day' }).series.length === 2);

const aiText = formatMenuSalesForAi(summary);
check('ข้อความสำหรับ AI มียอดรวม', aiText.includes('5,000'));
check('ข้อความสำหรับ AI มีอันดับเมนู', aiText.includes('1. ชุดเล็ก'));
check('ข้อความสำหรับ AI บอกความครอบคลุม', aiText.includes('90%'));
check('ไม่มียอดขายเลย = ไม่ต้องใส่บริบท', formatMenuSalesForAi(summariseMenuSales([])) === null);

// ---- 4. ยิงจริงผ่าน API -------------------------------------------------------
console.log('\n4) ยิงจริงผ่าน API');
const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'CtrMenu2569test';
const hash = await bcrypt.hash(PASSWORD, 10);
await db.query(`DELETE FROM users WHERE email LIKE 'ctrmenu-%@example.com'`);
const { rows: [company] } = await db.query(
  `SELECT c.id FROM companies c
    WHERE c."isActive"
    ORDER BY (SELECT count(*) FROM ctr_order_statuses s WHERE s."companyId" = c.id) DESC, c.code
    LIMIT 1`
);
const { rows: statuses } = await db.query(
  `SELECT code FROM ctr_order_statuses WHERE "companyId" = $1`, [company.id]
);

const makeUser = async (role) => {
  const email = `ctrmenu-${role}-${stamp}@example.com`;
  await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, now(), now())`,
    [company.id, email, `ทดสอบเมนู (${role})`, role, hash]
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

  const madeMenus = [];
  const madeCats = [];
  const madeOrders = [];
  let customerId = null;

  // --- 4.1 หมวดเมนู ---
  const cat = await json(await call(adminCookie, '/api/catering/menu-categories', {
    method: 'POST', body: JSON.stringify({ name: `หมวดทดสอบ ${stamp}` }),
  }));
  check('เพิ่มหมวดเมนูได้', cat.status === 201, `HTTP ${cat.status} ${cat.body.error ?? ''}`);
  if (cat.body.category?.id) madeCats.push(cat.body.category.id);

  const staffCat = await call(staffCookie, '/api/catering/menu-categories', {
    method: 'POST', body: JSON.stringify({ name: 'ห้ามผ่าน' }),
  });
  check('พนักงานทั่วไปเพิ่มหมวดไม่ได้', [401, 403].includes(staffCat.status), `HTTP ${staffCat.status}`);

  // --- 4.2 เพิ่มเมนู ---
  const bad = await json(await call(adminCookie, '/api/catering/menus', {
    method: 'POST', body: JSON.stringify({ name: `ไม่มีราคา ${stamp}` }),
  }));
  check('ไม่กรอกราคา ถูกปฏิเสธ', bad.status === 400, `HTTP ${bad.status}`);

  const menuA = await json(await call(adminCookie, '/api/catering/menus', {
    method: 'POST',
    body: JSON.stringify({
      name: `ปิ่นโตทดสอบชุดใหญ่ ${stamp}`,
      categoryId: cat.body.category.id,
      unitPrice: 250,
      unitLabel: 'ชุด',
      estimatedCost: 150,
      servingSize: '5 อย่าง',
      description: 'ข้าวสวย + กับข้าว 5 อย่าง',
    }),
  }));
  check('เพิ่มเมนูได้', menuA.status === 201, `HTTP ${menuA.status} ${menuA.body.error ?? ''}`);
  check('ระบบออกรหัสเมนูให้เอง', /^MENU-\d{3}$/.test(menuA.body.menu?.menuCode ?? ''), menuA.body.menu?.menuCode);
  check('คิดกำไรขั้นต้นให้ 40%', Number(menuA.body.menu?.estimatedMargin) === 40, `ได้ ${menuA.body.menu?.estimatedMargin}`);
  check('ผูกกับหมวดที่เลือก', menuA.body.menu?.categoryId === cat.body.category.id);
  if (menuA.body.menu?.id) madeMenus.push(menuA.body.menu.id);

  const dupe = await json(await call(adminCookie, '/api/catering/menus', {
    method: 'POST', body: JSON.stringify({ name: `ปิ่นโตทดสอบชุดใหญ่ ${stamp}`, unitPrice: 300 }),
  }));
  check('ชื่อเมนูซ้ำ ถูกทัก', dupe.status === 409, `HTTP ${dupe.status}`);

  const menuB = await json(await call(adminCookie, '/api/catering/menus', {
    method: 'POST', body: JSON.stringify({ name: `ข้าวกล่องทดสอบ ${stamp}`, unitPrice: 60, unitLabel: 'กล่อง' }),
  }));
  check('เพิ่มเมนูที่ไม่มีหมวดได้', menuB.status === 201, `HTTP ${menuB.status}`);
  if (menuB.body.menu?.id) madeMenus.push(menuB.body.menu.id);

  // --- 4.3 แก้ไข ---
  const edited = await json(await call(adminCookie, `/api/catering/menus/${menuA.body.menu.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      name: `ปิ่นโตทดสอบชุดใหญ่ ${stamp}`,
      unitPrice: 300,
      unitLabel: 'ชุด',
      estimatedCost: 150,
      categoryId: cat.body.category.id,
    }),
  }));
  check('แก้ราคาเมนูได้', edited.status === 200 && Number(edited.body.menu?.unitPrice) === 300, `HTTP ${edited.status}`);
  check('กำไรถูกคิดใหม่เป็น 50%', Number(edited.body.menu?.estimatedMargin) === 50, `ได้ ${edited.body.menu?.estimatedMargin}`);

  const staffEdit = await call(staffCookie, `/api/catering/menus/${menuA.body.menu.id}`, {
    method: 'PATCH', body: JSON.stringify({ name: 'ห้ามผ่าน', unitPrice: 1 }),
  });
  check('พนักงานทั่วไปแก้เมนูไม่ได้', [401, 403].includes(staffEdit.status), `HTTP ${staffEdit.status}`);

  // --- 4.4 รายการเมนู ---
  const list = await json(await call(adminCookie, '/api/catering/menus'));
  check('ดึงรายการเมนูได้', list.status === 200 && Array.isArray(list.body.menus));
  check('รายการส่งหมวดมาด้วย', Array.isArray(list.body.categories) && list.body.categories.length > 0);
  const search = await json(await call(adminCookie, `/api/catering/menus?q=${encodeURIComponent(stamp)}`));
  check('ค้นหาเมนูได้', search.body.menus?.length === 2, `${search.body.menus?.length} รายการ`);

  if (statuses.some((s) => s.code === 'quoted')) {
    // --- 4.5 เปิดออเดอร์แล้วผูกเมนูอัตโนมัติ ---
    const cust = await json(await call(adminCookie, '/api/catering/customers', {
      method: 'POST', body: JSON.stringify({ fullName: `ลูกค้าทดสอบเมนู ${stamp}`, phone: `07${stamp}22`.slice(0, 10) }),
    }));
    customerId = cust.body.customer?.id;

    // ใช้วันนี้ — รายงานนับตามวันที่ต้องส่งอาหาร งานที่จองไว้ล่วงหน้าจะยังไม่เข้ารายงาน
    // จนกว่าจะถึงวันทำจริง (ตั้งใจให้เป็นแบบนั้น ดู /api/catering/menu-sales)
    const eventDate = new Date().toISOString().slice(0, 10);
    const order = await json(await call(adminCookie, '/api/catering/orders', {
      method: 'POST',
      body: JSON.stringify({
        customerId,
        eventDate,
        items: [
          // ชื่อยาวกว่าเมนู — ต้องจับคู่ได้เอง เหมือนที่มาจากใบเสนอราคา
          { itemName: `สั่ง ปิ่นโตทดสอบชุดใหญ่ ${stamp} จำนวน 10 ชุด`, quantity: 10, unitLabel: 'ชุด', unitPrice: 300 },
          { itemName: 'ค่าจัดส่งนอกพื้นที่', quantity: 1, unitLabel: 'ครั้ง', unitPrice: 500 },
        ],
      }),
    }));
    check('เปิดออเดอร์ได้', order.status === 201, `HTTP ${order.status} ${order.body.error ?? ''}`);
    if (order.body.order?.id) madeOrders.push(order.body.order.id);

    const { rows: linked } = await db.query(
      `SELECT "menuId", "itemName" FROM ctr_order_items WHERE "orderId" = $1 ORDER BY "sortOrder"`,
      [order.body.order.id]
    );
    check('รายการที่ตรงกับเมนู ถูกผูกให้อัตโนมัติ', linked[0]?.menuId === menuA.body.menu.id,
      `ได้ ${linked[0]?.menuId}`);
    check('รายการที่ไม่ใช่เมนู ไม่ถูกจับคู่มั่ว', linked[1]?.menuId === null, `ได้ ${linked[1]?.menuId}`);

    // เลือกเมนูตรง ๆ ก็ต้องเคารพค่าที่ส่งมา
    const explicit = await json(await call(adminCookie, '/api/catering/orders', {
      method: 'POST',
      body: JSON.stringify({
        customerId,
        eventDate,
        items: [{ menuId: menuB.body.menu.id, itemName: 'ชื่อที่พิมพ์เอง', quantity: 4, unitLabel: 'กล่อง', unitPrice: 60 }],
      }),
    }));
    if (explicit.body.order?.id) madeOrders.push(explicit.body.order.id);
    const { rows: explicitRows } = await db.query(
      `SELECT "menuId" FROM ctr_order_items WHERE "orderId" = $1`, [explicit.body.order.id]
    );
    check('เลือกเมนูมาเองแล้วระบบไม่เปลี่ยนให้', explicitRows[0]?.menuId === menuB.body.menu.id);

    // --- 4.6 รายงานยอดขาย ---
    const sales = await json(await call(adminCookie, '/api/catering/menu-sales?period=day'));
    check('ดึงรายงานยอดขายรายเมนูได้', sales.status === 200, `HTTP ${sales.status} ${sales.body.error ?? ''}`);
    const mine = sales.body.menus?.find((m) => m.menuId === menuA.body.menu.id);
    check('รายงานเห็นเมนูที่เพิ่งขาย', Boolean(mine), JSON.stringify(sales.body.totals));
    check('ยอดขายของเมนูถูกต้อง', mine?.revenue === 3000, `ได้ ${mine?.revenue}`);
    check('กำไรประเมินถูกต้อง', mine?.estimatedProfit === 1500, `ได้ ${mine?.estimatedProfit}`);
    check('รายงานบอกความครอบคลุม', typeof sales.body.coverage?.linkedPercent === 'number');
    check('มีเส้นเวลาให้ดูแนวโน้ม', Array.isArray(sales.body.series) && sales.body.series.length > 0);

    const monthly = await json(await call(adminCookie, '/api/catering/menu-sales?period=month'));
    check('เปลี่ยนเป็นรายเดือนได้', monthly.body.period === 'month');
    check('รายเดือนมีช่วงน้อยกว่าหรือเท่ารายวัน',
      (monthly.body.series?.length ?? 0) <= (sales.body.series?.length ?? 0));

    const staffSales = await call(staffCookie, '/api/catering/menu-sales');
    check('พนักงานทั่วไปดูรายงานไม่ได้', [401, 403].includes(staffSales.status), `HTTP ${staffSales.status}`);

    // --- 4.6b ผูกออเดอร์เก่ากับเมนูย้อนหลัง ---
    // จำลองออเดอร์เก่าที่ไม่มี menuId ด้วยการปลดการผูกของแถวที่เพิ่งสร้าง
    await db.query(
      `UPDATE ctr_order_items SET "menuId" = NULL WHERE "orderId" = $1`,
      [order.body.order.id]
    );

    const dry = await json(await call(adminCookie, '/api/catering/menus/relink', {
      method: 'POST', body: JSON.stringify({ dryRun: true }),
    }));
    check('ดูตัวอย่างก่อนผูกย้อนหลังได้', dry.status === 200 && dry.body.dryRun === true, `HTTP ${dry.status}`);
    check('ตัวอย่างเจอรายการที่จับคู่ได้', dry.body.matched >= 1, `${dry.body.matched} รายการ`);
    check('ตัวอย่างยังไม่เขียนลงฐานข้อมูล',
      (await db.query(`SELECT "menuId" FROM ctr_order_items WHERE "orderId" = $1 ORDER BY "sortOrder"`,
        [order.body.order.id])).rows[0].menuId === null);

    const relinked = await json(await call(adminCookie, '/api/catering/menus/relink', {
      method: 'POST', body: JSON.stringify({}),
    }));
    check('ผูกย้อนหลังสำเร็จ', relinked.status === 200 && relinked.body.updated >= 1,
      `HTTP ${relinked.status} · ${relinked.body.updated} รายการ`);
    const { rows: afterRelink } = await db.query(
      `SELECT "menuId" FROM ctr_order_items WHERE "orderId" = $1 ORDER BY "sortOrder"`,
      [order.body.order.id]
    );
    check('รายการเก่าถูกผูกกับเมนูที่ถูกต้อง', afterRelink[0].menuId === menuA.body.menu.id);
    check('รายการที่ไม่ใช่เมนู ยังไม่ถูกผูกมั่ว', afterRelink[1].menuId === null);

    const twice = await json(await call(adminCookie, '/api/catering/menus/relink', {
      method: 'POST', body: JSON.stringify({}),
    }));
    check('กดซ้ำแล้วไม่มีอะไรให้ผูกเพิ่ม', twice.body.updated === 0, `${twice.body.updated} รายการ`);

    // --- 4.7 ลบเมนูที่เคยขายแล้ว = ปิดการใช้งาน ---
    const softDeleted = await json(await call(adminCookie, `/api/catering/menus/${menuA.body.menu.id}`, {
      method: 'DELETE',
    }));
    check('เมนูที่เคยขายแล้ว ลบเป็นแบบปิดการใช้งาน', softDeleted.body.soft === true, JSON.stringify(softDeleted.body));
    const { rows: stillThere } = await db.query(`SELECT "isActive" FROM ctr_menus WHERE id = $1`, [menuA.body.menu.id]);
    check('แถวเมนูยังอยู่ รายงานย้อนหลังไม่พัง', stillThere.length === 1 && stillThere[0].isActive === false);

    const afterDelete = await json(await call(adminCookie, '/api/catering/menu-sales?period=day'));
    check('ยอดขายเดิมยังอยู่ในรายงานหลังปิดเมนู',
      afterDelete.body.menus?.some((m) => m.menuId === menuA.body.menu.id));
  } else {
    console.log('  · ข้ามการทดสอบออเดอร์ — บริษัทนี้ยังไม่ได้ seed สถานะออเดอร์');
  }

  // --- 4.8 ลบเมนูที่ไม่เคยขาย = ลบจริง ---
  const hardDeleted = await json(await call(adminCookie, `/api/catering/menus/${menuB.body.menu.id}`, {
    method: 'DELETE',
  }));
  if (madeOrders.length === 0) {
    check('เมนูที่ไม่เคยขาย ลบออกได้จริง', hardDeleted.body.soft === false, JSON.stringify(hardDeleted.body));
  } else {
    check('เมนูที่ขายไปแล้ว ถูกปิดแทนการลบ', hardDeleted.body.soft === true, JSON.stringify(hardDeleted.body));
  }

  // --- 4.9 ลบหมวด แล้วเมนูไม่หายตาม ---
  const catDeleted = await json(await call(adminCookie, `/api/catering/menu-categories?id=${cat.body.category.id}`, {
    method: 'DELETE',
  }));
  check('ลบหมวดได้', catDeleted.status === 200, `HTTP ${catDeleted.status}`);
  const { rows: orphan } = await db.query(`SELECT "categoryId" FROM ctr_menus WHERE id = $1`, [menuA.body.menu.id]);
  check('เมนูในหมวดที่ถูกลบ ยังอยู่แต่ไม่มีหมวด', orphan.length === 1 && orphan[0].categoryId === null);

  // --- 4.10 หน้าจอ ---
  // แท็บถูกวาดฝั่งเบราว์เซอร์หลังโหลดข้อมูลเสร็จ HTML จากเซิร์ฟเวอร์จึงมีแค่สถานะกำลังโหลด
  const page = await call(adminCookie, '/catering');
  const html = Buffer.from(await page.arrayBuffer()).toString('utf8');
  check('หน้าหม้อโปรดเปิดได้', page.status === 200, `HTTP ${page.status}`);
  check('หน้าเริ่มโหลดข้อมูลหม้อโปรด', html.includes('หม้อโปรด'));

  // ---- เก็บกวาด ----
  for (const id of madeOrders) {
    await db.query(`DELETE FROM ctr_order_status_history WHERE "orderId" = $1`, [id]).catch(() => {});
    await db.query(`DELETE FROM ctr_order_items WHERE "orderId" = $1`, [id]).catch(() => {});
    await db.query(`DELETE FROM ctr_orders WHERE id = $1`, [id]).catch(() => {});
  }
  for (const id of madeMenus) {
    await db.query(`DELETE FROM ctr_menus WHERE id = $1`, [id]).catch(() => {});
  }
  for (const id of madeCats) {
    await db.query(`DELETE FROM ctr_menu_categories WHERE id = $1`, [id]).catch(() => {});
  }
  if (customerId) await db.query(`DELETE FROM ctr_customers WHERE id = $1`, [customerId]).catch(() => {});
  await db.query(`DELETE FROM audit_logs WHERE action LIKE 'catering.menu%'
                    AND "createdAt" > now() - interval '10 minutes'`);
  await db.query(`DELETE FROM audit_logs WHERE action LIKE 'catering.customer.%'
                    AND "createdAt" > now() - interval '10 minutes'`);
  await db.query(`DELETE FROM users WHERE email LIKE 'ctrmenu-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
