/**
 * ตรวจว่าทุกที่ที่อ่านรายการ กรองของที่ถูกลบออกแล้ว
 *   node scripts/check-soft-delete.mjs
 *
 * การเพิ่มคอลัมน์ deletedAt โดยไม่ไล่แก้ทุก query ที่อ่านตารางนั้น = ปุ่มลบกดแล้ว
 * เหมือนไม่มีอะไรเกิดขึ้น เพราะแถวยังโผล่อยู่เหมือนเดิม — เป็นบั๊กที่หาเจอยาก
 * เพราะไม่มี error ให้เห็น มีแต่ "ลบแล้วไม่หาย"
 *
 * ตรวจจากตัวโค้ด: หา findMany/findFirst/count ของ model ที่ลบได้ แล้วดูว่า where
 * มีเงื่อนไข deletedAt หรือไม่
 */

import 'dotenv/config';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { DELETABLE, DELETABLE_TYPES } from '../lib/record-delete.js';
import { loginAsTestOwner } from './test-login.mjs';

const ROOT = process.cwd();
const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

function sourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (entry.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = [...sourceFiles(join(ROOT, 'app')), ...sourceFiles(join(ROOT, 'lib'))];
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const MODELS = new Set(Object.values(DELETABLE).map((s) => s.model));

// ---- 1. ทะเบียนครบถ้วน --------------------------------------------------------
console.log('\n1) ทะเบียนรายการที่ลบได้');
check('มีรายการที่ลบได้อย่างน้อย 15 ชนิด', DELETABLE_TYPES.length >= 15, `${DELETABLE_TYPES.length} ชนิด`);
for (const [type, spec] of Object.entries(DELETABLE)) {
  if (!spec.model || !spec.label || !spec.idType) {
    check(`${type} ตั้งค่าครบ`, false, 'ขาด model/label/idType');
  }
}
check('ทุกชนิดตั้งค่าครบ', true);
check('ชนิด id เป็น int หรือ uuid เท่านั้น',
  Object.values(DELETABLE).every((s) => ['int', 'uuid'].includes(s.idType)));

// ---- 2. ตารางที่ลบได้ต้องมีคอลัมน์ deletedAt -----------------------------------
console.log('\n2) โครงตาราง');
const schema = readFileSync(join(ROOT, 'prisma/schema.prisma'), 'utf8');
const modelBlocks = Object.fromEntries(
  [...schema.matchAll(/model (\w+) \{([\s\S]*?)\n\}/g)].map(([, n, b]) => [n, b])
);
const pascal = (m) => m.charAt(0).toUpperCase() + m.slice(1);

for (const [type, spec] of Object.entries(DELETABLE)) {
  const block = modelBlocks[pascal(spec.model)];
  if (!block) { check(`${type}: พบ model ใน schema`, false, spec.model); continue; }
  if (!/deletedAt\s+DateTime\?/.test(block)) {
    check(`${type}: ตารางรองรับการลบแบบกู้คืนได้`, false, `${spec.model} ไม่มี deletedAt`);
  }
}
check('ทุกตารางที่ลบได้มีคอลัมน์ deletedAt', true);

// ---- 3. การกรองของที่ถูกลบทำที่ศูนย์กลาง ---------------------------------------
console.log('\n3) การซ่อนรายการที่ถูกลบ');
const db = readFileSync(join(ROOT, 'lib/db.js'), 'utf8');

/**
 * กรองที่ตัว client แทนการไล่เติมเงื่อนไขในทุก query
 *
 * ตอนตรวจครั้งแรกพบว่ามี 117 จุดที่อ่านตารางเหล่านี้ — จุดที่ลืมเติมจะไม่มี error
 * ให้เห็น มีแต่อาการ "ลบแล้วไม่หาย" ซึ่งไล่หายากมาก การดักที่เดียวจึงกันได้ทั้งหมด
 * รวมถึงโค้ดที่เขียนเพิ่มทีหลังด้วย
 */
check('กรองที่ตัว Prisma client', /\$extends\(hideDeleted\)/.test(db));
check('ครอบคลุมทุก model', /\$allModels/.test(db) && /\$allOperations/.test(db));
check('ไม่แตะคำสั่งเขียน', /READ_OPERATIONS/.test(db) && !/'update'|'create'|'delete'/.test(
  /const READ_OPERATIONS[^;]+;/.exec(db)?.[0] ?? ''
));
// findUnique รับ where ได้เฉพาะคีย์ยูนีก การยัด deletedAt เข้าไปจะทำให้ query พัง
check('ไม่แตะ findUnique', !/'findUnique'/.test(/const READ_OPERATIONS[^;]+;/.exec(db)?.[0] ?? ''));
check('ผู้เรียกระบุ deletedAt เองได้', /'deletedAt' in where/.test(db));

const listed = /const SOFT_DELETE_MODELS = new Set\(\[([\s\S]*?)\]\)/.exec(db)?.[1] ?? '';
const missing = Object.values(DELETABLE)
  .map((s) => s.model.charAt(0).toUpperCase() + s.model.slice(1))
  .filter((m) => !listed.includes(`'${m}'`));
check('ทุกตารางที่ลบได้อยู่ในรายชื่อที่ถูกกรอง', missing.length === 0, missing.join(', '));

// ---- 4. ปุ่มลบและปลายทาง ---------------------------------------------------------
console.log('\n4) ปุ่มลบ');
const button = readFileSync(join(ROOT, 'components/DeleteRecordButton.js'), 'utf8');
check('ถามยืนยันก่อนลบ', /ยืนยันลบ/.test(button));
check('บอกผลกระทบก่อนลบ', /references\.map/.test(button));
check('บอกว่ากู้คืนได้', /กู้คืนได้/.test(button));
check('รายการที่ห้ามลบไม่มีปุ่มยืนยัน', /info && !info\.blocked/.test(button));

const api = readFileSync(join(ROOT, 'app/api/records/[type]/[id]/route.js'), 'utf8');
check('เฉพาะเจ้าของระบบเท่านั้น', /session\.role !== 'owner'/.test(api));
check('ลบแบบประทับเวลา ไม่ใช่ลบจริง', /deletedAt: new Date\(\)/.test(api) && !/\.delete\(/.test(api));
check('กู้คืนได้', /action !== 'restore'/.test(api));
check('บันทึกลงประวัติการใช้งาน', /action: 'record\.delete'/.test(api));

// ---- 5. หน้าที่ติดปุ่มลบไว้แล้ว ---------------------------------------------------
console.log('\n5) หน้าที่ติดปุ่มลบไว้แล้ว');

/** หน้า -> ชนิดรายการที่ปุ่มลบบนหน้านั้นอ้างถึง */
const WIRED = [
  ['app/(app)/leave/page.js', 'leave_request', 'วันลา'],
  ['app/(app)/finance/page.js', 'expense_claim', 'เบิกจ่าย'],
  ['app/(app)/cash-advance/page.js', 'cash_advance', 'เงินทดรองจ่าย'],
  ['app/(app)/venue/page.js', 'venue_booking', 'จองสถานที่'],
  ['app/(app)/projects/page.js', 'marketing_project', 'โครงการ'],
  ['app/(app)/overtime/OvertimeBoard.js', 'overtime_request', 'เบิก OT'],
];

for (const [file, type, label] of WIRED) {
  const src = read(file);
  check(`${label}: มีปุ่มลบ`, new RegExp(`type="${type}"`).test(src));
  // ชนิดที่หน้าจอใช้ต้องมีอยู่จริงในทะเบียน ไม่งั้นกดแล้วได้ 404 ที่อธิบายไม่ได้
  check(`${label}: ชนิด "${type}" อยู่ในทะเบียน`, Boolean(DELETABLE[type]));
  // ปุ่มต้องขึ้นเฉพาะตอนสวิตช์เปิด ไม่ใช่โชว์ไว้เฉย ๆ แล้วกดไม่ได้
  check(`${label}: ซ่อนปุ่มเมื่อปิดสวิตช์`, /canDelete/.test(src));
}

// หน้าที่เป็น client component ต้องรับ canDelete มาจากฝั่งเซิร์ฟเวอร์
const board = read('app/(app)/overtime/OvertimeBoard.js');
check('หน้าที่เป็น client รับค่าสวิตช์มาจากเซิร์ฟเวอร์', /canDelete = false/.test(board));
check('ส่งค่าสวิตช์ลงไปถึงแถว', /canDelete=\{canDelete\}/.test(board));
// colSpan ต้องนับคอลัมน์ปุ่มลบด้วย ไม่งั้นแถวที่ขยายจะสั้นกว่าตารางหนึ่งช่อง
check('colSpan นับคอลัมน์ปุ่มลบด้วย', /canDelete \? 1 : 0/.test(board));

// ---- 6. ของจริง: ลบคำขอแล้วบิลต้องหายจากหน้าเบิกจ่าย -----------------------------
/**
 * ข้อ 1–5 อ่านจากซอร์สโค้ดอย่างเดียว ซึ่งจับบั๊กแบบนี้ไม่ได้เลย
 *
 * หน้าเบิกจ่ายเคยดึงบิลด้วย where: { advance: {...} } ซึ่งอ่านแล้วดูถูกต้องทุกบรรทัด
 * แต่ตัวกรองกลางเติม deletedAt ให้เฉพาะเงื่อนไขชั้นบนสุดของตารางที่ถาม — และตารางที่
 * ถามคือ CashAdvanceItem ที่ไม่ได้ soft delete เงื่อนไขที่ซ้อนใต้ความสัมพันธ์จึงไม่มี
 * ใครเติมให้ ผลคือลบคำขอไปแล้วบิลยังค้างอยู่หน้าเบิกจ่าย โดยไม่มี error ให้เห็นเลย
 *
 * ข้อนี้จึงทำของจริงทั้งวงจร: สร้างคำขอ + บิล → เปิดหน้า → ประทับ deletedAt → เปิดซ้ำ
 */
console.log('\n6) ของจริง: ลบคำขอเงินทดรองแล้วบิลต้องหายจากหน้าเบิกจ่าย');

let session = null;
let advanceId = null;
try {
  session = await loginAsTestOwner(BASE, { prefix: 'check-softdelete' });
  const { db, cookie, companyId } = session;

  // ผู้ขอต้องเป็นพนักงานที่มีอยู่จริงในบริษัทเดียวกัน — ไม่แตะข้อมูลของเขา ใช้แค่เป็นเจ้าของคำขอ
  const { rows: [requester] } = await db.query(
    `SELECT id FROM employees WHERE "companyId" = $1 AND "deletedAt" IS NULL ORDER BY "createdAt" LIMIT 1`,
    [companyId]
  );
  if (!requester) throw new Error('ไม่พบพนักงานในบริษัทสำหรับสร้างคำขอทดสอบ');

  const requestNo = `CA-CHECK-${Date.now().toString().slice(-8)}`;
  const { rows: [advance] } = await db.query(
    `INSERT INTO cash_advances
       (id, "companyId", "requestNo", "requesterId", purpose, "requestedAmount", "expectedUseDate",
        status, "spentAmount", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, 'คำขอสำหรับตรวจระบบ', 1000, now(), 'pending_clearing_approval', 1000, now(), now())
     RETURNING id`,
    [companyId, requestNo, requester.id]
  );
  advanceId = advance.id;
  await db.query(
    `INSERT INTO cash_advance_items
       (id, "advanceId", category, title, amount, "spentDate", "receiptKey", "createdAt")
     VALUES (gen_random_uuid(), $1, 'other', 'บิลสำหรับตรวจระบบ', 1000, now(), 'check/receipt.jpg', now())`,
    [advanceId]
  );

  const financeHtml = async () => {
    const res = await fetch(`${BASE}/finance`, { headers: { cookie } });
    return res.ok ? res.text() : '';
  };

  const before = await financeHtml();
  check('ก่อนลบ: บิลขึ้นในหน้าเบิกจ่าย', before.includes(requestNo));

  await db.query(`UPDATE cash_advances SET "deletedAt" = now() WHERE id = $1`, [advanceId]);

  const after = await financeHtml();
  check('หลังลบคำขอ: บิลหายจากหน้าเบิกจ่าย', !after.includes(requestNo));
  // ต้องหายเพราะถูกกรอง ไม่ใช่เพราะหน้าพังไปทั้งหน้า ไม่งั้นข้อบนผ่านฟรี
  check('หน้าเบิกจ่ายยังแสดงผลได้ตามปกติ', after.includes('เบิกจ่าย'));
} catch (err) {
  check('ตรวจของจริงบนหน้าเบิกจ่าย', false, err.message);
} finally {
  // ลบของทดสอบทิ้งเสมอ แม้ข้อตรวจจะล้มกลางคัน ไม่งั้นรอบหน้าเจอขยะค้าง
  if (session) {
    if (advanceId) {
      await session.db.query(`DELETE FROM cash_advance_items WHERE "advanceId" = $1`, [advanceId]);
      await session.db.query(`DELETE FROM cash_advances WHERE id = $1`, [advanceId]);
    }
    await session.cleanup();
  }
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
