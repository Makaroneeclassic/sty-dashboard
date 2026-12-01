/**
 * ตรวจกล่องซ้อนและกระดานบนมือถือ
 *   node scripts/check-mobile-dialogs.mjs
 *
 * สองอาการที่ผู้ใช้เจอจริง:
 *   1. เปิดทริปรถแล้วเลือกรถ/คนขับไม่ได้ — ฟอร์มยาวกว่าจอ และกล่องจำกัดความสูง
 *      ด้วย vh ซึ่งบนมือถือรวมพื้นที่ใต้แถบเบราว์เซอร์เข้าไปด้วย ส่วนล่างของฟอร์ม
 *      จึงอยู่นอกจอที่แตะถึง (dvh ไม่รวม จึงตรงกับพื้นที่ที่เห็นจริง)
 *   2. กระดานครัวกว้างเกินจอจนทั้งหน้าเลื่อนซ้ายขวาได้ รวมหัวข้อและ KPI ด้านบน
 */

import 'dotenv/config';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { loginAsTestOwner } from './test-login.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const ROOT = process.cwd();
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

function sourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (entry.endsWith('.js')) out.push(full);
  }
  return out;
}

// ---- 1. กล่องซ้อนใช้ dvh ไม่ใช่ vh --------------------------------------------
console.log('\n1) ความสูงของกล่องซ้อนบนมือถือ');
const files = [...sourceFiles(join(ROOT, 'app')), ...sourceFiles(join(ROOT, 'components'))];
const usingVh = [];
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  for (const m of src.matchAll(/max-h-\[\d+vh\]/g)) {
    usingVh.push(`${relative(ROOT, file)}: ${m[0]}`);
  }
}
/**
 * vh บนมือถือคิดรวมพื้นที่ใต้แถบที่อยู่ของเบราว์เซอร์ กล่องที่สูง 88vh จึงล้นจอจริง
 * ส่วนที่ล้นคือ "ด้านล่างของฟอร์ม" ซึ่งมักเป็นช่องสำคัญและปุ่มบันทึก
 */
check('ไม่มีกล่องไหนใช้ vh (ต้องใช้ dvh)', usingVh.length === 0, usingVh.slice(0, 6).join(' · '));

const trip = read('app/(app)/van/TripDialog.js');
check('กล่องเปิดทริปจำกัดความสูงด้วย dvh', /max-h-\[\d+dvh\]/.test(trip));
check('กล่องเปิดทริปเลื่อนได้', /overflow-y-auto/.test(trip));
// ช่องเลือกรถ/คนขับอยู่ท้ายฟอร์ม — ถ้าเลื่อนไม่ถึงก็เท่ากับเลือกไม่ได้
check('มีช่องเลือกรถ', /value=\{form\.carId\}/.test(trip));
check('มีช่องเลือกคนขับ', /value=\{form\.driverId\}/.test(trip));

// ---- 2. กระดานครัวไม่ทำให้ทั้งหน้าเลื่อน ------------------------------------------
console.log('\n2) กระดานครัวบนมือถือ');
const workspace = read('app/(app)/catering/CateringWorkspace.js');
check('กระดานอยู่ในกรอบที่เลื่อนแนวนอนได้เอง', /overflow-x-auto[\s\S]{0,200}gridTemplateColumns/.test(workspace));
check('ความกว้างคอลัมน์ปรับตามขนาดจอ', /var\(--kanban-col\)/.test(workspace));

const css = read('app/globals.css');
check('ตั้งความกว้างคอลัมน์ไว้ใน CSS', /--kanban-col:\s*13rem/.test(css));
check('จอเล็กใช้คอลัมน์แคบลง', /--kanban-col:\s*10rem/.test(css));

// ---- 3. รายการในร่างใบเสนอราคาของ AI --------------------------------------------
console.log('\n3) รายการในร่างใบเสนอราคา (AI)');
const ai = read('app/(app)/sales/AiQuotationButton.js');
check('จอเล็กแสดงเป็นการ์ดต่อรายการ', /space-y-3 sm:hidden/.test(ai));
check('ตารางถูกซ่อนบนจอเล็ก', /table-wrap hidden sm:block/.test(ai));
// ช่องชื่อรายการไม่มีความกว้างขั้นต่ำ = ถูกบีบจนมองไม่เห็นข้อความบนมือถือ
check('ช่องชื่อรายการมีความกว้างขั้นต่ำ', /minWidth: '12rem' \}\}>รายการ/.test(ai));
check('แก้ไขรายการจากการ์ดได้', /setItem\(index, 'name'\)[\s\S]{0,400}setItem\(index, 'quantity'\)/.test(ai));

const example = read('lib/ai/quotation.js');
check('ตัวอย่างคำสั่งใช้บริษัทออร์บิท', /บริษัทที่เสนอ: ออร์บิท/.test(example));

// ---- เงื่อนไขตั้งต้นของใบเสนอราคา -------------------------------------------------
console.log('\n3.1) เงื่อนไขตั้งต้นของใบเสนอราคา');
const tax = read('lib/tax.js');
check('มีเงื่อนไขตั้งต้นในโค้ด', /DEFAULT_QUOTATION_TERMS/.test(tax));
check('ยืนราคา 7 วัน', /ยืนราคา 7 วัน นับจากวันที่ออกเอกสาร/.test(tax));
check('มัดจำ 50% ก่อนเริ่มงาน', /ชำระมัดจำ 50% ก่อนเริ่มงาน/.test(tax));
// บริษัทที่ยังไม่ได้ตั้งเงื่อนไขต้องได้ชุดตั้งต้น ไม่ใช่ช่องว่าง
check('ฟอร์มใช้ชุดตั้งต้นเมื่อบริษัทยังไม่ได้ตั้ง',
  /quotationTerms \?\? DEFAULT_QUOTATION_TERMS/.test(read('app/(app)/sales/new/SalesForm.js')));

// ---- 4. เปิดหน้าจริงบนมือถือ ------------------------------------------------------
console.log('\n4) เปิดหน้าจริงด้วยเบราว์เซอร์มือถือ');
const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
const session = await loginAsTestOwner(BASE, { prefix: 'mobchk', companyCode: 'ORBIT' });
try {
  for (const [label, path] of [['รถตู้', '/van'], ['หม้อโปรด', '/catering'], ['ออกเอกสารขาย', '/sales/new']]) {
    const res = await fetch(`${BASE}${path}`, {
      headers: { cookie: session.cookie, 'user-agent': MOBILE_UA },
    });
    check(`${label} เปิดได้บนมือถือ`, res.status === 200, `HTTP ${res.status}`);
  }

  // หน้ารถตู้ต้องยังส่งรายชื่อรถและคนขับลงไป แม้ล้างข้อมูลงานไปแล้ว
  const van = await (await fetch(`${BASE}/van`, { headers: { cookie: session.cookie } })).text();
  check('หน้ารถตู้ยังมีรายชื่อรถให้เลือก', /Alphard|Tesla/.test(van), 'ไม่พบชื่อรถ');
} finally {
  await session.cleanup();
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
