/**
 * ตรวจการเปิดออเดอร์หม้อโปรด · วันจัดส่ง · และปฏิทินจัดส่ง
 *   node scripts/check-catering-flow.mjs
 *
 * สามเรื่องที่แก้พร้อมกัน:
 *   1. เปิดออเดอร์จากใบเสนอราคาแล้วต้องเลือกเมนูในทะเบียนได้ ไม่ใช่สร้างทันที
 *      — ใบเสนอราคาเขียนรายการแบบที่ลูกค้าอ่าน ยังไม่ผูกกับเมนูจริง
 *   2. มีวันจัดส่ง แยกจากวันงาน (งานเช้ามักส่งตั้งแต่เย็นวันก่อน)
 *   3. ตัดขั้น "รับมัดจำแล้ว" ออก เพราะการรับเงินบันทึกที่ใบเสนอราคาแล้ว
 */

import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { openDb, loginAsTestOwner } from './test-login.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const ROOT = process.cwd();
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const db = openDb();
await db.connect();
const session = await loginAsTestOwner(BASE, { prefix: 'ctrflow' });
const created = [];

const api = (path, init = {}) =>
  fetch(`${BASE}${path}`, {
    ...init,
    headers: { cookie: session.cookie, 'content-type': 'application/json', ...(init.headers ?? {}) },
  });

try {
  // ---- 1. วันจัดส่งมีที่เก็บจริง ------------------------------------------------
  console.log('\n1) วันจัดส่ง');
  const { rows: [col] } = await db.query(
    `SELECT data_type FROM information_schema.columns
      WHERE table_name = 'ctr_orders' AND column_name = 'deliveryDate'`
  );
  check('ตาราง ctr_orders มีคอลัมน์วันจัดส่ง', Boolean(col), 'ไม่มีคอลัมน์');

  /**
   * ออเดอร์ที่มีอยู่ต้องมีวันส่งครบทุกใบ
   *
   * เดิมตรวจว่า "มีมากกว่า 0 ใบ" ซึ่งใช้ไม่ได้หลังล้างข้อมูลธุรกิจ — เปลี่ยนมาตรวจ
   * ว่าไม่มีใบไหนตกหล่น ซึ่งเป็นสิ่งที่ต้องจริงเสมอไม่ว่าจะมีกี่ใบ
   */
  const { rows: [missing] } = await db.query(
    `SELECT count(*)::int AS n FROM ctr_orders WHERE "deliveryDate" IS NULL AND "deletedAt" IS NULL`
  );
  check('ทุกออเดอร์มีวันจัดส่ง', missing.n === 0, `ขาด ${missing.n} ใบ`);

  // ---- 2. เปิดออเดอร์พร้อมวันจัดส่ง ---------------------------------------------
  console.log('\n2) เปิดออเดอร์พร้อมระบุวันจัดส่ง');
  /**
   * ใช้ลูกค้าที่มีอยู่ ถ้าไม่มีก็สร้างเอง
   *
   * เดิมตรวจว่า "ต้องมีลูกค้าอยู่แล้ว" ซึ่งพังทันทีที่ล้างข้อมูลธุรกิจ — ชุดตรวจ
   * ไม่ควรพึ่งข้อมูลที่ผู้ใช้ลบได้ ต้องเตรียมของที่ตัวเองต้องใช้
   */
  let { rows: [customer] } = await db.query(
    `SELECT id FROM ctr_customers WHERE "companyId" = $1 AND "deletedAt" IS NULL LIMIT 1`,
    [session.companyId]
  );
  if (!customer) {
    const stamp = Date.now().toString().slice(-6);
    const { rows: [made] } = await db.query(
      `INSERT INTO ctr_customers
         ("companyId", "customerCode", "customerType", "fullName", phone, "createdAt", "updatedAt")
       VALUES ($1, $2, 'individual', 'ลูกค้าทดสอบระบบ', '000-0000000', now(), now())
       RETURNING id`,
      [session.companyId, `CUS-TEST${stamp}`]
    );
    customer = made;
    created.push({ customerId: made.id });
  }
  check('มีลูกค้าให้ทดสอบ', Boolean(customer));

  if (customer) {
    const eventDate = '2026-12-20';
    const deliveryDate = '2026-12-19'; // ส่งล่วงหน้าหนึ่งวัน
    const res = await api('/api/catering/orders', {
      method: 'POST',
      body: JSON.stringify({
        customerId: customer.id,
        eventDate,
        deliveryDate,
        deliveryTime: '07:30',
        eventDescription: 'ทดสอบวันจัดส่ง',
        items: [{ itemName: 'ชุดทดสอบ', quantity: 5, unitLabel: 'ชุด', unitPrice: 100 }],
      }),
    });
    const body = await res.json();
    check('เปิดออเดอร์ได้', res.status === 201, `HTTP ${res.status} ${JSON.stringify(body).slice(0, 120)}`);
    if (body.order?.id) created.push(body.order.id);

    const { rows: [saved] } = await db.query(
      `SELECT "eventDate", "deliveryDate", "deliveryTime" FROM ctr_orders WHERE id = $1`,
      [body.order?.id ?? 0]
    );
    check('วันจัดส่งถูกบันทึกแยกจากวันงาน',
      saved && String(saved.deliveryDate).includes('Dec 19') && String(saved.eventDate).includes('Dec 20'),
      `งาน ${saved?.eventDate} · ส่ง ${saved?.deliveryDate}`);
    check('เวลาจัดส่งถูกบันทึก', String(saved?.deliveryTime ?? '').startsWith('07:30'), String(saved?.deliveryTime));

    // ไม่ระบุวันส่ง = ถือว่าส่งวันเดียวกับวันงาน ไม่ใช่ปล่อยว่างจนปฏิทินไม่เห็น
    const noDelivery = await api('/api/catering/orders', {
      method: 'POST',
      body: JSON.stringify({
        customerId: customer.id,
        eventDate,
        eventDescription: 'ทดสอบไม่ระบุวันส่ง',
        items: [{ itemName: 'ชุดทดสอบ', quantity: 1, unitLabel: 'ชุด', unitPrice: 50 }],
      }),
    });
    const noDeliveryBody = await noDelivery.json();
    if (noDeliveryBody.order?.id) created.push(noDeliveryBody.order.id);
    const { rows: [fallback] } = await db.query(
      `SELECT "deliveryDate" FROM ctr_orders WHERE id = $1`, [noDeliveryBody.order?.id ?? 0]
    );
    check('ไม่ระบุวันส่ง = ใช้วันงานแทน', String(fallback?.deliveryDate ?? '').includes('Dec 20'),
      String(fallback?.deliveryDate));
  }

  // ---- 3. ขั้นรับมัดจำถูกตัดออก ---------------------------------------------------
  console.log('\n3) ขั้น "รับมัดจำแล้ว" ถูกตัดออก');
  const { rows: routes } = await db.query(
    `SELECT count(*)::int AS n FROM ctr_order_status_transitions t
       JOIN ctr_order_statuses f ON f.id = t."fromStatusId"
       JOIN ctr_order_statuses tt ON tt.id = t."toStatusId"
      WHERE f.code = 'deposit_paid' OR tt.code = 'deposit_paid'`
  );
  check('ไม่มีเส้นทางเข้า-ออกขั้นรับมัดจำแล้ว', routes[0].n === 0, `เหลือ ${routes[0].n} เส้นทาง`);

  const { rows: [direct] } = await db.query(
    `SELECT count(*)::int AS n FROM ctr_order_status_transitions t
       JOIN ctr_order_statuses f ON f.id = t."fromStatusId"
       JOIN ctr_order_statuses tt ON tt.id = t."toStatusId"
      WHERE f.code = 'quoted' AND tt.code = 'pre_prep'`
  );
  check('ไปจากรออนุมัติเข้าเตรียมของได้โดยตรง', direct.n > 0, `${direct.n} เส้นทาง`);

  const { rows: [stuck] } = await db.query(
    `SELECT count(*)::int AS n FROM ctr_orders o JOIN ctr_order_statuses s ON s.id = o."currentStatusId"
      WHERE s.code = 'deposit_paid' AND o."deletedAt" IS NULL`
  );
  check('ไม่มีออเดอร์ค้างอยู่ขั้นนั้น', stuck.n === 0, `${stuck.n} ออเดอร์`);

  // ประวัติเก่ายังต้องอ่านออก — ห้ามลบแถวสถานะทิ้ง
  const { rows: [kept] } = await db.query(
    `SELECT count(*)::int AS n FROM ctr_order_statuses WHERE code = 'deposit_paid'`
  );
  check('แถวสถานะยังอยู่ให้ประวัติเก่าอ่านได้', kept.n > 0);

  const workflow = read('lib/catering-workflow.js');
  check('ไฟล์ตั้งต้นไม่สร้างขั้นนี้ขึ้นมาใหม่', !workflow.includes('deposit_paid'));

  // ---- 4. หน้าจอ -----------------------------------------------------------------
  console.log('\n4) หน้าจอ');
  const workspace = read('app/(app)/catering/CateringWorkspace.js');
  check('เลือกใบเสนอราคาแล้วส่งต่อให้ฟอร์ม ไม่สร้างทันที', /onPicked/.test(workspace));
  check('ฟอร์มรับใบเสนอราคาเข้ามาได้', /quotation=\{creating\?\.quotation/.test(workspace));
  check('มีแท็บปฏิทินจัดส่ง', /ปฏิทินจัดส่ง/.test(workspace) && /<DeliveryCalendar/.test(workspace));

  const dialog = read('app/(app)/catering/NewOrderDialog.js');
  check('ฟอร์มมีช่องวันจัดส่ง', /htmlFor="no-delivery"/.test(dialog));
  check('ฟอร์มส่งวันจัดส่งไปด้วย', /deliveryDate: form\.deliveryDate/.test(dialog));
  // รายการจากใบเสนอราคาต้องยังเลือกเมนูทับได้ ไม่ใช่ล็อกไว้
  check('ยกรายการจากใบเสนอราคามาตั้งต้น', /quotation\?\.items\?\.length/.test(dialog));
  check('ยังเลือกเมนูจากทะเบียนได้', /addFromMenu/.test(dialog));

  const calendar = read('app/(app)/catering/DeliveryCalendar.js');
  check('ปฏิทินอ่านวันจัดส่งก่อน แล้วค่อยถอยไปวันงาน', /deliveryDate \?\? order\.eventDate|deliveryDate \?\? o\.eventDate/.test(calendar));
  check('ปฏิทินกดเปิดออเดอร์ได้', /onOpenOrder\?\.\(order\.id\)/.test(calendar));

  // ---- 5. ปฏิทินเห็นงานจริง --------------------------------------------------------
  console.log('\n5) ปฏิทินเห็นงานจริง');
  const list = await api('/api/catering/orders?all=1');
  const listBody = await list.json();
  check('รายการออเดอร์ส่งวันจัดส่งมาด้วย',
    (listBody.orders ?? []).some((o) => o.deliveryDate),
    'ไม่มีออเดอร์ไหนมี deliveryDate');

  const page = await fetch(`${BASE}/catering`, { headers: { cookie: session.cookie } });
  check('หน้าหม้อโปรดเปิดได้', page.status === 200, `HTTP ${page.status}`);
} finally {
  // created เก็บทั้ง id ออเดอร์ (ตัวเลข) และลูกค้าที่สร้างเอง ({ customerId })
  for (const entry of created) {
    if (typeof entry === 'object' && entry.customerId) continue;
    await db.query(`DELETE FROM ctr_order_status_history WHERE "orderId" = $1`, [entry]);
    await db.query(`DELETE FROM ctr_order_items WHERE "orderId" = $1`, [entry]);
    await db.query(`DELETE FROM ctr_orders WHERE id = $1`, [entry]);
  }
  // ลบลูกค้าทีหลัง เพราะออเดอร์ที่เพิ่งลบอ้างถึงอยู่
  for (const entry of created) {
    if (typeof entry === 'object' && entry.customerId) {
      await db.query(`DELETE FROM ctr_customers WHERE id = $1`, [entry.customerId]);
    }
  }
  await db.end();
  await session.cleanup();
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
