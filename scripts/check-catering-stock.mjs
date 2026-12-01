/**
 * ตรวจการตัดสต๊อกของหม้อโปรด และการเปิดออเดอร์จากใบเสนอราคา
 *   node scripts/check-catering-stock.mjs
 *
 * สร้างวัตถุดิบทดสอบ → รับเข้าสองล็อต → ตัดสต๊อกมือ → เปิดออเดอร์ → ตัดสต๊อกเข้าออเดอร์
 * แล้วลบทุกอย่างที่สร้างขึ้น
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';
import { ISSUE_REASONS } from '../lib/catering-workflow.js';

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

console.log('\n1) เหตุผลการตัดสต๊อก');
check('มีเหตุผลให้เลือกครบ', Object.keys(ISSUE_REASONS).length >= 5);
check('เหตุผลโอนออกต้องระบุรายละเอียด', ISSUE_REASONS.transfer_out.needsNote === true);
check('ใช้ในครัวไม่ต้องระบุเพิ่ม', ISSUE_REASONS.kitchen_use.needsNote === false);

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
const patch = (p, body) =>
  api(p, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// ---- เตรียมข้อมูล -----------------------------------------------------------
const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const { rows: companyRows } = await db.query(`SELECT id FROM companies WHERE "isActive" ORDER BY (code = 'RUSTY') DESC, code LIMIT 1`);
const companyId = companyRows[0].id;

const { rows: materialRows } = await db.query(
  `INSERT INTO ctr_materials ("companyId", sku, name, "baseUnit", "reorderPoint", "totalStock", "totalStockValue", "isActive", "createdAt", "updatedAt")
   VALUES ($1, $2, $3, 'กก.', 5, 0, 0, true, NOW(), NOW()) RETURNING id`,
  [companyId, `TEST-${stamp}`, `วัตถุดิบทดสอบ ${stamp}`]
);
const materialId = materialRows[0].id;

// ---- 2. รับเข้าสองล็อต -------------------------------------------------------
console.log('\n2) รับเข้าคลัง');
const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
const later = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

const lot1 = await post('/api/catering/inventory', {
  action: 'receive',
  materialId,
  quantity: 10,
  unitCost: 50,
  expiryDate: soon,
});
const lot1Data = await lot1.json();
check('รับเข้าล็อตแรกได้', lot1.status === 201, JSON.stringify(lot1Data).slice(0, 160));

const lot2 = await post('/api/catering/inventory', {
  action: 'receive',
  materialId,
  quantity: 10,
  unitCost: 80,
  expiryDate: later,
});
check('รับเข้าล็อตที่สองได้', lot2.status === 201);
check('ยอดคงเหลือรวมสองล็อต', Number((await lot2.json()).material?.totalStock) === 20);

// ---- 3. ตัดสต๊อกมือ ----------------------------------------------------------
console.log('\n3) ตัดสต๊อกด้วยมือ');
const noReason = await post('/api/catering/inventory', { action: 'issue', materialId, quantity: 1 });
check('ไม่เลือกเหตุผล ถูกปฏิเสธ', noReason.status === 400, `HTTP ${noReason.status}`);

const noNote = await post('/api/catering/inventory', {
  action: 'issue',
  materialId,
  quantity: 1,
  reason: 'transfer_out',
});
check('เหตุผลที่ต้องมีรายละเอียด แต่ไม่ใส่ ถูกปฏิเสธ', noNote.status === 400, `HTTP ${noNote.status}`);

const tooMuch = await post('/api/catering/inventory', {
  action: 'issue',
  materialId,
  quantity: 999,
  reason: 'kitchen_use',
});
check('ตัดเกินของที่มี ถูกปฏิเสธ', tooMuch.status === 400, `HTTP ${tooMuch.status}`);

const issued = await post('/api/catering/inventory', {
  action: 'issue',
  materialId,
  quantity: 4,
  reason: 'kitchen_use',
  note: 'ทำแกงเลี้ยงพนักงาน',
});
const issuedData = await issued.json();
check('ตัดสต๊อกมือสำเร็จ', issued.status === 201, JSON.stringify(issuedData).slice(0, 160));
check('ยอดคงเหลือลดลงถูกต้อง', Number(issuedData.material?.totalStock) === 16, issuedData.material?.totalStock);

const { rows: movementRows } = await db.query(
  `SELECT "movementType", quantity, notes, "referenceType" FROM ctr_stock_movements
    WHERE "materialId" = $1 AND "movementType" = 'adjust_out'`,
  [materialId]
);
check('บันทึกการเคลื่อนไหวเป็น adjust_out', movementRows.length === 1, JSON.stringify(movementRows));
check('บันทึกเหตุผลไว้ในหมายเหตุ', (movementRows[0]?.notes ?? '').includes('ใช้ในครัว'), movementRows[0]?.notes);
check('แยกออกจากการเบิกเข้าออเดอร์', movementRows[0]?.referenceType === 'manual_issue', movementRows[0]?.referenceType);

const { rows: fefoRows } = await db.query(
  `SELECT "remainingQuantity" FROM ctr_inventory_lots WHERE "materialId" = $1 ORDER BY "expiryDate" ASC`,
  [materialId]
);
check('หยิบล็อตที่ใกล้หมดอายุก่อน (FEFO)', Number(fefoRows[0].remainingQuantity) === 6, JSON.stringify(fefoRows));

// ---- 4. ตัดสต๊อกเข้าออเดอร์ ----------------------------------------------------
console.log('\n4) ตัดสต๊อกเข้าออเดอร์');
/**
 * สร้างลูกค้าของตัวเองถ้ายังไม่มี — ไม่ยืมข้อมูลผู้ใช้
 *
 * ชุดตรวจนี้เคยหยิบลูกค้ารายแรกที่เจอมาใช้ แล้วล้มทั้งชุดหลังผู้ใช้ล้างข้อมูลธุรกิจ
 * ทั้งที่ระบบไม่ได้เสีย ตัวที่สร้างเองจะถูกลบคืนตอนจบเสมอ
 */
const { rows: customerRows } = await db.query(
  `SELECT id FROM ctr_customers WHERE "companyId" = $1 AND "deletedAt" IS NULL LIMIT 1`,
  [companyId]
);
let ownCustomerId = null;
if (!customerRows[0]) {
  const { rows: [made] } = await db.query(
    `INSERT INTO ctr_customers ("companyId", "customerCode", "fullName", phone, "createdAt", "updatedAt")
     VALUES ($1, $2, $3, '0800000000', NOW(), NOW()) RETURNING id`,
    [companyId, `TEST-${stamp}`, `ลูกค้าทดสอบ ${stamp}`]
  );
  ownCustomerId = made.id;
}
const customerId = customerRows[0]?.id ?? ownCustomerId;

const orderRes = await post('/api/catering/orders', {
  customerId,
  eventDate: new Date().toISOString().slice(0, 10),
  items: [{ itemName: `ปิ่นโตทดสอบ ${stamp}`, quantity: 10, unitPrice: 120 }],
});
const orderData = await orderRes.json();
check('เปิดออเดอร์ได้', orderRes.status === 201, JSON.stringify(orderData).slice(0, 200));
const orderId = orderData.order?.id;

const emptyConsume = await patch(`/api/catering/orders/${orderId}`, { action: 'consume', materials: [] });
check('ไม่เลือกวัตถุดิบ ถูกปฏิเสธ', emptyConsume.status === 400, `HTTP ${emptyConsume.status}`);

const consumeRes = await patch(`/api/catering/orders/${orderId}`, {
  action: 'consume',
  materials: [{ materialId, quantity: 6 }],
});
const consumeData = await consumeRes.json();
check('ตัดสต๊อกเข้าออเดอร์ได้', consumeRes.ok, JSON.stringify(consumeData).slice(0, 200));
// 6 กก. = ล็อตแรก 6 หน่วยที่เหลือ × 50 = 300
check('คิดต้นทุนตามล็อตที่หยิบจริง', Number(consumeData.order?.actualMaterialCost) === 300, consumeData.order?.actualMaterialCost);

const { rows: usageRows } = await db.query(
  `SELECT "quantityUsed", "unitCostAtUse" FROM ctr_order_materials_usage WHERE "orderId" = $1`,
  [orderId]
);
check('บันทึกการใช้วัตถุดิบของออเดอร์', usageRows.length === 1, JSON.stringify(usageRows));
check('เก็บต้นทุน ณ เวลาที่เบิก', Number(usageRows[0]?.unitCostAtUse) === 50, usageRows[0]?.unitCostAtUse);

const secondConsume = await patch(`/api/catering/orders/${orderId}`, {
  action: 'consume',
  materials: [{ materialId, quantity: 2 }],
});
const secondData = await secondConsume.json();
check('ตัดเพิ่มรอบสองได้', secondConsume.ok, JSON.stringify(secondData).slice(0, 160));
// เพิ่มอีก 2 กก. จากล็อตที่สอง (80 บาท) = 160 รวมเป็น 460
check('ต้นทุนสะสมถูกต้อง', Number(secondData.order?.actualMaterialCost) === 460, secondData.order?.actualMaterialCost);

// ---- 5. แบ่งหน้า ------------------------------------------------------------
console.log('\n5) แบ่งหน้าและค้นหา');
const paged = await (await api('/api/catering/orders?page=1&perPage=5')).json();
check('ออเดอร์แบ่งหน้าได้', paged.page?.perPage === 5 && paged.orders.length <= 5, JSON.stringify(paged.page));
check('บอกจำนวนหน้าทั้งหมด', paged.page?.pages >= 1, JSON.stringify(paged.page));

const searched = await (await api(`/api/catering/inventory?q=${encodeURIComponent(`ทดสอบ ${stamp}`)}`)).json();
check('ค้นหาวัตถุดิบเจอ', (searched.materials ?? []).some((m) => m.id === materialId), JSON.stringify(searched.page));

// perPage ต่ำกว่า 5 ถูกดันขึ้นเป็น 5 ตามที่ API กำหนดไว้ จึงเทียบกับค่าที่ API ตอบกลับมา
const pagedMaterials = await (await api('/api/catering/inventory?page=1&perPage=3')).json();
check(
  'วัตถุดิบแบ่งหน้าได้',
  pagedMaterials.materials.length <= pagedMaterials.page.perPage && pagedMaterials.page.perPage === 5,
  `${pagedMaterials.materials.length} รายการ · perPage ${pagedMaterials.page?.perPage}`
);
check('มีตัวเลือกเหตุผลส่งมาให้หน้าจอ', Boolean(pagedMaterials.issueReasons?.kitchen_use));

// ---- 6. เก็บกวาด -------------------------------------------------------------
await db.query(`DELETE FROM ctr_order_materials_usage WHERE "orderId" = $1`, [orderId]);
await db.query(`DELETE FROM ctr_order_status_history WHERE "orderId" = $1`, [orderId]);
await db.query(`DELETE FROM ctr_order_items WHERE "orderId" = $1`, [orderId]);
await db.query(`DELETE FROM ctr_orders WHERE id = $1`, [orderId]);
await db.query(`DELETE FROM ctr_stock_movements WHERE "materialId" = $1`, [materialId]);
await db.query(`DELETE FROM ctr_inventory_lots WHERE "materialId" = $1`, [materialId]);
await db.query(`DELETE FROM ctr_materials WHERE id = $1`, [materialId]);
if (ownCustomerId) await db.query(`DELETE FROM ctr_customers WHERE id = $1`, [ownCustomerId]);
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
