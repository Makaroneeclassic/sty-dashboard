/**
 * ตรวจการเพิ่มสถานที่ · จองสถานที่จากใบเสนอราคา · เปิดโครงการจากใบเสนอราคา/งานภายใน
 *   node scripts/check-venue-projects.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';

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
const post = (p, body) => api(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();
const { rows: [me] } = await db.query(`SELECT "companyId" FROM users WHERE email = '${TEST_OWNER.email}'`);

const stamp = Date.now().toString().slice(-6);
const cleanup = { venues: [], bookings: [], projects: [], docs: [] };

/**
 * ใบเสนอราคาที่ยืนยันแล้วใบใหม่ ใช้ทดสอบโดยไม่ไปแตะของจริง
 *
 * ต้องระบุสายธุรกิจให้ตรงกับโมดูลที่จะเอาไปเปิดงาน — ระบบกันการเปิดงานข้ามสายไว้
 * (ดู lib/business-line.js) ใบที่เขียนว่า "เช่าสถานที่" จึงเปิดโครงการเอเจนซี่ไม่ได้
 */
async function makeQuotation(amount = 25000, itemName = 'เช่าสถานที่จัดงาน') {
  const res = await post('/api/sales', {
    docType: 'quotation',
    status: 'draft',
    companyId: me.companyId,
    customerName: `ลูกค้าทดสอบ ${stamp}-${cleanup.docs.length + 1}`,
    customerPhone: '0812345678',
    issueDate: new Date().toISOString().slice(0, 10),
    items: [{ name: itemName, quantity: 1, unitLabel: 'งาน', unitPrice: amount }],
    vatMode: 'none',
    vatRate: 0,
    depositPercent: 50,
  });
  const data = await res.json();
  if (!data.document?.id) throw new Error(`สร้างใบเสนอราคาไม่ได้: ${JSON.stringify(data).slice(0, 200)}`);
  await db.query(`UPDATE sales_documents SET status = 'accepted', "acceptedAt" = now() WHERE id = $1`, [data.document.id]);
  cleanup.docs.push(data.document.id);
  return data.document;
}

// ---- 1. เพิ่มสถานที่ ---------------------------------------------------------
console.log('\n1) เพิ่มสถานที่');
const noName = await post('/api/venue', { kind: 'venue', name: '  ' });
check('ไม่กรอกชื่อ ถูกปฏิเสธ', noName.status === 400, `HTTP ${noName.status}`);

const venueRes = await post('/api/venue', {
  kind: 'venue',
  name: `สถานที่ทดสอบ ${stamp}`,
  description: 'ห้องจัดเลี้ยงสำหรับทดสอบระบบ',
  capacity: 50,
  hourlyRate: 1500,
  dailyRate: 9000,
  address: 'กรุงเทพฯ',
});
const venueData = await venueRes.json();
check('เพิ่มสถานที่ได้', venueRes.status === 201, JSON.stringify(venueData).slice(0, 200));
if (venueData.venue?.id) cleanup.venues.push(venueData.venue.id);
check('เก็บความจุและค่าเช่า', Number(venueData.venue?.capacity) === 50 && Number(venueData.venue?.dailyRate) === 9000);

const page = await (await api('/venue')).text();
check('หน้าเว็บมีปุ่มเพิ่มสถานที่', page.includes('เพิ่มสถานที่'));
check('สถานที่ใหม่ขึ้นในหน้าเว็บ', page.includes(`สถานที่ทดสอบ ${stamp}`));

// ---- 2. จองสถานที่จากใบเสนอราคา -------------------------------------------------
console.log('\n2) จองสถานที่จากใบเสนอราคา');
const quotation = await makeQuotation(25000);

const list = await (await api('/api/sales/confirmed?module=venue')).json();
check('ใบที่เพิ่งยืนยันขึ้นในรายการให้เลือก', (list.quotations ?? []).some((q) => q.id === quotation.id));
const { rows: foreign } = await db.query(
  `SELECT id FROM sales_documents WHERE "docType"='quotation' AND "deletedAt" IS NULL AND "companyId" <> $1 LIMIT 1`,
  [me.companyId]
);
check('ไม่มีใบของบริษัทอื่นปนมา', !(list.quotations ?? []).some((q) => q.id === foreign[0]?.id));

const day = new Date(Date.now() + 45 * 86_400_000).toISOString().slice(0, 10);
const bookRes = await post('/api/venue', {
  kind: 'booking',
  venueId: venueData.venue.id,
  quotationId: quotation.id,
  customerName: quotation.customerName,
  startAt: `${day}T10:00`,
  endAt: `${day}T18:00`,
  guestCount: 30,
});
const bookData = await bookRes.json();
check('จองจากใบเสนอราคาได้', bookRes.status === 201, JSON.stringify(bookData).slice(0, 200));
if (bookData.booking?.id) cleanup.bookings.push(bookData.booking.id);
check('ยอดเงินยกมาจากใบเสนอราคา', Number(bookData.booking?.quotedAmount) === 25000, bookData.booking?.quotedAmount);
check('มัดจำยกมาจากใบเสนอราคา', Number(bookData.booking?.depositAmount) === 12500, bookData.booking?.depositAmount);
check('การจองถูกตั้งเป็นยืนยันแล้ว', bookData.booking?.status === 'confirmed', bookData.booking?.status);
check('หมายเหตุอ้างอิงเลขที่ใบเสนอราคา', (bookData.booking?.notes ?? '').includes(quotation.docNumber), bookData.booking?.notes);
check('ผูกกลับไปที่เอกสารขาย', bookData.booking?.salesDocumentId === quotation.id);

const again = await post('/api/venue', {
  kind: 'booking',
  venueId: venueData.venue.id,
  quotationId: quotation.id,
  customerName: 'จองซ้ำ',
  startAt: `${day}T19:00`,
  endAt: `${day}T20:00`,
});
const againData = await again.json();
check('ใบเดิมจองซ้ำไม่ได้', again.status === 400 && againData.error?.includes('ถูกใช้จองไปแล้ว'), againData.error);

const usedList = await (await api('/api/sales/confirmed?module=venue')).json();
check('ใบที่จองแล้วติดธง used', usedList.quotations?.find((q) => q.id === quotation.id)?.used === true);

if (foreign[0]) {
  const cross = await post('/api/venue', {
    kind: 'booking',
    venueId: venueData.venue.id,
    quotationId: foreign[0].id,
    customerName: 'ข้ามบริษัท',
    startAt: `${day}T21:00`,
    endAt: `${day}T22:00`,
  });
  const crossData = await cross.json();
  check('ใบของบริษัทอื่นจองไม่ได้ และบอกเหตุผล', cross.status === 400 && crossData.error?.includes('อีกบริษัท'), crossData.error);
}

const draftDoc = await post('/api/sales', {
  docType: 'quotation', status: 'draft', companyId: me.companyId,
  customerName: `ร่างทดสอบ ${stamp}`, issueDate: new Date().toISOString().slice(0, 10),
  items: [{ name: 'งานทดสอบ', quantity: 1, unitLabel: 'งาน', unitPrice: 100 }], vatMode: 'none', vatRate: 0,
});
const draftData = await draftDoc.json();
if (draftData.document?.id) {
  cleanup.docs.push(draftData.document.id);
  const notConfirmed = await post('/api/venue', {
    kind: 'booking', venueId: venueData.venue.id, quotationId: draftData.document.id,
    customerName: 'ยังไม่ยืนยัน', startAt: `${day}T22:30`, endAt: `${day}T23:30`,
  });
  const ncData = await notConfirmed.json();
  check('ใบที่ยังไม่ยืนยัน จองไม่ได้', notConfirmed.status === 400 && ncData.error?.includes('ยังไม่ได้ยืนยัน'), ncData.error);
  check('ใบร่างไม่ขึ้นในรายการให้เลือก', !(usedList.quotations ?? []).some((q) => q.id === draftData.document.id));
}

// ---- 3. โครงการจากใบเสนอราคา ----------------------------------------------------
console.log('\n3) โครงการเอเจนซี่');
// งานเอเจนซี่ — ระบบจะจัดใบนี้เป็นสาย agency ให้เอง จึงเปิดโครงการได้
const projectQuotation = await makeQuotation(80000, 'ทำคอนเทนต์และยิงแอด Facebook 1 เดือน');

const noSource = await post('/api/projects', { name: `โครงการทดสอบ ${stamp}` });
check('ไม่มีทั้งใบเสนอราคาและชื่อลูกค้า ถูกปฏิเสธ', noSource.status === 400, `HTTP ${noSource.status}`);

const fromQuote = await post('/api/projects', {
  quotationId: projectQuotation.id,
  serviceType: 'content',
  status: 'active',
});
const fromQuoteData = await fromQuote.json();
check('เปิดโครงการจากใบเสนอราคาได้', fromQuote.status === 201, JSON.stringify(fromQuoteData).slice(0, 200));
if (fromQuoteData.project?.id) cleanup.projects.push(fromQuoteData.project.id);
check('ชื่อลูกค้ายกมาจากใบเสนอราคา', fromQuoteData.project?.clientName === projectQuotation.customerName, fromQuoteData.project?.clientName);
check('งบยกมาจากยอดในใบเสนอราคา', Number(fromQuoteData.project?.budget) === 80000, fromQuoteData.project?.budget);
check('ผูกกลับไปที่เอกสารขาย', fromQuoteData.project?.salesDocumentId === projectQuotation.id);
check('ไม่ถูกนับเป็นงานภายใน', fromQuoteData.project?.isInternal === false);

const dupProject = await post('/api/projects', { quotationId: projectQuotation.id });
const dupData = await dupProject.json();
check('ใบเดิมเปิดโครงการซ้ำไม่ได้', dupProject.status === 400 && dupData.error?.includes('เปิดโครงการ'), dupData.error);

const internal = await post('/api/projects', {
  isInternal: true,
  name: `แคมเปญภายใน ${stamp}`,
  serviceType: 'branding',
  budget: 15000,
});
const internalData = await internal.json();
check('สร้างโครงการภายในได้โดยไม่ต้องมีใบเสนอราคา', internal.status === 201, JSON.stringify(internalData).slice(0, 200));
if (internalData.project?.id) cleanup.projects.push(internalData.project.id);
check('งานภายในถูกติดธง isInternal', internalData.project?.isInternal === true);
check('งานภายในไม่ผูกกับเอกสารขาย', internalData.project?.salesDocumentId == null);
check('เติมชื่อบริษัทเป็นเจ้าของงานให้เอง', Boolean(internalData.project?.clientName), internalData.project?.clientName);

const projectPage = await (await api('/projects')).text();
check('หน้าโครงการแสดงป้ายงานภายใน', projectPage.includes('งานภายใน'));
check('โครงการที่เพิ่งสร้างขึ้นในหน้าเว็บ', projectPage.includes(`แคมเปญภายใน ${stamp}`));

// ---- เก็บกวาด ------------------------------------------------------------------
if (cleanup.bookings.length) await db.query(`DELETE FROM venue_bookings WHERE id = ANY($1::uuid[])`, [cleanup.bookings]);
if (cleanup.venues.length) await db.query(`DELETE FROM venues WHERE id = ANY($1::uuid[])`, [cleanup.venues]);
if (cleanup.projects.length) await db.query(`DELETE FROM marketing_projects WHERE id = ANY($1::uuid[])`, [cleanup.projects]);
if (cleanup.docs.length) {
  await db.query(`DELETE FROM sales_document_items WHERE "documentId" = ANY($1::uuid[])`, [cleanup.docs]);
  await db.query(`DELETE FROM sales_documents WHERE id = ANY($1::uuid[])`, [cleanup.docs]);
}
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
