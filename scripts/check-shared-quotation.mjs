/**
 * ตรวจหน้าใบเสนอราคาที่แชร์ให้ลูกค้า (/q/<token>) บนมือถือ
 *   node scripts/check-shared-quotation.mjs
 *
 * หน้านี้คือหน้าเดียวที่ "คนนอก" เห็น และส่วนใหญ่เปิดจากลิงก์ในแชทบนมือถือ
 * แต่กลับเป็นหน้าที่ทดสอบน้อยที่สุด เพราะต้องมีโทเคนถึงจะเปิดได้
 *
 * อาการที่เจอจริง: ตารางยอดรวมกว้าง 78mm และตั้ง flex-shrink: 0 ไว้เพื่อให้ตัวเลข
 * ไม่ถูกบีบตอนพิมพ์ลงกระดาษ A4 — แต่บนจอ 360px มันกินที่เกือบทั้งแถว เหลือให้
 * คอลัมน์ซ้ายไม่กี่พิกเซล จนตัวอักษรไทยตกบรรทัดละตัวและซ้อนทับตาราง
 */

import 'dotenv/config';
import { createHash, randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { openDb } from './test-login.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const ROOT = process.cwd();
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Mobile Safari/537.36';

// ---- 1. กติกาการวางบนจอแคบ ------------------------------------------------------
console.log('\n1) การวางหน้าเอกสารบนจอแคบ');
const css = readFileSync(join(ROOT, 'app/globals.css'), 'utf8');

/**
 * รวมทุกบล็อกของจอเล็ก ไม่ใช่แค่บล็อกแรก
 *
 * ไฟล์นี้มี @media (max-width: 640px) มากกว่าหนึ่งบล็อก (กระดานครัว · หน้ากระดาษ)
 * การอ่านแค่บล็อกแรกทำให้เทสต์ล้มทันทีที่มีคนเพิ่มบล็อกใหม่ไว้ข้างบน ทั้งที่กติกา
 * ที่ตรวจอยู่ยังอยู่ครบ
 */
const mobile = [...css.matchAll(/@media \(max-width: 640px\) \{([\s\S]*?)\n\}/g)]
  .map((m) => m[1])
  .join('\n');

check('มีกติกาสำหรับจอแคบ', mobile.length > 0);
// ยอดรวมต้องลงมาอยู่ใต้ข้อความ ไม่ใช่แย่งที่กันในแถวเดียว
check('ยอดรวมวางซ้อนใต้ข้อความ', /\.doc-summary \{[^}]*flex-direction: column/.test(mobile));
check('ตารางยอดรวมกว้างเต็มแถว', /\.doc-totals \{[^}]*width: 100%/.test(mobile));
check('ช่องเซ็นเรียงลงมาทีละช่อง', /\.doc-signs \{[^}]*grid-template-columns: 1fr/.test(mobile));
check('ขอบกระดาษแคบลงบนมือถือ', /\.doc-sheet \{[^}]*padding: 6mm/.test(mobile));

// ความกว้างตายตัวที่ไม่ยอมหดคือต้นเหตุ — ต้องถูกยกเลิกเฉพาะบนจอ ไม่ใช่ตอนพิมพ์
check('ตอนพิมพ์ยังใช้ความกว้างเดิม', /\.doc-totals \{\s*margin: 0;\s*width: 78mm;/.test(css));

// ---- 2. เปิดหน้าจริงด้วยลิงก์แชร์ -------------------------------------------------
console.log('\n2) เปิดลิงก์แชร์จริงบนมือถือ');
const db = openDb();
await db.connect();

const { rows: [doc] } = await db.query(
  `SELECT id, "docNumber" FROM sales_documents
    WHERE "docType" = 'quotation' AND "deletedAt" IS NULL
    ORDER BY "createdAt" DESC LIMIT 1`
);

if (!doc) {
  console.log('  · ยังไม่มีใบเสนอราคาในระบบ จึงข้ามการเปิดหน้าจริง');
} else {
  // เปิดลิงก์แชร์ชั่วคราวให้ใบนี้ แล้วปิดคืนตอนจบ
  const { rows: [before] } = await db.query(
    `SELECT "shareEnabled", "shareTokenHash" FROM sales_documents WHERE id = $1`, [doc.id]
  );
  const token = randomBytes(24).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  await db.query(
    `UPDATE sales_documents SET "shareEnabled" = true, "shareTokenHash" = $2 WHERE id = $1`,
    [doc.id, hash]
  );

  try {
    const res = await fetch(`${BASE}/q/${token}`, { headers: { 'user-agent': MOBILE_UA } });
    const html = await res.text();
    check(`เปิดลิงก์แชร์ของ ${doc.docNumber} ได้`, res.status === 200, `HTTP ${res.status}`);
    check('มี viewport สำหรับมือถือ', /name="viewport"[^>]*width=device-width/.test(html));
    check('มีเนื้อหาเอกสารจริง', html.includes('doc-sheet') && html.includes('doc-totals'));
    check('แสดงจำนวนเงินเป็นตัวอักษร', html.includes('จำนวนเงินเป็นตัวอักษร'));

    /**
     * โทเคนผิดต้องไม่เห็นเอกสาร — ลิงก์นี้ไม่ต้องล็อกอิน จึงเป็นด่านเดียวที่กันคนนอก
     *
     * ตอบ 200 พร้อมข้อความอธิบายได้ (ดีกว่า 404 เปล่า ๆ สำหรับลูกค้าที่กดลิงก์เก่า)
     * สิ่งที่ต้องตรวจคือ "ไม่มีเนื้อหาเอกสารหลุดออกมา" ไม่ใช่รหัสสถานะ
     */
    const wrong = await fetch(`${BASE}/q/${randomBytes(24).toString('base64url')}`, {
      headers: { 'user-agent': MOBILE_UA },
    });
    const wrongHtml = await wrong.text();
    check('โทเคนผิดไม่เห็นเนื้อหาเอกสาร',
      !wrongHtml.includes('doc-sheet') && !/QT-\d/.test(wrongHtml),
      `HTTP ${wrong.status}`);
    check('โทเคนผิดขึ้นข้อความอธิบาย', /เปิดเอกสารนี้ไม่ได้/.test(wrongHtml));
  } finally {
    await db.query(
      `UPDATE sales_documents SET "shareEnabled" = $2, "shareTokenHash" = $3 WHERE id = $1`,
      [doc.id, before.shareEnabled, before.shareTokenHash]
    );
  }
}

await db.end();
console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
