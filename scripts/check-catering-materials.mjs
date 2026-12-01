/**
 * ตรวจการเพิ่มวัตถุดิบเข้าคลังหม้อโปรด
 *   node scripts/check-catering-materials.mjs
 *
 * เดิมคลังทำได้แค่รับเข้า–เบิกออกกับรายการที่ยกมาจากระบบเดิม ซื้อของใหม่ที่ยังไม่เคย
 * มีในระบบจึงบันทึกไม่ได้เลย ต้องไปเพิ่มในฐานข้อมูลเอง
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

const session = await loginAsTestOwner(BASE, { prefix: 'ctrmat' });
const db = openDb();
await db.connect();
const created = [];

const api = (path, init = {}) =>
  fetch(`${BASE}${path}`, {
    ...init,
    headers: { cookie: session.cookie, 'content-type': 'application/json', ...(init.headers ?? {}) },
  });

try {
  // ---- 1. หน้าจอมีทางเพิ่ม -----------------------------------------------------
  console.log('\n1) หน้าคลังมีปุ่มเพิ่มวัตถุดิบ');
  const panel = readFileSync(join(ROOT, 'app/(app)/catering/InventoryPanel.js'), 'utf8');
  check('มีปุ่มเพิ่มวัตถุดิบ', /เพิ่มวัตถุดิบ/.test(panel));
  check('ปุ่มขึ้นเฉพาะคนที่มีสิทธิ์จัดการ', /canManage \? \(\s*<button[\s\S]{0,120}setAdding/.test(panel));
  check('มีกล่องกรอกข้อมูล', /function MaterialDialog/.test(panel));
  // ต้องจำกัดความสูง ไม่งั้นบนมือถือปุ่มบันทึกจะอยู่นอกจอ
  check('กล่องไม่ล้นจอมือถือ', /max-h-\[90dvh\][\s\S]{0,40}overflow-y-auto/.test(panel));

  // ---- 2. เพิ่มได้จริง ----------------------------------------------------------
  console.log('\n2) เพิ่มวัตถุดิบผ่าน API');
  const before = await api('/api/catering/inventory?perPage=5');
  const beforeBody = await before.json();
  check('อ่านคลังได้', before.ok, `HTTP ${before.status}`);
  check('ส่งรายชื่อหมวดหมู่มาให้เลือกด้วย', Array.isArray(beforeBody.categories),
    JSON.stringify(beforeBody.categories)?.slice(0, 60));
  const totalBefore = beforeBody.summary?.total ?? 0;

  const stamp = Date.now().toString().slice(-6);
  const NAME = `วัตถุดิบทดสอบ ${stamp}`;
  const res = await api('/api/catering/materials', {
    method: 'POST',
    body: JSON.stringify({ name: NAME, baseUnit: 'kg', reorderPoint: 5, reorderQuantity: 20 }),
  });
  const body = await res.json();
  check('เพิ่มวัตถุดิบได้', res.status === 201, `HTTP ${res.status} ${JSON.stringify(body).slice(0, 120)}`);
  if (body.material?.id) created.push(body.material.id);

  check('ได้ชื่อกลับมาถูกต้อง', body.material?.name === NAME, body.material?.name);
  // เว้นรหัสไว้แล้วระบบต้องตั้งให้ ไม่ใช่ปล่อยว่างจนไปชนกันทีหลัง
  check('ระบบตั้งรหัสให้เอง', /^MAT-\d{4}$/.test(body.material?.sku ?? ''), body.material?.sku);
  check('ผูกกับบริษัทที่ล็อกอินอยู่', body.material?.companyId === session.companyId);
  check('เริ่มต้นสต๊อกเป็นศูนย์', Number(body.material?.totalStock) === 0, String(body.material?.totalStock));

  const after = await api('/api/catering/inventory?perPage=5');
  const afterBody = await after.json();
  check('จำนวนวัตถุดิบเพิ่มขึ้น 1', (afterBody.summary?.total ?? 0) === totalBefore + 1,
    `${totalBefore} -> ${afterBody.summary?.total}`);

  // ---- 3. รับของเข้าคลังต่อได้ทันที ---------------------------------------------
  console.log('\n3) รับของใหม่เข้าคลังได้ทันที');
  // ของสดต้องระบุวันหมดอายุตอนรับเข้า — เป็นกติกาของระบบ ไม่ใช่ข้อผิดพลาด
  const expiry = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const receive = await api('/api/catering/inventory', {
    method: 'POST',
    body: JSON.stringify({
      action: 'receive',
      materialId: body.material.id,
      quantity: 10,
      unitCost: 55.5,
      receivedDate: new Date().toISOString().slice(0, 10),
      expiryDate: expiry,
    }),
  });
  const receiveBody = await receive.json();
  check('รับเข้าได้', receive.ok, `HTTP ${receive.status} ${JSON.stringify(receiveBody).slice(0, 120)}`);

  // ของสดที่ไม่ใส่วันหมดอายุต้องถูกปฏิเสธ — เป็นด่านที่กันของหมดอายุหลุดเข้าครัว
  const noExpiry = await api('/api/catering/inventory', {
    method: 'POST',
    body: JSON.stringify({
      action: 'receive',
      materialId: body.material.id,
      quantity: 1,
      unitCost: 10,
      receivedDate: new Date().toISOString().slice(0, 10),
    }),
  });
  check('ของสดไม่ใส่วันหมดอายุ ไม่ผ่าน', noExpiry.status === 400, `HTTP ${noExpiry.status}`);

  const { rows: [stock] } = await db.query(
    `SELECT "totalStock", "totalStockValue" FROM ctr_materials WHERE id = $1`, [body.material.id]
  );
  check('สต๊อกเดินตามที่รับเข้า', Number(stock?.totalStock) === 10, String(stock?.totalStock));
  check('มูลค่าคงคลังคิดถูก', Number(stock?.totalStockValue) === 555, String(stock?.totalStockValue));

  // ---- 4. ตรวจข้อมูลก่อนบันทึก --------------------------------------------------
  console.log('\n4) การตรวจข้อมูลก่อนบันทึก');
  const noName = await api('/api/catering/materials', {
    method: 'POST',
    body: JSON.stringify({ name: '   ', baseUnit: 'kg' }),
  });
  check('ไม่กรอกชื่อ ไม่ผ่าน', noName.status === 400, `HTTP ${noName.status}`);

  const badUnit = await api('/api/catering/materials', {
    method: 'POST',
    body: JSON.stringify({ name: 'หน่วยมั่ว', baseUnit: 'ถัง' }),
  });
  check('หน่วยนับนอกรายการ ไม่ผ่าน', badUnit.status === 400, `HTTP ${badUnit.status}`);

  const negative = await api('/api/catering/materials', {
    method: 'POST',
    body: JSON.stringify({ name: `ติดลบ ${stamp}`, baseUnit: 'kg', reorderPoint: -5 }),
  });
  check('จุดสั่งซื้อติดลบ ไม่ผ่าน', negative.status === 400, `HTTP ${negative.status}`);

  // รหัสซ้ำต้องบอกให้ชัดว่าให้เว้นว่าง ไม่ใช่ปล่อย error ของฐานข้อมูลออกไป
  const duplicate = await api('/api/catering/materials', {
    method: 'POST',
    body: JSON.stringify({ name: `ซ้ำ ${stamp}`, baseUnit: 'kg', sku: body.material.sku }),
  });
  const dupBody = await duplicate.json();
  check('รหัสซ้ำถูกปฏิเสธพร้อมบอกวิธีแก้', duplicate.status === 409 && /เว้นช่องรหัส/.test(dupBody.error ?? ''),
    `HTTP ${duplicate.status} ${dupBody.error ?? ''}`);

  const badCategory = await api('/api/catering/materials', {
    method: 'POST',
    body: JSON.stringify({ name: `หมวดมั่ว ${stamp}`, baseUnit: 'kg', categoryId: 999999 }),
  });
  check('หมวดหมู่ที่ไม่มีอยู่ ไม่ผ่าน', badCategory.status === 400, `HTTP ${badCategory.status}`);

  // ---- 5. แก้ไขและปิดการใช้งาน ---------------------------------------------------
  console.log('\n5) แก้ไขและปิดการใช้งาน');
  const patch = await api('/api/catering/materials', {
    method: 'PATCH',
    body: JSON.stringify({ id: body.material.id, name: `${NAME} (แก้แล้ว)`, reorderPoint: 8 }),
  });
  const patchBody = await patch.json();
  check('แก้ชื่อได้', patch.ok && patchBody.material?.name === `${NAME} (แก้แล้ว)`,
    `HTTP ${patch.status} ${patchBody.material?.name ?? ''}`);
  check('แก้จุดสั่งซื้อได้', Number(patchBody.material?.reorderPoint) === 8, String(patchBody.material?.reorderPoint));

  const off = await api('/api/catering/materials', {
    method: 'PATCH',
    body: JSON.stringify({ id: body.material.id, isActive: false }),
  });
  check('ปิดการใช้งานได้', off.ok && (await off.json()).material?.isActive === false);
  // ปิดแล้วต้องยังอยู่ในฐานข้อมูล ไม่ใช่ถูกลบ — ต้นทุนของออเดอร์เก่ายังอ้างถึงอยู่
  const { rows: [still] } = await db.query(`SELECT id FROM ctr_materials WHERE id = $1`, [body.material.id]);
  check('ปิดแล้วข้อมูลยังอยู่ ไม่ได้ถูกลบ', Boolean(still));

  // ---- 6. สิทธิ์ ------------------------------------------------------------------
  console.log('\n6) สิทธิ์');
  const anon = await fetch(`${BASE}/api/catering/materials`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'ไม่ได้ล็อกอิน', baseUnit: 'kg' }),
  });
  check('ไม่ได้เข้าสู่ระบบ เพิ่มไม่ได้', anon.status === 401 || anon.status === 403, `HTTP ${anon.status}`);
} finally {
  // เก็บกวาด — ลบล็อตและการเคลื่อนไหวก่อน ไม่งั้นติด foreign key
  for (const id of created) {
    await db.query(
      `DELETE FROM ctr_stock_movements WHERE "lotId" IN (SELECT id FROM ctr_inventory_lots WHERE "materialId" = $1)`,
      [id]
    );
    await db.query(`DELETE FROM ctr_inventory_lots WHERE "materialId" = $1`, [id]);
    await db.query(`DELETE FROM ctr_materials WHERE id = $1`, [id]);
  }
  await db.query(`DELETE FROM ctr_materials WHERE name LIKE 'วัตถุดิบทดสอบ %' OR name LIKE 'ซ้ำ %' OR name LIKE 'ติดลบ %' OR name LIKE 'หมวดมั่ว %'`);
  await db.end();
  await session.cleanup();
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
