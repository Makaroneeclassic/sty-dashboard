/**
 * ตรวจสายธุรกิจของใบเสนอราคา — วิเคราะห์อัตโนมัติ · แก้ทีหลังได้ · กรองตอนเปิดงาน
 *   node scripts/check-business-line.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';
import { detectBusinessLine, BUSINESS_LINES, MODULE_TO_LINE, labelOfLine } from '../lib/business-line.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

// ---- 1. ตัวเดา (ไม่แตะฐานข้อมูล) --------------------------------------------------
console.log('\n1) วิเคราะห์สายธุรกิจจากรายการในใบ');
check('มีครบ 4 สายธุรกิจ', Object.keys(BUSINESS_LINES).length === 4);

const cases = [
  ['van', { items: [{ name: 'รับ-ส่งสนามบินสุวรรณภูมิ', unitLabel: 'เที่ยว' }], notes: 'ลูกค้ามีเด็กต้องคาร์ซีท' }],
  ['van', { items: [{ name: 'เช่ารถตู้พร้อมคนขับ 2 วัน' }] }],
  ['catering', { items: [{ name: 'ชุดอาหารปิ่นโต 50 ชุด' }, { name: 'ค่าจัดส่ง' }] }],
  ['catering', { items: [{ name: 'บุฟเฟ่ต์จัดเลี้ยง 100 ที่' }] }],
  ['venue', { items: [{ name: 'ค่าเช่าสถานที่จัดงาน ห้องจัดเลี้ยงชั้น 2' }] }],
  ['venue', { items: [{ name: 'เช่าสตูดิโอสำหรับกองถ่าย 1 วัน' }] }],
  ['agency', { items: [{ name: 'ยิงแอด Facebook 1 เดือน' }, { name: 'ทำคอนเทนต์ 8 ชิ้น' }] }],
  ['agency', { items: [{ name: 'ถ่ายวิดีโอรีวิวสินค้า + ตัดต่อ' }] }],
];
for (const [expected, doc] of cases) {
  const result = detectBusinessLine(doc);
  check(
    `${doc.items[0].name.slice(0, 28)}… → ${BUSINESS_LINES[expected].short}`,
    result.line === expected,
    `ได้ ${result.line} (${JSON.stringify(result.scores)})`
  );
}

check('งานที่ไม่มีคำใบ้เลย ตอบ null', detectBusinessLine({ items: [{ name: 'ค่าบริการ' }] }).line === null);
check(
  'ใบที่พูดถึงหลายสาย ไม่ตัดสินแทนคน',
  detectBusinessLine({ items: [{ name: 'เช่าสถานที่พร้อมอาหารจัดเลี้ยง' }] }).confident === false
);
check('แมปโมดูล → สายธุรกิจครบ', MODULE_TO_LINE.van === 'van' && MODULE_TO_LINE.project === 'agency');
check('ป้ายชื่อของสายที่ไม่รู้จัก อ่านออก', labelOfLine(null) === 'ยังไม่ระบุธุรกิจ');

// ---- 2. ยิงจริง -------------------------------------------------------------------
console.log('\n2) สร้างเอกสารแล้วเดาให้อัตโนมัติ');
const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const owner = await login(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
if (!owner) { console.error('เข้าสู่ระบบไม่สำเร็จ'); process.exit(1); }
const api = (p, i = {}) => fetch(`${BASE}${p}`, { ...i, headers: { cookie: owner, ...(i.headers ?? {}) } });
const send = (method) => (p, body) =>
  api(p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const post = send('POST');
const patch = send('PATCH');

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();
const { rows: [me] } = await db.query(`SELECT "companyId" FROM users WHERE email = '${TEST_OWNER.email}'`);

const stamp = Date.now().toString().slice(-6);
const made = [];

async function makeQuotation({ name, businessLine, confirm = true }) {
  const res = await post('/api/sales', {
    docType: 'quotation',
    status: 'draft',
    companyId: me.companyId,
    customerName: `ลูกค้าทดสอบ ${stamp}`,
    issueDate: new Date().toISOString().slice(0, 10),
    items: [{ name, quantity: 1, unitLabel: 'งาน', unitPrice: 12000 }],
    vatMode: 'none',
    vatRate: 0,
    ...(businessLine === undefined ? {} : { businessLine }),
  });
  const data = await res.json();
  if (!data.document?.id) throw new Error(JSON.stringify(data).slice(0, 200));
  made.push(data.document.id);
  if (confirm) await db.query(`UPDATE sales_documents SET status = 'accepted' WHERE id = $1`, [data.document.id]);
  return data.document;
}

const vanDoc = await makeQuotation({ name: 'รับ-ส่งสนามบินสุวรรณภูมิ พร้อมคนขับ' });
check('เดาสายให้ตอนสร้างเอกสาร', vanDoc.businessLine === 'van', vanDoc.businessLine);

const vagueDoc = await makeQuotation({ name: 'ค่าบริการตามตกลง' });
check('งานที่ดูไม่ออก เว้นว่างไว้ให้คนเลือก', vagueDoc.businessLine === null, vagueDoc.businessLine);

const forced = await makeQuotation({ name: 'ค่าบริการตามตกลง', businessLine: 'catering' });
check('ระบุสายมาเอง ระบบไม่เดาทับ', forced.businessLine === 'catering', forced.businessLine);

// ---- 3. แก้ทีหลังได้ ---------------------------------------------------------------
console.log('\n3) แก้สายธุรกิจหลังสร้างแล้ว');
const changed = await patch(`/api/sales/${vagueDoc.id}`, { action: 'setBusinessLine', businessLine: 'venue' });
const changedData = await changed.json();
check('เปลี่ยนสายธุรกิจได้', changed.ok && changedData.document?.businessLine === 'venue', JSON.stringify(changedData).slice(0, 160));

const cleared = await patch(`/api/sales/${vagueDoc.id}`, { action: 'setBusinessLine', businessLine: null });
check('ล้างกลับเป็นยังไม่ระบุได้', (await cleared.json()).document?.businessLine === null);

const badLine = await patch(`/api/sales/${vagueDoc.id}`, { action: 'setBusinessLine', businessLine: 'ไม่มีจริง' });
check('สายธุรกิจที่ไม่รู้จัก ถูกปฏิเสธ', badLine.status === 400, `HTTP ${badLine.status}`);

// ---- 4. กรองตอนเปิดงาน ------------------------------------------------------------
console.log('\n4) รายการเปิดงานเห็นเฉพาะสายของตัวเอง');
const cateringDoc = await makeQuotation({ name: 'ชุดอาหารปิ่นโต 30 ชุด' });
check('ใบอาหารถูกจัดเป็นสายหม้อโปรด', cateringDoc.businessLine === 'catering', cateringDoc.businessLine);

const vanList = await (await api('/api/van/quotations')).json();
const vanIds = (vanList.quotations ?? []).map((q) => q.id);
check('รายการรถตู้เห็นใบรถตู้', vanIds.includes(vanDoc.id));
check('รายการรถตู้ไม่เห็นใบอาหาร', !vanIds.includes(cateringDoc.id));
check('รายการรถตู้ยังเห็นใบที่ยังไม่ระบุสาย', vanIds.includes(vagueDoc.id));

const cateringList = await (await api('/api/catering/quotations')).json();
const cateringIds = (cateringList.quotations ?? []).map((q) => q.id);
check('รายการหม้อโปรดเห็นใบอาหาร', cateringIds.includes(cateringDoc.id));
check('รายการหม้อโปรดไม่เห็นใบรถตู้', !cateringIds.includes(vanDoc.id));

for (const [module, line] of Object.entries(MODULE_TO_LINE)) {
  if (module === 'van' || module === 'catering') continue;
  const list = await (await api(`/api/sales/confirmed?module=${module}`)).json();
  const ids = (list.quotations ?? []).map((q) => q.id);
  check(`รายการ ${module} ไม่เห็นใบของสายอื่น`, !ids.includes(vanDoc.id) && !ids.includes(cateringDoc.id), `line=${line}`);
}

// ---- 5. ฝั่งบันทึกก็กันด้วย ---------------------------------------------------------
console.log('\n5) ฝั่งบันทึกกันการเปิดงานข้ามสาย');
const crossVan = await post('/api/van/trips', {
  customerName: `ข้ามสาย ${stamp}`,
  pickupAt: '2027-05-05T10:00:00',
  returnAt: '2027-05-05T18:00:00',
  quotationId: cateringDoc.id,
});
const crossVanData = await crossVan.json();
check('เปิดงานรถตู้จากใบอาหารไม่ได้', crossVan.status === 400 && crossVanData.error?.includes('หม้อโปรด'), crossVanData.error);

const crossCatering = await post('/api/catering/orders', { quotationId: vanDoc.id });
const crossCateringData = await crossCatering.json();
check('เปิดออเดอร์อาหารจากใบรถตู้ไม่ได้', crossCatering.status === 400 && crossCateringData.error?.includes('รถตู้'), crossCateringData.error);

// ---- 6. ติดป้ายให้เองเมื่อใช้งานจริง -------------------------------------------------
console.log('\n6) ใบที่ยังไม่ระบุสาย ถูกติดป้ายจากการใช้งาน');
const untagged = await makeQuotation({ name: 'ค่าบริการตามตกลง (ไม่ระบุ)' });
check('เริ่มต้นยังไม่ระบุสาย', untagged.businessLine === null);

const trip = await post('/api/van/trips', {
  customerName: `ติดป้ายอัตโนมัติ ${stamp}`,
  pickupAt: '2027-06-06T10:00:00',
  returnAt: '2027-06-06T18:00:00',
  quotationId: untagged.id,
});
const tripData = await trip.json();
check('เปิดงานรถตู้จากใบที่ยังไม่ระบุสายได้', trip.status === 201, JSON.stringify(tripData).slice(0, 160));
if (tripData.trip?.id) {
  await new Promise((r) => setTimeout(r, 400)); // ติดป้ายเป็นงานเบื้องหลัง
  const { rows: [tagged] } = await db.query(`SELECT "businessLine" FROM sales_documents WHERE id = $1`, [untagged.id]);
  check('ใบถูกติดป้ายเป็นสายรถตู้ให้เอง', tagged?.businessLine === 'van', tagged?.businessLine);
  await db.query(`DELETE FROM van_bookings WHERE id = $1`, [tripData.booking.id]);
  await db.query(`DELETE FROM van_trips WHERE id = $1`, [tripData.trip.id]);
}

// ---- 7. หน้าเว็บ ------------------------------------------------------------------
console.log('\n7) หน้าเว็บ');
// แท็บเริ่มต้นคือ "ส่งแล้ว" ซึ่งอาจว่าง — ดูแท็บทั้งหมดเพื่อให้ตารางถูกเรนเดอร์จริง
const listPage = await (await api('/sales/quotations?status=all')).text();
check('ตารางใบเสนอราคามีคอลัมน์ธุรกิจ', listPage.includes('ธุรกิจ') && listPage.includes('ยังไม่ระบุ'), 'ไม่พบคอลัมน์ในตาราง');
const docPage = await (await api(`/sales/${vanDoc.id}`)).text();
check('หน้าเอกสารมีป้ายสายธุรกิจ', docPage.includes('รถตู้'));
check('หน้าเอกสารเปลี่ยนสายธุรกิจได้', docPage.includes('สายธุรกิจ'));
const newPage = await (await api('/sales/new?type=quotation')).text();
check('ฟอร์มสร้างเอกสารมีปุ่มตรวจให้', newPage.includes('ตรวจให้'));

// ---- เก็บกวาด ---------------------------------------------------------------------
if (made.length) {
  await db.query(`DELETE FROM sales_document_items WHERE "documentId" = ANY($1::uuid[])`, [made]);
  await db.query(`DELETE FROM sales_documents WHERE id = ANY($1::uuid[])`, [made]);
}
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
