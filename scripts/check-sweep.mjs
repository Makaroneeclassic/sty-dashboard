/**
 * กวาดทุกหน้าและทุก API ของระบบ แล้วรายงานสิ่งที่ตอบไม่ปกติ
 *   node scripts/check-sweep.mjs
 *
 * ใช้ตรวจว่า "ยังเปิดได้ทุกหน้าไหม" หลังแก้ของกลาง — ไม่ได้ตรวจตรรกะธุรกิจ
 * (อันนั้นอยู่ในไฟล์ check-*.mjs ตัวอื่น) แต่จับหน้าพัง 500 และหน้าที่ควรถูกกัน
 * แต่กลับเปิดได้ ซึ่งเป็นบั๊กสองแบบที่เจอบ่อยที่สุดเวลาแก้สิทธิ์หรือ query
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';

const BASE = process.env.BASE ?? 'http://localhost:3010';

const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

const owner = await login(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
const staff = await login(process.env.STAFF_EMAIL ?? TEST_STAFF.email, process.env.STAFF_PASSWORD ?? TEST_STAFF.password);
if (!owner) { console.error('เข้าสู่ระบบด้วยบัญชีเจ้าของไม่สำเร็จ'); process.exit(1); }

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const one = async (sql) => (await db.query(sql)).rows[0] ?? {};
const ids = {
  employee: (await one(`SELECT id FROM employees WHERE "isActive" LIMIT 1`)).id,
  leave: (await one(`SELECT id FROM leave_requests LIMIT 1`)).id,
  expense: (await one(`SELECT id FROM expense_claims LIMIT 1`)).id,
  advance: (await one(`SELECT id FROM cash_advances LIMIT 1`)).id,
  purchase: (await one(`SELECT id FROM purchase_requests WHERE "deletedAt" IS NULL LIMIT 1`)).id,
  sales: (await one(`SELECT id FROM sales_documents WHERE "deletedAt" IS NULL LIMIT 1`)).id,
  video: (await one(`SELECT id FROM videos WHERE "deletedAt" IS NULL LIMIT 1`)).id,
  payslip: (await one(`SELECT id FROM payslips LIMIT 1`)).id,
};
await db.end();

const PAGES = [
  '/', '/ai', '/attendance', '/audit', '/calendar', '/cash-advance', '/catering', '/documents',
  '/employees', '/finance', '/financial', '/holidays', '/inventory', '/leave',
  '/leave/new', '/overtime', '/payroll', '/profile', '/projects', '/purchase', '/sales/invoices',
  '/sales/new', '/sales/quotations', '/settings', '/settings/company', '/settings/notifications',
  '/van', '/venue', '/videos', '/videos/upload',
  ids.employee && `/employees/${ids.employee}`,
  ids.leave && `/leave/${ids.leave}`,
  ids.expense && `/finance/${ids.expense}`,
  ids.advance && `/cash-advance/${ids.advance}`,
  ids.purchase && `/purchase/${ids.purchase}`,
  ids.sales && `/sales/${ids.sales}`,
  ids.sales && `/sales/${ids.sales}/print`,
  ids.sales && `/sales/${ids.sales}/edit`,
  ids.video && `/videos/${ids.video}`,
  ids.payslip && `/payroll/slip/${ids.payslip}`,
].filter(Boolean);

const APIS = [
  '/api/calendar', '/api/notes', '/api/attendance', '/api/employees',
  '/api/leave', '/api/overtime', '/api/expenses', '/api/cash-advance', '/api/purchase',
  '/api/documents', '/api/inventory', '/api/videos', '/api/projects', '/api/venue',
  '/api/venue/availability', '/api/sales', '/api/sales/confirmed?module=venue',
  '/api/sales/confirmed?module=project', '/api/van', '/api/van/cars', '/api/van/drivers',
  '/api/van/customers', '/api/van/quotations', '/api/van/trend', '/api/catering',
  '/api/catering/orders', '/api/catering/materials', '/api/catering/quotations',
  '/api/payroll', '/api/holidays', '/api/audit', '/api/settings', '/api/notifications',
  '/api/ai/conversations', '/api/profile',
  '/api/catering/customers', '/api/catering/menus', '/api/catering/menu-sales',
];

const results = { pages: [], apis: [], denied: [] };

async function sweep(label, paths, cookie, into) {
  for (const path of paths) {
    let status = 0;
    let note = '';
    try {
      const res = await fetch(`${BASE}${path}`, { headers: { cookie }, redirect: 'manual' });
      status = res.status;
      if (status >= 500) {
        const text = await res.text();
        note = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
      }
    } catch (err) {
      note = err.message;
    }
    into.push({ path, status, note });
    const mark = status >= 500 ? '✗' : status >= 400 ? '·' : status >= 300 ? '→' : '✓';
    console.log(`  ${mark} ${String(status).padEnd(3)} ${path}${note ? ` — ${note}` : ''}`);
  }
}

console.log(`\n===== หน้าเว็บ (เจ้าของ) — ${PAGES.length} หน้า =====`);
await sweep('pages', PAGES, owner, results.pages);

console.log(`\n===== API (เจ้าของ) — ${APIS.length} ปลายทาง =====`);
await sweep('apis', APIS, owner, results.apis);

if (staff) {
  console.log('\n===== หน้าที่พนักงานทั่วไปไม่ควรเข้าได้ =====');
  const RESTRICTED = ['/audit', '/settings', '/settings/notifications', '/holidays', '/financial', '/van', '/catering'];
  await sweep('denied', RESTRICTED, staff, results.denied);
}

const broken = [...results.pages, ...results.apis].filter((r) => r.status >= 500 || r.status === 0);
const leaked = results.denied.filter((r) => r.status === 200);

console.log('\n===== สรุป =====');
console.log(`หน้าเว็บ: ${results.pages.filter((r) => r.status === 200).length}/${results.pages.length} ตอบ 200`);
console.log(`API: ${results.apis.filter((r) => r.status === 200).length}/${results.apis.length} ตอบ 200`);
if (broken.length) {
  console.log(`\n⚠ พัง ${broken.length} รายการ:`);
  broken.forEach((r) => console.log(`   ${r.status} ${r.path} ${r.note}`));
}
if (leaked.length) {
  console.log(`\n⚠ พนักงานทั่วไปเข้าได้ทั้งที่ไม่ควร ${leaked.length} รายการ:`);
  leaked.forEach((r) => console.log(`   ${r.path}`));
}
if (!broken.length && !leaked.length) console.log('\nไม่พบหน้าพังและไม่พบสิทธิ์รั่ว');

process.exit(broken.length || leaked.length ? 1 : 0);
