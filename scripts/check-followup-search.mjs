/**
 * ตรวจการติดตามหนี้ · ค้นหารวมทั้งระบบ · รายงานงานการตลาดภายใน
 *   node scripts/check-followup-search.mjs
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
const owner = await login(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
const staff = await login(process.env.STAFF_EMAIL ?? TEST_STAFF.email, process.env.STAFF_PASSWORD ?? TEST_STAFF.password);
if (!owner) { console.error('เข้าสู่ระบบไม่สำเร็จ'); process.exit(1); }
const api = (cookie) => (p, i = {}) => fetch(`${BASE}${p}`, { ...i, headers: { cookie, ...(i.headers ?? {}) } });
const ownerApi = api(owner);
const post = (p, body) => ownerApi(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();
const { rows: [me] } = await db.query(`SELECT id, "companyId" FROM users WHERE email = '${TEST_OWNER.email}'`);

const stamp = Date.now().toString().slice(-6);
const made = { docs: [], projects: [] };

// ---- 1. ติดตามหนี้ -------------------------------------------------------------
console.log('\n1) ติดตามหนี้');
const invRes = await post('/api/sales', {
  docType: 'invoice',
  status: 'draft',
  companyId: me.companyId,
  customerName: `ลูกค้าค้างชำระ ${stamp}`,
  customerPhone: '0891234567',
  issueDate: new Date().toISOString().slice(0, 10),
  dueDate: new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10),
  items: [{ name: 'งานทดสอบติดตามหนี้', quantity: 1, unitLabel: 'งาน', unitPrice: 40000 }],
  vatMode: 'none',
  vatRate: 0,
});
const invData = await invRes.json();
check('สร้างใบแจ้งหนี้ทดสอบได้', invRes.status === 201, JSON.stringify(invData).slice(0, 160));
const docId = invData.document?.id;
if (docId) made.docs.push(docId);
await db.query(`UPDATE sales_documents SET status = 'sent' WHERE id = $1`, [docId]);

const emptyNote = await post(`/api/sales/${docId}/follow-up`, { channel: 'call', note: '  ' });
check('ไม่กรอกบันทึก ถูกปฏิเสธ', emptyNote.status === 400, `HTTP ${emptyNote.status}`);

const promise = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
const fuRes = await post(`/api/sales/${docId}/follow-up`, {
  channel: 'line',
  note: 'คุยกับฝ่ายบัญชี รอบวางบิลวันที่ 25 จ่ายสิ้นเดือน',
  promisedAt: promise,
});
const fuData = await fuRes.json();
check('บันทึกการติดตามได้', fuRes.status === 201, JSON.stringify(fuData).slice(0, 160));
check('เก็บช่องทางที่ติดต่อ', fuData.followUp?.channel === 'line');
check('เก็บวันที่ลูกค้ารับปาก', String(fuData.followUp?.promisedAt ?? '').startsWith(promise));
check(
  'คัดลอกยอดค้าง ณ เวลาที่ทวงไว้ด้วย',
  Number(fuData.followUp?.outstandingAtTime) === 40000,
  fuData.followUp?.outstandingAtTime
);

const list = await (await ownerApi(`/api/sales/${docId}/follow-up`)).json();
check('อ่านประวัติการติดตามได้', (list.followUps ?? []).length === 1);

// ยอดค้าง ณ ตอนทวงต้องไม่เปลี่ยนตามยอดปัจจุบัน
await db.query(`UPDATE sales_documents SET "paidAmount" = 40000, status = 'paid' WHERE id = $1`, [docId]);
const after = await (await ownerApi(`/api/sales/${docId}/follow-up`)).json();
check(
  'ประวัติเก่าไม่เปลี่ยนตามยอดที่จ่ายทีหลัง',
  Number(after.followUps?.[0]?.outstandingAtTime) === 40000,
  after.followUps?.[0]?.outstandingAtTime
);
await db.query(`UPDATE sales_documents SET "paidAmount" = 0, status = 'sent' WHERE id = $1`, [docId]);

const page = await (await ownerApi(`/sales/${docId}`)).text();
check('หน้าเอกสารมีแผงติดตามหนี้', page.includes('ติดตามหนี้'));
check('แสดงวันที่ลูกค้ารับปาก', page.includes('ลูกค้ารับปากว่าจะจ่าย'));

if (staff) {
  const denied = await api(staff)(`/api/sales/${docId}/follow-up`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: 'ไม่มีสิทธิ์' }),
  });
  check('พนักงานทั่วไปบันทึกการติดตามไม่ได้', denied.status === 403, `HTTP ${denied.status}`);
}

const badDoc = await post('/api/sales/00000000-0000-4000-8000-000000000000/follow-up', { note: 'ทดสอบ' });
check('เอกสารที่ไม่มีอยู่ ตอบ 404', badDoc.status === 404, `HTTP ${badDoc.status}`);

// ---- 2. ค้นหารวมทั้งระบบ ---------------------------------------------------------
console.log('\n2) ค้นหารวมทั้งระบบ');
const search = async (q, cookie = owner) =>
  (await (await api(cookie)(`/api/search?q=${encodeURIComponent(q)}`)).json());

const byName = await search(`ลูกค้าค้างชำระ ${stamp}`);
check('ค้นด้วยชื่อลูกค้าเจอเอกสาร', (byName.groups ?? []).some((g) => g.key === 'sales'), JSON.stringify(byName.groups?.map((g) => g.key)));

const byPhone = await search('0891234567');
check('ค้นด้วยเบอร์โทรเจอ', (byPhone.groups ?? []).some((g) => g.key === 'sales'));

const byLast4 = await search('4567');
check('ค้นด้วยเลขท้าย 4 ตัวเจอ', (byLast4.groups ?? []).some((g) => g.key === 'sales'));

const short = await search('a');
check('คำสั้นกว่า 2 ตัวอักษร ไม่ค้น', (short.groups ?? []).length === 0);

const linked = (byName.groups ?? []).flatMap((g) => g.items);
check('ทุกผลลัพธ์มีลิงก์ไปหน้าจริง', linked.length > 0 && linked.every((i) => typeof i.href === 'string' && i.href.startsWith('/')));

if (staff) {
  const staffResult = await search(`ลูกค้าค้างชำระ ${stamp}`, staff);
  check(
    'พนักงานทั่วไปไม่เห็นเอกสารขายในผลค้นหา',
    !(staffResult.groups ?? []).some((g) => g.key === 'sales'),
    JSON.stringify(staffResult.groups?.map((g) => g.key))
  );
}

const anon = await fetch(`${BASE}/api/search?q=test`);
check('ไม่ได้เข้าสู่ระบบ ค้นไม่ได้', anon.status === 401, `HTTP ${anon.status}`);

const home = await (await ownerApi('/')).text();
check('มีช่องค้นหาบนแถบบน', home.includes('ค้นหาทั้งระบบ'));

// ---- 3. รายงานงานการตลาดภายใน ------------------------------------------------------
console.log('\n3) งานการตลาดภายใน');
const internal = await post('/api/projects', {
  isInternal: true,
  name: `แคมเปญแบรนด์ตัวเอง ${stamp}`,
  serviceType: 'branding',
  budget: 25000,
});
const internalData = await internal.json();
check('สร้างโครงการภายในได้', internal.status === 201, JSON.stringify(internalData).slice(0, 160));
if (internalData.project?.id) made.projects.push(internalData.project.id);

const projectPage = await (await ownerApi('/projects')).text();
check('หน้าโครงการแยกงานลูกค้ากับงานภายใน', projectPage.includes('งานการตลาดของบริษัทเราเอง'));
check('บอกว่างบงานภายในคือค่าใช้จ่าย', projectPage.includes('เป็นค่าใช้จ่าย ไม่ใช่รายได้'));
check('บอกว่างบงานลูกค้าคือรายได้', projectPage.includes('เป็นรายได้ของเอเจนซี่'));

// ---- เก็บกวาด ----------------------------------------------------------------------
if (made.docs.length) {
  await db.query(`DELETE FROM sales_follow_ups WHERE "documentId" = ANY($1::uuid[])`, [made.docs]);
  await db.query(`DELETE FROM sales_document_items WHERE "documentId" = ANY($1::uuid[])`, [made.docs]);
  await db.query(`DELETE FROM sales_documents WHERE id = ANY($1::uuid[])`, [made.docs]);
}
if (made.projects.length) await db.query(`DELETE FROM marketing_projects WHERE id = ANY($1::uuid[])`, [made.projects]);
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
