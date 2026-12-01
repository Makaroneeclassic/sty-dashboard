/**
 * ตรวจคลังสินค้า (ประเภทรายการ · ตัวกรอง · เลือกรายการจากตาราง) และการลบสถานที่
 *   node scripts/check-inventory-venue.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';
import { ITEM_TYPES } from '../lib/inventory.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const cookie = await login(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
if (!cookie) { console.error('เข้าสู่ระบบไม่สำเร็จ'); process.exit(1); }
const api = (p, i = {}) => fetch(`${BASE}${p}`, { ...i, headers: { cookie, ...(i.headers ?? {}) } });
const send = (method) => (p, body) =>
  api(p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const post = send('POST');
const del = send('DELETE');

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const cleanup = { items: [], venues: [], bookings: [] };

// ---- 1. ประเภทรายการในคลัง ------------------------------------------------------
console.log('\n1) ประเภทรายการในคลัง');
check('มีประเภท "ทรัพย์สินของบริษัท"', ITEM_TYPES.asset?.label === 'ทรัพย์สินของบริษัท');

const assetRes = await post('/api/inventory', {
  sku: `AST-${stamp}`,
  name: `กล้องทดสอบ ${stamp}`,
  unit: 'ตัว',
  itemType: 'asset',
  category: 'อุปกรณ์ถ่ายทำ',
  reorderPoint: 0,
});
const assetData = await assetRes.json();
check('เพิ่มรายการแบบทรัพย์สินได้', assetRes.status === 201, JSON.stringify(assetData).slice(0, 160));
if (assetData.item?.id) cleanup.items.push(assetData.item.id);
check('บันทึกประเภทเป็น asset', assetData.item?.itemType === 'asset', assetData.item?.itemType);

const supplyRes = await post('/api/inventory', {
  sku: `SUP-${stamp}`,
  name: `กระดาษทดสอบ ${stamp}`,
  unit: 'รีม',
  reorderPoint: 5,
});
const supplyData = await supplyRes.json();
if (supplyData.item?.id) cleanup.items.push(supplyData.item.id);
check('ไม่ระบุประเภท = วัสดุสิ้นเปลือง', supplyData.item?.itemType === 'supply', supplyData.item?.itemType);

const badType = await post('/api/inventory', {
  sku: `BAD-${stamp}`,
  name: 'ประเภทมั่ว',
  itemType: 'ไม่มีจริง',
});
const badData = await badType.json();
if (badData.item?.id) cleanup.items.push(badData.item.id);
check('ประเภทที่ไม่รู้จักถูกดันกลับเป็นค่าเริ่มต้น', badData.item?.itemType === 'supply', badData.item?.itemType);

// ---- 2. หน้าเว็บ ----------------------------------------------------------------
console.log('\n2) หน้าคลังสินค้า');
const page = await (await api('/inventory')).text();
check('มีตัวกรองประเภทให้เลือก', page.includes('ทรัพย์สินของบริษัท') && page.includes('วัสดุสิ้นเปลือง'));
check('มีช่องค้นหา', page.includes('ค้นหา SKU'));
check('ไม่มีเมนู select เลือกรายการแบบเดิมแล้ว', !page.includes('เลือกรายการเพื่อบันทึกของเข้า–ออก'));
check('บอกวิธีเลือกรายการจากตาราง', page.includes('กดที่แถวเพื่อบันทึกของเข้า–ออก'));
check('รายการที่เพิ่งเพิ่มขึ้นในตาราง', page.includes(`กล้องทดสอบ ${stamp}`));

const { rows: companies } = await db.query(`SELECT id, code FROM companies WHERE "isActive" ORDER BY code`);
check('มีช่องเลือกบริษัท', companies.length < 2 || page.includes('ทุกบริษัท'));
for (const c of companies) {
  const res = await api(`/inventory?company=${c.id}`);
  check(`กรองบริษัท ${c.code} แล้วหน้ายังขึ้นปกติ`, res.status === 200, `HTTP ${res.status}`);
}
/**
 * บริษัทอื่นคือ "บริษัทที่ไม่ใช่เจ้าของรายการทดสอบ" — ดูจาก companyId ของรายการจริง
 *
 * เดิมเขียนไว้ว่า code !== 'RUSTY' ซึ่งพังทันทีที่ผู้ใช้แก้รหัสบริษัทจากหน้าตั้งค่า
 * เพราะจะได้บริษัทเจ้าของรายการกลับมาเอง แล้วเห็นของตัวเองจนขึ้นว่าไม่ผ่าน
 */
const { rows: [owned] } = await db.query(
  `SELECT "companyId" FROM inventory_items WHERE id = $1`, [assetData.item.id]
);
const other = companies.find((c) => c.id !== owned?.companyId);
if (other) {
  const html = await (await api(`/inventory?company=${other.id}`)).text();
  check('กรองบริษัทอื่นแล้วไม่เห็นของบริษัทแรก', !html.includes(`กล้องทดสอบ ${stamp}`));
}

// ---- 2b. แก้ไขรายการในคลัง --------------------------------------------------------
console.log('\n2b) แก้ไขรายการในคลัง');
const patch = send('PATCH');
const editId = assetData.item.id;

const edited = await patch(`/api/inventory/${editId}`, {
  name: `กล้องแก้ชื่อ ${stamp}`,
  itemType: 'part',
  unit: 'เครื่อง',
  category: 'อะไหล่กล้อง',
  reorderPoint: 2,
  unitCost: 45000,
  location: 'ชั้น 3 ตู้ B',
});
const editedData = await edited.json();
check('แก้ไขรายการได้', edited.status === 200, JSON.stringify(editedData).slice(0, 160));
check('ชื่อเปลี่ยนตามที่แก้', editedData.item?.name === `กล้องแก้ชื่อ ${stamp}`);
check('ประเภทเปลี่ยนได้', editedData.item?.itemType === 'part');
check('หน่วยนับเปลี่ยนได้', editedData.item?.unit === 'เครื่อง');
check('หมวดเปลี่ยนได้', editedData.item?.category === 'อะไหล่กล้อง');
check('จุดสั่งซื้อเปลี่ยนได้', Number(editedData.item?.reorderPoint) === 2);
check('ต้นทุนต่อหน่วยเปลี่ยนได้', Number(editedData.item?.unitCost) === 45000);
check('ที่เก็บเปลี่ยนได้', editedData.item?.location === 'ชั้น 3 ตู้ B');

const badName = await patch(`/api/inventory/${editId}`, { name: '   ' });
check('ชื่อว่าง ถูกปฏิเสธ', badName.status === 400, `HTTP ${badName.status}`);

const badEditType = await patch(`/api/inventory/${editId}`, { itemType: 'ไม่มีจริง' });
check('ประเภทที่ไม่รู้จัก ถูกปฏิเสธ', badEditType.status === 400, `HTTP ${badEditType.status}`);

const badCost = await patch(`/api/inventory/${editId}`, { unitCost: -5 });
check('ต้นทุนติดลบ ถูกปฏิเสธ', badCost.status === 400, `HTTP ${badCost.status}`);

const dupSku = await patch(`/api/inventory/${editId}`, { sku: `SUP-${stamp}` });
check('SKU ซ้ำกับรายการอื่น ถูกปฏิเสธ', dupSku.status === 409, `HTTP ${dupSku.status}`);

// ยอดคงเหลือต้องแก้จากที่นี่ไม่ได้ — ต้องผ่านการเคลื่อนไหวเท่านั้น
const beforeQty = Number((await db.query(`SELECT quantity FROM inventory_items WHERE id = $1`, [editId])).rows[0].quantity);
await patch(`/api/inventory/${editId}`, { quantity: 999 });
const afterQty = Number((await db.query(`SELECT quantity FROM inventory_items WHERE id = $1`, [editId])).rows[0].quantity);
check('แก้ยอดคงเหลือผ่านหน้าแก้ไขไม่ได้', beforeQty === afterQty, `${beforeQty} → ${afterQty}`);

const invPage = await (await api('/inventory')).text();
check('ตารางมีปุ่มแก้ไขรายบรรทัด', invPage.includes('แก้ไข ') || invPage.includes('aria-label="แก้ไข'));

// ลบรายการที่ไม่เคยมีการเคลื่อนไหว
const throwaway = await (await post('/api/inventory', { sku: `DEL-${stamp}`, name: `ลบทิ้ง ${stamp}` })).json();
const delItem = await del(`/api/inventory/${throwaway.item.id}`);
const delItemData = await delItem.json();
check('ลบรายการที่ไม่เคยเคลื่อนไหวได้', delItem.status === 200 && delItemData.deleted === true, JSON.stringify(delItemData).slice(0, 160));
const { rows: goneItem } = await db.query(`SELECT id FROM inventory_items WHERE id = $1`, [throwaway.item.id]);
check('หายจากฐานข้อมูลจริง', goneItem.length === 0);

// รายการที่เคยมีการเคลื่อนไหวต้องถูกปิดใช้งานแทน
await post(`/api/inventory/${editId}/movements`, { movement: 'receive', quantity: 1, unitCost: 1000 });
const softDel = await del(`/api/inventory/${editId}`);
const softDelData = await softDel.json();
check('รายการที่เคยเคลื่อนไหว ถูกปิดใช้งานแทนการลบ', softDel.status === 200 && softDelData.deleted === false, JSON.stringify(softDelData).slice(0, 200));
const { rows: [stillItem] } = await db.query(`SELECT "isActive" FROM inventory_items WHERE id = $1`, [editId]);
check('ข้อมูลยังอยู่แต่ปิดใช้งาน', stillItem?.isActive === false);

// ---- 3. ลบสถานที่ ---------------------------------------------------------------
console.log('\n3) ลบสถานที่ให้เช่า');
const v1 = await (await post('/api/venue', { kind: 'venue', name: `ที่ทดสอบลบ ${stamp}` })).json();
if (v1.venue?.id) cleanup.venues.push(v1.venue.id);
const delRes = await del(`/api/venue/${v1.venue.id}`);
const delData = await delRes.json();
check('ลบสถานที่ที่ยังไม่มีการจองได้', delRes.status === 200 && delData.deleted === true, JSON.stringify(delData).slice(0, 160));
const { rows: gone } = await db.query(`SELECT id FROM venues WHERE id = $1`, [v1.venue.id]);
check('หายจากฐานข้อมูลจริง', gone.length === 0);

const v2 = await (await post('/api/venue', { kind: 'venue', name: `ที่มีงานแล้ว ${stamp}` })).json();
if (v2.venue?.id) cleanup.venues.push(v2.venue.id);
const day = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const booking = await (await post('/api/venue', {
  kind: 'booking',
  venueId: v2.venue.id,
  customerName: 'ลูกค้าทดสอบ',
  startAt: `${day}T10:00`,
  endAt: `${day}T12:00`,
})).json();
if (booking.booking?.id) cleanup.bookings.push(booking.booking.id);

const del2 = await del(`/api/venue/${v2.venue.id}`);
const del2Data = await del2.json();
check('ที่เคยมีการจองถูกปิดใช้งานแทนการลบ', del2.status === 200 && del2Data.deleted === false, JSON.stringify(del2Data).slice(0, 200));
const { rows: [still] } = await db.query(`SELECT "isActive" FROM venues WHERE id = $1`, [v2.venue.id]);
check('ข้อมูลยังอยู่แต่ปิดใช้งาน', still?.isActive === false);
const { rows: keptBooking } = await db.query(`SELECT id FROM venue_bookings WHERE id = $1`, [booking.booking?.id ?? null]);
check('ประวัติการจองไม่หายไปด้วย', keptBooking.length === 1);

const venuePage = await (await api('/venue')).text();
check('หน้าเว็บมีปุ่มลบ', venuePage.includes('ลบ'));
// ชื่อยังโผล่ในตาราง "การจองล่าสุด" ได้ (และควรโผล่ — งานเก่ายังต้องรู้ว่าจัดที่ไหน)
// ที่ต้องหายคือรายการสถานที่ที่ยังเปิดใช้งาน
const list = await (await api('/api/venue')).json();
check(
  'สถานที่ที่ปิดใช้งานแล้วไม่อยู่ในรายการที่เลือกจองได้',
  !(list.venues ?? []).some((v) => v.id === v2.venue.id),
  (list.venues ?? []).map((v) => v.name).join(' · ')
);

const notFound = await del('/api/venue/00000000-0000-4000-8000-000000000000');
check('ลบสถานที่ที่ไม่มีอยู่ ตอบ 404', notFound.status === 404, `HTTP ${notFound.status}`);

// ---- เก็บกวาด --------------------------------------------------------------------
if (cleanup.bookings.length) await db.query(`DELETE FROM venue_bookings WHERE id = ANY($1::uuid[])`, [cleanup.bookings]);
if (cleanup.venues.length) await db.query(`DELETE FROM venues WHERE id = ANY($1::uuid[])`, [cleanup.venues]);
if (cleanup.items.length) {
  await db.query(`DELETE FROM stock_movements WHERE "itemId" = ANY($1::uuid[])`, [cleanup.items]);
  await db.query(`DELETE FROM inventory_items WHERE id = ANY($1::uuid[])`, [cleanup.items]);
}
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
