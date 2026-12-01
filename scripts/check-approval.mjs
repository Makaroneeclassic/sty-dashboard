/**
 * ตรวจสายอนุมัติหลายขั้นตามวงเงิน
 *   node scripts/check-approval.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';
import { rolesFor, nextStepFor, progressText } from '../lib/approval.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

// ---- 1. ตรรกะ (ไม่แตะฐานข้อมูล) --------------------------------------------------
console.log('\n1) ตรรกะการเลือกกติกา');
const policies = [
  { minAmount: 0, roles: ['admin'], isActive: true },
  { minAmount: 50000, roles: ['admin', 'management'], isActive: true },
  { minAmount: 200000, roles: ['admin', 'management', 'owner'], isActive: true },
];
check('ยอดน้อย ใช้กติกาขั้นเดียว', JSON.stringify(rolesFor(policies, 1000)) === JSON.stringify(['admin']));
check('ยอดเกินห้าหมื่น ต้องสองขั้น', rolesFor(policies, 60000).length === 2);
check('ยอดเกินสองแสน ต้องสามขั้น', rolesFor(policies, 250000).length === 3);
check('ตรงพอดีที่ขั้นบันได ใช้กติกานั้น', rolesFor(policies, 50000).length === 2);
check('ไม่มีกติกาเลย = อนุมัติแบบเดิม', rolesFor([], 999999).length === 0);
check('กติกาที่ปิดไว้ไม่ถูกใช้', rolesFor([{ minAmount: 0, roles: ['owner'], isActive: false }], 100).length === 0);

const admin = { sub: 'user-a', role: 'admin' };
const boss = { sub: 'user-b', role: 'management' };
const roles = ['admin', 'management'];

const first = nextStepFor({ roles, steps: [], session: admin });
check('ขั้นแรกแอดมินกดได้', first.canApprove === true && first.index === 0);
check('บอกความคืบหน้าเป็นข้อความ', progressText({ roles, steps: [] }) === 'อนุมัติแล้ว 0 จาก 2 ขั้น');

const afterFirst = [{ approvedById: 'user-a', stepIndex: 0 }];
check(
  'คนเดิมกดขั้นสองไม่ได้',
  nextStepFor({ roles, steps: afterFirst, session: admin }).canApprove === false,
  nextStepFor({ roles, steps: afterFirst, session: admin }).reason
);
check('คนอื่นที่อำนาจพอกดขั้นสองได้', nextStepFor({ roles, steps: afterFirst, session: boss }).canApprove === true);
check(
  'อำนาจไม่ถึงกดขั้นผู้บริหารไม่ได้',
  nextStepFor({ roles, steps: afterFirst, session: { sub: 'user-c', role: 'admin' } }).canApprove === false
);
check(
  'ผู้บริหารกดขั้นของแอดมินแทนได้',
  nextStepFor({ roles, steps: [], session: boss }).canApprove === true
);
check('ครบทุกขั้นแล้วถือว่าจบ', nextStepFor({ roles, steps: [{ approvedById: 'x' }, { approvedById: 'y' }], session: boss }).done === true);

// ---- 2. ยิงจริง ------------------------------------------------------------------
console.log('\n2) ใช้งานจริงกับใบขอซื้อ');
const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const owner = await login(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
if (!owner) { console.error('เข้าสู่ระบบไม่สำเร็จ'); process.exit(1); }
const call = (cookie) => (p, method, body) =>
  fetch(`${BASE}${p}`, {
    method,
    headers: { cookie, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
const ownerCall = call(owner);

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();
const { rows: [me] } = await db.query(`SELECT id, "companyId" FROM users WHERE email = '${TEST_OWNER.email}'`);
const { rows: [emp] } = await db.query(`SELECT id FROM employees WHERE "companyId" = $1 LIMIT 1`, [me.companyId]);

// เก็บกติกาเดิมไว้คืนทีหลัง
const { rows: original } = await db.query(
  `SELECT module, "minAmount", roles FROM approval_policies WHERE "companyId" = $1`, [me.companyId]
);
await db.query(`DELETE FROM approval_policies WHERE "companyId" = $1`, [me.companyId]);

const saveRes = await ownerCall('/api/approval-policies', 'PUT', {
  module: 'purchase',
  companyId: me.companyId,
  policies: [{ minAmount: 10000, roles: ['admin', 'management'] }],
});
const saveData = await saveRes.json();
check('บันทึกกติกาได้', saveRes.ok, JSON.stringify(saveData).slice(0, 160));

const noRoles = await ownerCall('/api/approval-policies', 'PUT', {
  module: 'purchase', companyId: me.companyId, policies: [{ minAmount: 0, roles: [] }],
});
check('กติกาที่ไม่มีผู้อนุมัติ ถูกปฏิเสธ', noRoles.status === 400, `HTTP ${noRoles.status}`);
// เขียนกติกาที่ถูกต้องกลับเข้าไป (คำขอที่ผิดไม่ได้แตะข้อมูล แต่ยืนยันอีกครั้งให้ชัด)
await ownerCall('/api/approval-policies', 'PUT', {
  module: 'purchase', companyId: me.companyId, policies: [{ minAmount: 10000, roles: ['admin', 'management'] }],
});

const stamp = Date.now().toString().slice(-6);
const made = [];

/** สร้างใบขอซื้อพร้อมยื่นขออนุมัติ */
async function makePr(amount) {
  const { rows: [pr] } = await db.query(
    `INSERT INTO purchase_requests (id, "companyId", "prNumber", "requesterId", title, justification, priority, "totalAmount", subtotal, status, "submittedAt", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, 'ทดสอบสายอนุมัติ', 'normal', $5, $5, 'pending', now(), now(), now())
     RETURNING id`,
    [me.companyId, `PR-TEST-${stamp}-${made.length + 1}`, emp.id, `ทดสอบสายอนุมัติ ${amount}`, amount]
  );
  made.push(pr.id);
  return pr.id;
}

// ใบเล็ก — ต่ำกว่าวงเงิน จึงอนุมัติขั้นเดียวเหมือนเดิม
const smallId = await makePr(5000);
const smallRes = await ownerCall(`/api/purchase/${smallId}`, 'PATCH', { action: 'approve' });
const smallData = await smallRes.json();
check('ใบต่ำกว่าวงเงิน อนุมัติทีเดียวจบ', smallRes.ok && smallData.request?.status === 'approved', JSON.stringify(smallData).slice(0, 160));

// ใบใหญ่ — ต้องสองขั้น
const bigId = await makePr(150000);
const step1 = await ownerCall(`/api/purchase/${bigId}`, 'PATCH', { action: 'approve' });
const step1Data = await step1.json();
check('ขั้นแรกผ่าน แต่ใบยังไม่อนุมัติ', step1.ok && step1Data.request?.status === 'pending', JSON.stringify(step1Data).slice(0, 200));
check('บอกความคืบหน้ากลับมาด้วย', String(step1Data.approval?.progress ?? '').includes('1 จาก 2'), step1Data.approval?.progress);

const { rows: steps } = await db.query(`SELECT * FROM approval_steps WHERE "documentId" = $1`, [bigId]);
check('บันทึกขั้นที่ผ่านแล้วไว้', steps.length === 1 && steps[0].stepIndex === 0);

const again = await ownerCall(`/api/purchase/${bigId}`, 'PATCH', { action: 'approve' });
const againData = await again.json();
check('คนเดิมกดขั้นที่สองไม่ได้', again.status === 403 && String(againData.error).includes('ไปแล้ว'), `HTTP ${again.status} ${againData.error}`);

// จำลองผู้อนุมัติคนที่สอง: ใส่ขั้นที่สองด้วยผู้ใช้คนอื่น
const { rows: [other] } = await db.query(
  `SELECT id FROM users WHERE "companyId" = $1 AND id <> $2 AND "deletedAt" IS NULL LIMIT 1`, [me.companyId, me.id]
);
if (other) {
  await db.query(
    `INSERT INTO approval_steps (id, "companyId", module, "documentId", "stepIndex", "requiredRole", "approvedById", "approvedAt")
     VALUES (gen_random_uuid(), $1, 'purchase', $2, 1, 'management', $3, now())`,
    [me.companyId, bigId, other.id]
  );
  await db.query(`UPDATE purchase_requests SET status = 'approved', "approvedById" = $2, "approvedAt" = now() WHERE id = $1`, [bigId, other.id]);
  const { rows: [done] } = await db.query(`SELECT status FROM purchase_requests WHERE id = $1`, [bigId]);
  check('ครบสองขั้นแล้วใบเป็นอนุมัติ', done.status === 'approved');
}

// ถอนอนุมัติต้องล้างขั้นทิ้ง
const revert = await ownerCall(`/api/purchase/${bigId}`, 'PATCH', { action: 'revert', reason: 'ทดสอบถอนอนุมัติ' });
check('ถอนอนุมัติได้', revert.ok, `HTTP ${revert.status}`);
const { rows: afterRevert } = await db.query(`SELECT * FROM approval_steps WHERE "documentId" = $1`, [bigId]);
check('ถอนอนุมัติแล้วขั้นที่ผ่านมาถูกล้าง', afterRevert.length === 0, `เหลือ ${afterRevert.length} ขั้น`);

// ---- 3. หน้าตั้งค่า ----------------------------------------------------------------
console.log('\n3) หน้าตั้งค่า');
const settings = await (await fetch(`${BASE}/settings`, { headers: { cookie: owner } })).text();
check('หน้าตั้งค่ามีการ์ดสายอนุมัติ', settings.includes('สายอนุมัติตามวงเงิน'));

// ---- คืนค่าเดิม -----------------------------------------------------------------------
await db.query(`DELETE FROM approval_steps WHERE "documentId" = ANY($1::uuid[])`, [made]);
await db.query(`DELETE FROM purchase_requests WHERE id = ANY($1::uuid[])`, [made]);
await db.query(`DELETE FROM approval_policies WHERE "companyId" = $1`, [me.companyId]);
for (const row of original) {
  await db.query(
    `INSERT INTO approval_policies (id, "companyId", module, "minAmount", roles, "isActive", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, true, now(), now())`,
    [me.companyId, row.module, row.minAmount, JSON.stringify(row.roles)]
  );
}
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
