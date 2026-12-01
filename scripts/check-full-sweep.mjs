/**
 * กวาดทั้งระบบเสมือนผู้ใช้จริง — ทุกบทบาท ทุกหน้า ทั้งจอคอมและมือถือ
 *   node scripts/check-full-sweep.mjs
 *
 * ชุดตรวจอื่นดูทีละฟีเจอร์ ชุดนี้ดูภาพรวม: สร้างบัญชีของทุกบทบาท แล้วเดินเข้าทุกหน้า
 * ด้วยตาทั้งสองแบบ (คอม/มือถือ) เพื่อจับสามอย่างที่ชุดอื่นไม่ได้จับ
 *
 *   1. หน้าพังเฉพาะบางบทบาท — โค้ดที่อ่านข้อมูลที่บทบาทนั้นไม่มีสิทธิ์เห็น
 *   2. สิทธิ์รั่ว — บทบาทที่ไม่ควรเห็นหน้านั้นกลับเปิดได้
 *   3. เมนูที่กดแล้วเจอ 403 — เมนูโชว์ไม่ตรงกับสิทธิ์จริง
 *
 * สร้างบัญชีทดสอบเองทุกบทบาทแล้วลบทิ้งตอนจบ ไม่แตะบัญชีจริง
 */

import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { openDb } from './test-login.mjs';
import { can } from '../lib/rbac.js';
import { permissionForPath } from '../lib/nav.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const PASSWORD = 'Sweep2569test';
const PREFIX = 'sweep-';

let pass = 0, fail = 0, notes = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};
const note = (l) => { notes++; console.log(`  · ${l}`); };

const UA = {
  คอม: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
  มือถือ: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
};

/**
 * หน้าทั้งหมดที่จะเดินเข้าไปดู
 *
 * ไม่ระบุเองว่าบทบาทไหนเข้าได้ — ถามจากตารางสิทธิ์จริง (lib/rbac.js + lib/nav.js)
 * เพราะการเขียนคาดหวังเองแล้วไม่ตรงกับตาราง จะได้ผลลัพธ์เป็น "สิทธิ์รั่ว" ปลอม ๆ
 * เต็มไปหมด แล้วกลบของจริงที่ควรเห็น (ครั้งแรกที่รันเจอแบบนั้น 12 รายการ ซึ่งที่จริง
 * ตารางตั้งใจให้พนักงานเห็นข้อมูล "ของตัวเอง" ในหน้าเหล่านั้นอยู่แล้ว)
 */
const PAGES = [
  { path: '/', label: 'หน้าแรก' },
  { path: '/attendance', label: 'ลงเวลาเข้างาน' },
  { path: '/leave', label: 'วันลา' },
  { path: '/overtime', label: 'เบิก OT' },
  { path: '/finance', label: 'เบิกจ่าย' },
  { path: '/cash-advance', label: 'เงินทดรองจ่าย' },
  { path: '/purchase', label: 'ใบขอซื้อ' },
  { path: '/documents', label: 'เอกสาร' },
  { path: '/calendar', label: 'ปฏิทิน' },
  { path: '/profile', label: 'ข้อมูลของฉัน' },
  { path: '/payroll', label: 'เงินเดือน' },
  { path: '/sales/quotations', label: 'ใบเสนอราคา' },
  { path: '/sales/invoices', label: 'ใบเสร็จ/ใบกำกับภาษี' },
  { path: '/financial', label: 'ภาพรวมการเงิน' },
  { path: '/employees', label: 'พนักงาน' },
  { path: '/holidays', label: 'วันหยุดประจำปี' },
  { path: '/audit', label: 'บันทึกการใช้งาน' },
  { path: '/settings', label: 'ตั้งค่าระบบ' },
  { path: '/settings/company', label: 'ข้อมูลบริษัท' },
  { path: '/settings/notifications', label: 'ระบบแจ้งเตือน' },
  { path: '/van', label: 'รถตู้' },
  { path: '/catering', label: 'หม้อโปรด' },
  { path: '/venue', label: 'สถานที่ให้เช่า' },
  { path: '/projects', label: 'เอเจนซี่การตลาด' },
  { path: '/inventory', label: 'คลังสินค้า' },
  { path: '/videos', label: 'ฝ่ายตัดต่อ' },
  { path: '/ai', label: 'ผู้ช่วย AI' },
];

/**
 * บทบาทนี้ควรเข้าหน้านี้ได้ไหม ตามตารางสิทธิ์จริง
 *
 * permissionForPath คืนเป็น "รายการ" ไม่ใช่ตัวเดียว เพราะบางหน้าเข้าได้ด้วยสิทธิ์
 * ตัวใดตัวหนึ่ง (เช่น /payroll เข้าได้ทั้งคนที่ดูสลิปตัวเองได้ และคนที่ดูรอบเงินเดือนได้)
 * — อ่านเป็นสตริงเดียวจะได้ผลว่า "ไม่มีสิทธิ์" แม้แต่เจ้าของระบบ
 */
function shouldOpen(role, path) {
  const permissions = permissionForPath(path);
  // หน้าที่ไม่ได้ผูกกับสิทธิ์ไหนเลย = เปิดได้ทุกคนที่ล็อกอินแล้ว
  if (!permissions?.length) return true;
  return permissions.some((p) => can({ role }, p));
}

const ROLES = ['owner', 'management', 'admin', 'employee', 'auditor'];

const db = openDb();
await db.connect();

const { rows: [company] } = await db.query(
  `SELECT id FROM companies WHERE "isActive" ORDER BY (code = 'RUSTY') DESC LIMIT 1`
);
await db.query(`DELETE FROM users WHERE email LIKE $1`, [`${PREFIX}%@example.com`]);

const hash = await bcrypt.hash(PASSWORD, 10);
const sessions = {};

try {
  // ---- สร้างบัญชีของทุกบทบาทแล้วเข้าสู่ระบบ ------------------------------------
  console.log('\n1) เข้าสู่ระบบด้วยทุกบทบาท');
  for (const role of ROLES) {
    const email = `${PREFIX}${role}@example.com`;
    await db.query(
      `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
       VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, now(), now())`,
      [company.id, email, `ทดสอบ ${role}`, role, hash]
    );
    const res = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: email, password: PASSWORD }),
    });
    const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
    check(`${role} เข้าสู่ระบบได้`, Boolean(cookie), `HTTP ${res.status}`);
    if (cookie) sessions[role] = cookie;
  }
  console.log(`  ✓ เข้าสู่ระบบได้ ${Object.keys(sessions).length}/${ROLES.length} บทบาท`);

  // ---- เดินทุกหน้า ทุกบทบาท ทั้งสองอุปกรณ์ -------------------------------------
  console.log('\n2) เปิดทุกหน้า ทุกบทบาท ทั้งคอมและมือถือ');
  const broken = [];
  const leaked = [];
  let visits = 0;

  for (const [device, ua] of Object.entries(UA)) {
    for (const [role, cookie] of Object.entries(sessions)) {
      for (const page of PAGES) {
        const allowed = shouldOpen(role, page.path);
        const res = await fetch(`${BASE}${page.path}`, {
          headers: { cookie, 'user-agent': ua },
          redirect: 'manual',
        });
        visits += 1;

        // 5xx = หน้าพัง ไม่ว่าจะมีสิทธิ์หรือไม่ก็ตาม
        if (res.status >= 500) {
          broken.push(`${device} · ${role} · ${page.label} (${page.path}) — HTTP ${res.status}`);
          continue;
        }

        const location = res.headers.get('location') ?? '';
        const bounced = res.status >= 300 && res.status < 400;
        const toLogin = bounced && /\/login/.test(location);

        if (allowed) {
          /**
           * มีสิทธิ์แล้วต้องไม่ถูกเด้งไปหน้าเข้าสู่ระบบ
           *
           * การเด้งไปที่อื่น (เช่น /employees -> /employees/<ตัวเอง> สำหรับคนที่เห็น
           * ได้เฉพาะของตัวเอง) ถือว่าปกติ — เป็นการพาไปยังมุมมองที่ตรงกับสิทธิ์
           */
          if (toLogin) {
            broken.push(`${device} · ${role} · ${page.label} ถูกเด้งออกทั้งที่มีสิทธิ์ — ${location}`);
          } else if (!bounced && res.status !== 200) {
            broken.push(`${device} · ${role} · ${page.label} เปิดไม่ได้ — HTTP ${res.status}`);
          }
        } else if (res.status === 200) {
          leaked.push(`${role} เปิด ${page.label} (${page.path}) ได้ทั้งที่ตารางสิทธิ์ไม่ให้`);
        }
      }
    }
  }

  console.log(`  เปิดหน้าไปทั้งหมด ${visits} ครั้ง`);
  check('ไม่มีหน้าไหนพัง', broken.length === 0, `\n        ${broken.slice(0, 10).join('\n        ')}`);
  check('ไม่มีสิทธิ์รั่ว', leaked.length === 0, `\n        ${leaked.slice(0, 10).join('\n        ')}`);
  if (broken.length > 10) console.log(`        … และอีก ${broken.length - 10} รายการ`);

  // ---- เมนูตรงกับสิทธิ์จริง ------------------------------------------------------
  console.log('\n3) เมนูที่เห็น ตรงกับหน้าที่เปิดได้จริง');
  for (const [role, cookie] of Object.entries(sessions)) {
    const html = await (await fetch(`${BASE}/`, { headers: { cookie, 'user-agent': UA.คอม } })).text();
    const links = [...html.matchAll(/href="(\/[a-z0-9/-]*)"/g)].map((m) => m[1]);
    const menuPaths = [...new Set(links)].filter((p) => PAGES.some((x) => x.path === p));

    const badMenu = [];
    for (const path of menuPaths) {
      const res = await fetch(`${BASE}${path}`, { headers: { cookie }, redirect: 'manual' });
      // เด้งไปมุมมองที่แคบกว่าถือว่าปกติ ที่ผิดคือเด้งกลับไปหน้าเข้าสู่ระบบ
      const location = res.headers.get('location') ?? '';
      if (res.status >= 500 || /\/login/.test(location)) {
        badMenu.push(`${path} -> HTTP ${res.status}${location ? ` ${location}` : ''}`);
      }
    }
    check(`${role}: เมนูทุกอันกดแล้วเข้าได้`, badMenu.length === 0, badMenu.join(' · '));
  }

  // ---- หน้าจอมือถือ ---------------------------------------------------------------
  console.log('\n4) การแสดงผลบนมือถือ');
  const ownerCookie = sessions.owner;
  if (ownerCookie) {
    let missingViewport = 0;
    let horizontalRisk = 0;
    for (const page of PAGES) {
      const res = await fetch(`${BASE}${page.path}`, {
        headers: { cookie: ownerCookie, 'user-agent': UA.มือถือ },
      });
      if (res.status !== 200) continue;
      const html = await res.text();
      if (!/name="viewport"[^>]*width=device-width/.test(html)) missingViewport += 1;
      // ตารางที่ไม่มีกรอบเลื่อนคือสาเหตุอันดับหนึ่งที่ทำให้ทั้งหน้าเลื่อนซ้ายขวาได้
      const tables = (html.match(/<table/g) ?? []).length;
      const wraps = (html.match(/table-wrap|overflow-x-auto/g) ?? []).length;
      if (tables > wraps) horizontalRisk += 1;
    }
    check('ทุกหน้าตั้ง viewport ถูกต้อง', missingViewport === 0, `ขาด ${missingViewport} หน้า`);
    check('ไม่มีตารางที่ล้นจอแนวนอน', horizontalRisk === 0, `เสี่ยง ${horizontalRisk} หน้า`);
  }

  // ---- API ที่พนักงานทั่วไปไม่ควรเรียกได้ ------------------------------------------
  console.log('\n5) ปลายทาง API ที่ต้องกันพนักงานทั่วไป');
  const staff = sessions.employee;
  if (staff) {
    /**
     * ปลายทางที่ตารางสิทธิ์ระบุว่าพนักงานทั่วไป "ไม่มีสิทธิ์เลย" (false)
     *
     * ไม่รวมปลายทางที่ให้สิทธิ์แบบจำกัดขอบเขต เช่น /api/employees ที่พนักงานเรียกได้
     * แต่เห็นเฉพาะข้อมูลตัวเอง (employee.view = 'self') — การเรียกได้ไม่ใช่การรั่ว
     * ตราบใดที่ข้อมูลที่ได้ถูกจำกัดไว้แล้ว
     */
    const GUARDED = [
      ['/api/settings', 'settings.manage', 'ค่าตั้งค่าระบบ'],
      ['/api/records/van_customer/1', 'ลบรายการ', 'ลบรายการข้ามฟีเจอร์'],
    ];
    for (const [path, , label] of GUARDED) {
      const res = await fetch(`${BASE}${path}`, { headers: { cookie: staff } });
      check(`พนักงานทั่วไปเรียก ${label} ไม่ได้`, res.status === 401 || res.status === 403 || res.status === 404,
        `HTTP ${res.status}`);
    }

    // เรียกได้ แต่ต้องเห็นเฉพาะของตัวเอง — ตรวจว่าขอบเขตถูกบังคับจริง
    const mine = await fetch(`${BASE}/api/employees`, { headers: { cookie: staff } });
    if (mine.ok) {
      const body = await mine.json().catch(() => ({}));
      const list = body.employees ?? body.rows ?? [];
      check('พนักงานทั่วไปเห็นรายชื่อได้ไม่เกินตัวเอง', list.length <= 1, `เห็น ${list.length} คน`);
    }
  }
} finally {
  await db.query(`DELETE FROM users WHERE email LIKE $1`, [`${PREFIX}%@example.com`]);
  await db.end();
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}${notes ? ` · ข้อสังเกต ${notes}` : ''}\n`);
process.exit(fail === 0 ? 0 : 1);
