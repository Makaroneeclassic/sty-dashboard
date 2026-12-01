/**
 * ตรวจการแบ่งหน้า · ค้นหา · กล่องดูสลิป · และแผนกข้ามบริษัท
 *   node scripts/check-lists-ui.mjs
 *
 * รายการที่ยาวขึ้นเรื่อย ๆ กับหน้าจอที่ไม่บอกว่าข้อมูลมาจากบริษัทไหน เป็นสองอาการที่
 * ไม่พังตอนเขียน แต่พังตอนข้อมูลจริงโตขึ้น — ตรวจไว้ก่อนจะได้ไม่ต้องรอให้ผู้ใช้เจอ
 */

import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { loginAsTestOwner, openDb } from './test-login.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const ROOT = process.cwd();
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

// ---- 1. ตรรกะการแบ่งหน้า ------------------------------------------------------
console.log('\n1) การแบ่งหน้า');
const pagination = read('components/Pagination.js');
check('แถบเปลี่ยนหน้าซ่อนตัวเมื่อมีหน้าเดียว', /if \(pages <= 1\) return null;/.test(pagination));
check('บอกช่วงแถวที่กำลังดู ไม่ใช่แค่เลขหน้า', /from\}–\{to\} จาก/.test(pagination));
// กรองจนเหลือน้อยแล้วยังค้างหน้าเดิม = ผู้ใช้เห็นตารางว่างทั้งที่มีผลลัพธ์
check('กรองแล้วเหลือน้อยลง เด้งกลับหน้าแรก', /if \(page > pages\) setPage\(1\);/.test(pagination));
check('เปลี่ยนคำค้นแล้วกลับหน้าแรก', /\}, \[resetKey\]\);/.test(pagination));
check('ปุ่มมีป้ายกำกับสำหรับโปรแกรมอ่านหน้าจอ', /aria-label="หน้าถัดไป"/.test(pagination));

/** จำลองการแบ่งหน้าแบบเดียวกับ usePaged เพื่อยืนยันว่าเลขที่แสดงตรงกับข้อมูลจริง */
const sliceOf = (total, page, size) => {
  const pages = Math.max(1, Math.ceil(total / size));
  const p = Math.min(page, pages);
  return { from: (p - 1) * size + 1, to: Math.min(p * size, total), pages };
};
const a = sliceOf(143, 1, 25);
check('143 แถว แบ่งได้ 6 หน้า', a.pages === 6, String(a.pages));
check('หน้าแรกแสดง 1–25', a.from === 1 && a.to === 25);
const b = sliceOf(143, 6, 25);
check('หน้าสุดท้ายแสดง 126–143 ไม่ใช่ 126–150', b.from === 126 && b.to === 143, `${b.from}–${b.to}`);
const c = sliceOf(0, 1, 25);
check('ไม่มีข้อมูลก็ยังนับเป็น 1 หน้า', c.pages === 1);
const d = sliceOf(25, 1, 25);
check('พอดี 25 แถว = หน้าเดียว (ไม่ขึ้นแถบเปลี่ยนหน้า)', d.pages === 1);

// ---- 2. หน้าที่ต้องมีการแบ่งหน้า ----------------------------------------------
console.log('\n2) หน้าที่ต่อการแบ่งหน้าไว้แล้ว');
const USERS = [
  ['app/(app)/van/VanWorkspace.js', 'ลูกค้ารถตู้'],
  ['app/(app)/catering/CustomerPanel.js', 'ลูกค้าหม้อโปรด'],
  ['app/(app)/inventory/InventoryBoard.js', 'รายการในคลัง'],
  ['app/(app)/inventory/MovementList.js', 'ความเคลื่อนไหวในคลัง'],
  ['app/(app)/attendance/AttendanceHistory.js', 'ประวัติการเข้างาน'],
];
for (const [file, what] of USERS) {
  const src = read(file);
  check(`${what}: ใช้ usePaged`, /usePaged\(/.test(src));
  check(`${what}: แสดงแถบเปลี่ยนหน้า`, /<Pagination/.test(src));
  // วนจากแถวของหน้านี้ ไม่ใช่แถวทั้งหมด — พลาดข้อนี้คือแบ่งหน้าแล้วยังวาดครบทุกแถว
  check(`${what}: วาดเฉพาะแถวของหน้านี้`, /paged\w*\.slice\.map\(/.test(src));
}

// ---- 3. ค้นหาลูกค้ารถตู้ -------------------------------------------------------
console.log('\n3) ค้นหาลูกค้ารถตู้');
const van = read('app/(app)/van/VanWorkspace.js');
check('มีช่องค้นหา', /placeholder="ค้นหาชื่อลูกค้า/.test(van));
for (const field of ['fullName', 'phone', 'lineId', 'organisation']) {
  check(`ค้นจาก ${field} ได้`, new RegExp(`c\\.${field}`).test(van));
}
check('ค้นแบบไม่สนตัวพิมพ์ใหญ่เล็ก', /toLowerCase\(\)\.includes\(q\)/.test(van));
check('บอกจำนวนที่ค้นเจอเทียบกับทั้งหมด', /matchedCustomers\.length\} จาก \$\{customers\.length\}/.test(van));

// ---- 4. กล่องดูสลิป ------------------------------------------------------------
console.log('\n4) กล่องดูสลิป');
const viewer = read('components/SlipViewer.js');
check('มีปุ่มปิด', /aria-label="ปิด"/.test(viewer));
/**
 * ปุ่มบันทึกไฟล์ลงเครื่อง — ตรวจพฤติกรรม ไม่ใช่ถ้อยคำบนปุ่ม
 *
 * เดิมตรวจคำว่า "บันทึกไฟล์" ตรงตัว แต่ปุ่มจริงใช้คำว่า "ดาวน์โหลด" ซึ่งเป็นคำที่
 * คนไทยคุ้นกว่าสำหรับการเก็บไฟล์ลงเครื่อง การแก้ให้ผ่านด้วยการเปลี่ยนคำบนปุ่ม
 * ตามสคริปต์คือให้สคริปต์สั่งคำในหน้าจอ ทั้งที่สิ่งที่ต้องรับประกันคือ "มีทางบันทึก
 * ไฟล์ลงเครื่องได้พร้อมชื่อไฟล์เดิม" — จึงตรวจ attribute download ที่ผูกกับ
 * fileName แทน แล้วรับคำบนปุ่มได้ทั้งสองแบบ
 */
check(
  'มีปุ่มบันทึกไฟล์ลงเครื่อง (พร้อมชื่อไฟล์เดิม)',
  /ดาวน์โหลด|บันทึกไฟล์/.test(viewer) && /download=\{current\?\.fileName/.test(viewer)
);
check('กด Esc ปิดได้', /e\.key === 'Escape'/.test(viewer));
check('กดพื้นหลังปิดได้', /onClick=\{onClose\}/.test(viewer));
// สลิปจากแอปธนาคารมีทั้งรูปและ PDF — <img> แสดง PDF ไม่ได้
check('รองรับทั้งรูปและ PDF', /isPdf \?/.test(viewer) && /<iframe/.test(viewer));
check('ไม่ล้นจอ (จำกัดความสูงและเลื่อนได้)', /max-h-\[92dvh\]/.test(viewer) && /overflow-auto/.test(viewer));
check('เป็นกล่องซ้อนที่โปรแกรมอ่านหน้าจอรู้จัก', /role="dialog"/.test(viewer) && /aria-modal="true"/.test(viewer));

const panel = read('app/(app)/sales/[id]/PaymentPanel.js');
check('ไทม์ไลน์เปิดสลิปเป็นกล่องซ้อน ไม่ใช่แท็บใหม่', /setSlip\(\{/.test(panel));
check('ไทม์ไลน์ไม่เหลือลิงก์เปิดแท็บใหม่ของสลิป', !/slipKey[\s\S]{0,200}target="_blank"/.test(panel));
const advance = read('app/(app)/cash-advance/[id]/page.js');
check('หน้าเงินทดรองใช้กล่องเดียวกัน', /SlipLink/.test(advance) && /@\/components\/SlipLink/.test(advance));

// ---- 5. เลือกเดือนในหน้าลงเวลา -------------------------------------------------
console.log('\n5) เลือกเดือนในหน้าลงเวลาเข้างาน');
const picker = read('components/MonthPicker.js');
check('เก็บเดือนที่เลือกไว้ใน URL', /next\.set\('month', key\)/.test(picker));
// เก็บ query อื่นไว้ด้วย ไม่งั้นตัวกรองบริษัทที่เลือกไว้จะหลุดทุกครั้งที่เปลี่ยนเดือน
check('ไม่ทิ้งพารามิเตอร์อื่นใน URL', /new URLSearchParams\(search\.toString\(\)\)/.test(picker));
check('มีปุ่มขยับทีละเดือน', /aria-label="เดือนก่อนหน้า"/.test(picker) && /aria-label="เดือนถัดไป"/.test(picker));
check('เดือนล่าสุดแล้วกดถัดไปไม่ได้', /disabled=\{isCurrent\}/.test(picker));
check('แสดงเป็นปี พ.ศ.', /getUTCFullYear\(\) \+ 543/.test(picker));
// เดือนที่มาทาง URL แต่เก่ากว่าช่วงในรายการ ต้องไม่ทำให้ช่องเลือกกลายเป็นว่างเปล่า
check('เดือนนอกช่วงที่ให้เลือกก็ยังแสดงได้', /<option value="">\{value\}<\/option>/.test(picker));

const history = read('app/(app)/attendance/AttendanceHistory.js');
check('หน้าลงเวลามีช่องเลือกเดือน', /<MonthPicker/.test(history));
// เปลี่ยนเดือนแล้วต้องกลับหน้าแรก ไม่ใช่ค้างอยู่หน้า 3 ของเดือนก่อน
check('เปลี่ยนเดือนแล้วกลับหน้าแรก', /usePaged\(rows, 25, monthKey\)/.test(history));

// ---- 6. แผนกข้ามบริษัท ---------------------------------------------------------
console.log('\n6) แผนกของแต่ละบริษัท');
const session = await loginAsTestOwner(BASE, { prefix: 'listsui' });
const db = openDb();
await db.connect();
try {
  const res = await fetch(`${BASE}/api/departments`, { headers: { cookie: session.cookie } });
  const body = await res.json();
  check('อ่านรายชื่อแผนกได้', res.ok, JSON.stringify(body).slice(0, 120));

  const rows = body.departments ?? [];
  check('ทุกแผนกบอกว่าเป็นของบริษัทไหน', rows.every((d) => d.company?.name), 'มีแผนกที่ไม่มีชื่อบริษัท');

  /**
   * ชื่อแผนกซ้ำข้ามบริษัทเป็นเรื่องปกติ (ทุกบริษัทมี "ฝ่ายบุคคล")
   * สิ่งที่ต้องไม่เกิดคือ *บริษัทเดียวกัน* มีแผนกชื่อซ้ำ ซึ่งจะทำให้พนักงานกระจายกันอยู่
   */
  const seen = new Set();
  const dupes = rows.filter((d) => {
    const key = `${d.companyId}|${d.name}`;
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  });
  check('ไม่มีแผนกชื่อซ้ำในบริษัทเดียวกัน', dupes.length === 0, dupes.map((d) => d.name).join(', '));

  const names = rows.map((d) => d.name);
  const sameName = names.filter((n, i) => names.indexOf(n) !== i);
  if (sameName.length > 0) {
    // นี่คืออาการที่ผู้ใช้แจ้งว่า "แผนกซ้ำ" — ข้อมูลถูก แต่หน้าจอไม่บอกบริษัท
    check('ชื่อซ้ำข้ามบริษัทถูกแยกด้วยชื่อบริษัท',
      new Set(rows.map((d) => `${d.company?.code}|${d.name}`)).size === rows.length);
  }

  const manager = read('app/(app)/settings/company/DepartmentManager.js');
  check('หน้าจอคั่นหัวข้อตามบริษัท', /multiCompany &&/.test(manager));
  check('คั่นเฉพาะตอนเห็นหลายบริษัท', /const multiCompany = new Set/.test(manager));

  // เรียงตามบริษัทแล้วค่อยชื่อ — ถ้าไม่เรียง หัวข้อบริษัทจะโผล่สลับไปมา
  const codes = rows.map((d) => d.company?.code ?? '');
  check('เรียงตามบริษัทก่อนชื่อแผนก', codes.every((c, i) => i === 0 || codes[i - 1] <= c), codes.join(','));

  // ---- 7. หน้าลงเวลาเปิดได้ทุกเดือน ------------------------------------------
  console.log('\n7) หน้าลงเวลาเข้างานบนของจริง');
  for (const path of ['/attendance', '/attendance?month=2026-07', '/attendance?month=2025-01']) {
    const page = await fetch(`${BASE}${path}`, { headers: { cookie: session.cookie } });
    check(`เปิด ${path} ได้`, page.status === 200, `HTTP ${page.status}`);
    if (page.status === 200) {
      const html = await page.text();
      check(`  ${path} มีช่องเลือกเดือน`, html.includes('เลือกเดือนที่ต้องการดู'));
    }
  }
} finally {
  await db.end();
  await session.cleanup();
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
