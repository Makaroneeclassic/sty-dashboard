/**
 * ตรวจว่าปุ่มลบถูกต่อสายครบทุกหน้า
 *   node scripts/check-delete-buttons.mjs
 *
 * check-delete-flow ตรวจว่า API ลบได้จริง แต่ไม่ได้ตรวจว่ามีปุ่มให้กด — สองอย่างนี้
 * พังคนละแบบ ปุ่มหายเพราะลืมส่ง canDelete ต่อจากหน้าเซิร์ฟเวอร์ลงไปยังคอมโพเนนต์
 * ซึ่ง build ผ่านเสมอ (prop ที่ไม่ได้ส่ง = undefined ไม่ใช่ error) แล้วเจ้าของระบบ
 * ก็เปิดหน้ามาไม่เห็นปุ่มโดยไม่มีอะไรบอกว่าเกิดอะไรขึ้น
 *
 * จึงตรวจสองชั้น:
 *   1. อ่านซอร์ส — สายส่ง canDelete ครบจากหน้า → คอมโพเนนต์ → ปุ่ม
 *   2. เปิดหน้าจริงด้วยบัญชีเจ้าของ — ยืนยันว่าปุ่มโผล่ใน HTML ที่ส่งออกมาจริง
 *      (ได้เฉพาะหน้าที่วาดตารางจากเซิร์ฟเวอร์ ส่วนหน้าที่โหลดข้อมูลเองฝั่งเบราว์เซอร์
 *      ตรวจได้แค่ชั้นแรก)
 */

import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DELETABLE } from '../lib/record-delete.js';
import { openDb, loginAsTestOwner } from './test-login.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const ROOT = process.cwd();
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

/**
 * ไฟล์ที่วาดปุ่ม คู่กับชนิดรายการที่ต้องวาด
 *
 * ไม่ได้เขียนรวมทุกชนิดในทะเบียน เพราะบางชนิดมีปุ่มลบของตัวเองอยู่แล้ว
 * (ลูกค้าหม้อโปรด · เมนู) การใส่ปุ่มที่สองในแถวเดียวกันสับสนกว่าเดิม
 */
const SURFACES = [
  ['app/(app)/finance/page.js', 'expense_claim'],
  ['app/(app)/cash-advance/page.js', 'cash_advance'],
  ['app/(app)/leave/page.js', 'leave_request'],
  ['app/(app)/overtime/OvertimeBoard.js', 'overtime_request'],
  ['app/(app)/projects/page.js', 'marketing_project'],
  ['app/(app)/venue/page.js', 'venue_booking'],
  ['app/(app)/inventory/InventoryBoard.js', 'inventory_item'],
  ['app/(app)/van/VanWorkspace.js', 'van_booking'],
  ['app/(app)/van/VanWorkspace.js', 'van_trip'],
  ['app/(app)/van/VanWorkspace.js', 'van_car'],
  ['app/(app)/van/VanWorkspace.js', 'van_driver'],
  ['app/(app)/van/VanWorkspace.js', 'van_customer'],
  ['app/(app)/van/VanWorkspace.js', 'van_maintenance'],
  ['app/(app)/catering/CateringWorkspace.js', 'ctr_order'],
  ['app/(app)/catering/InventoryPanel.js', 'ctr_material'],
];

// ---- 1. ปุ่มถูกวาดด้วยชนิดที่มีอยู่จริงในทะเบียน --------------------------------
console.log('\n1) ปุ่มลบในแต่ละหน้า');
for (const [file, type] of SURFACES) {
  const src = read(file);
  check(`${file.split('/').pop()} มีปุ่มลบ ${type}`,
    src.includes('DeleteRecordButton') && new RegExp(`type="${type}"`).test(src));
  // ชนิดที่ไม่มีในทะเบียนจะได้ 404 ตอนกด — จับตั้งแต่ตอนนี้ดีกว่าให้ผู้ใช้ไปเจอเอง
  check(`ชนิด ${type} มีอยู่ในทะเบียน`, Boolean(DELETABLE[type]));
}

// ---- 2. สาย canDelete ต่อครบจากหน้าเซิร์ฟเวอร์ ---------------------------------
console.log('\n2) การส่งสิทธิ์ลบลงไปยังคอมโพเนนต์');
const WIRING = [
  ['app/(app)/inventory/page.js', 'InventoryBoard'],
  ['app/(app)/van/page.js', 'VanWorkspace'],
  ['app/(app)/catering/page.js', 'CateringWorkspace'],
];
for (const [page, component] of WIRING) {
  const src = read(page);
  check(`${page.split('/').slice(-2).join('/')} เรียก canDeleteRecords`,
    /canDeleteRecords\(session\)/.test(src) && /from '@\/lib\/record-delete'/.test(src));
  check(`ส่ง canDelete ต่อให้ ${component}`, /canDelete=\{canDelete\}/.test(src));
}

// ปุ่มในหน้าที่โหลดข้อมูลเองต้องสั่งโหลดใหม่ ไม่ใช่ router.refresh() ซึ่งไม่มีผล
console.log('\n3) หน้าที่โหลดข้อมูลเองต้องรีโหลดรายการหลังลบ');
for (const file of [
  'app/(app)/catering/CateringWorkspace.js',
  'app/(app)/catering/InventoryPanel.js',
]) {
  const src = read(file);
  check(`${file.split('/').pop()} ส่ง onDeleted ให้โหลดรายการใหม่`,
    /onDeleted=\{\(\) => \{\s*load\(\);/.test(src));
}

// ---- 4. เปิดหน้าจริงด้วยบัญชีเจ้าของ ---------------------------------------------
console.log('\n4) เปิดหน้าจริง');
const db = openDb();
await db.connect();
const session = await loginAsTestOwner(BASE, { prefix: 'delbtn' });

const { rows: [prior] } = await db.query(
  `SELECT value FROM system_settings WHERE key = 'records.deleteEnabled'`
);
const api = (p) => fetch(`${BASE}${p}`, { headers: { cookie: session.cookie } });

/** ค่าตั้งค่ามีแคช 15 วินาที — ต้องรอให้หมดอายุก่อนอ่านผล ไม่งั้นได้ค่าเก่า */
const settle = () => new Promise((r) => setTimeout(r, 16_000));

let itemId = null;
try {
  await db.query(
    `INSERT INTO system_settings (key, value, "isSecret", category, "updatedAt")
     VALUES ('records.deleteEnabled', '1', false, 'records', now())
     ON CONFLICT (key) DO UPDATE SET value = '1', "updatedAt" = now()`
  );
  await settle();

  // ต้องมีของอย่างน้อยหนึ่งแถว ไม่งั้นตารางไม่ถูกวาดและตรวจอะไรไม่ได้เลย
  const stamp = Date.now().toString().slice(-6);
  const { rows: [made] } = await db.query(
    // id เป็น uuid ที่ Prisma สร้างให้ ฝั่งฐานข้อมูลไม่มีค่าตั้งต้น จึงต้องใส่เอง
    `INSERT INTO inventory_items (id, "companyId", sku, name, unit, quantity, "reorderPoint",
                                  "itemType", "isActive", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, 'ชิ้น', 1, 0, 'supply', true, now(), now()) RETURNING id`,
    [session.companyId, `DELBTN-${stamp}`, `ของทดสอบปุ่มลบ ${stamp}`]
  );
  itemId = made.id;

  const html = await (await api('/inventory')).text();
  check('หน้าคลังแสดงรายการทดสอบ', html.includes(`ของทดสอบปุ่มลบ ${stamp}`));
  check('หน้าคลังมีปุ่มลบให้เจ้าของระบบ', html.includes(`ลบ ของทดสอบปุ่มลบ ${stamp}`));

  // ---- ปิดสวิตช์แล้วปุ่มต้องหายไป ----
  await db.query(`DELETE FROM system_settings WHERE key = 'records.deleteEnabled'`);
  await settle();
  const off = await (await api('/inventory')).text();
  check('ปิดสวิตช์แล้วปุ่มลบหายไป', !off.includes(`ลบ ของทดสอบปุ่มลบ ${stamp}`));
  check('แต่รายการยังอยู่ตามเดิม', off.includes(`ของทดสอบปุ่มลบ ${stamp}`));
} finally {
  if (itemId) await db.query(`DELETE FROM inventory_items WHERE id = $1`, [itemId]);
  // คืนค่าสวิตช์ให้ตรงกับก่อนรัน — ห้ามทิ้งฟีเจอร์ลบไว้เปิดบนระบบจริง
  if (prior) {
    await db.query(
      `INSERT INTO system_settings (key, value, "isSecret", category, "updatedAt")
       VALUES ('records.deleteEnabled', $1, false, 'records', now())
       ON CONFLICT (key) DO UPDATE SET value = $1, "updatedAt" = now()`,
      [prior.value]
    );
  } else {
    await db.query(`DELETE FROM system_settings WHERE key = 'records.deleteEnabled'`);
  }
  await db.end();
  await session.cleanup();
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
