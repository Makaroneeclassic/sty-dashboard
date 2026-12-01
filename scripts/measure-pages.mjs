/**
 * วัดว่าหน้าไหนช้า และช้าเพราะอะไร
 *   node scripts/measure-pages.mjs
 *
 * วัดสองอย่างต่อหนึ่งหน้า:
 *   - เวลาที่เซิร์ฟเวอร์ใช้ตอบทั้งหมด (จากฝั่งผู้เรียก)
 *   - เวลาไป-กลับฐานข้อมูลหนึ่งครั้ง (ping) เพื่อเทียบว่าเวลาส่วนใหญ่หมดไปกับอะไร
 *
 * หน้าเว็บที่ช้าตอนสลับเมนูมักไม่ได้ช้าเพราะโค้ด แต่ช้าเพราะยิงฐานข้อมูลหลายครั้ง
 * ต่อกันเป็นทอด ๆ และฐานข้อมูลอยู่คนละภูมิภาค — เวลาไป-กลับต่อครั้งคูณจำนวนครั้ง
 * คือเวลาที่ผู้ใช้รอจริง
 */

import 'dotenv/config';
import { openDb, loginAsTestOwner } from './test-login.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';

const db = openDb();
await db.connect();

// ---- เวลาไป-กลับฐานข้อมูลหนึ่งครั้ง ------------------------------------------
const pings = [];
for (let i = 0; i < 7; i++) {
  const t = Date.now();
  await db.query('SELECT 1');
  pings.push(Date.now() - t);
}
pings.sort((a, b) => a - b);
const median = pings[Math.floor(pings.length / 2)];
console.log(`\nเวลาไป-กลับฐานข้อมูลหนึ่งครั้ง: กลาง ${median} ms · ต่ำสุด ${pings[0]} · สูงสุด ${pings.at(-1)}`);
console.log('(ยิ่งสูง ยิ่งแปลว่าเซิร์ฟเวอร์กับฐานข้อมูลอยู่ไกลกัน — ทุก query จ่ายค่านี้)\n');

const session = await loginAsTestOwner(BASE, { prefix: 'measure' });

const PAGES = [
  ['หน้าแรก', '/'],
  ['ลงเวลาเข้างาน', '/attendance'],
  ['วันลา', '/leave'],
  ['พนักงาน', '/employees'],
  ['ใบเสนอราคา', '/sales/quotations'],
  ['รถตู้', '/van'],
  ['หม้อโปรด', '/catering'],
  ['คลังสินค้า', '/inventory'],
  ['ภาพรวมการเงิน', '/financial'],
  ['ตั้งค่าระบบ', '/settings'],
];

/** เรียกสองรอบ: รอบแรกรวมเวลาคอมไพล์ของ dev ด้วย รอบสองคือเวลาจริง */
async function timePage(path) {
  await fetch(`${BASE}${path}`, { headers: { cookie: session.cookie } }).then((r) => r.text());
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const t = Date.now();
    const res = await fetch(`${BASE}${path}`, { headers: { cookie: session.cookie } });
    await res.text();
    runs.push(Date.now() - t);
  }
  runs.sort((a, b) => a - b);
  return runs[1];
}

console.log('เวลาโหลดแต่ละหน้า (ค่ากลางจาก 3 ครั้ง หลังอุ่นเครื่องแล้ว):');
const results = [];
for (const [label, path] of PAGES) {
  const ms = await timePage(path);
  results.push({ label, path, ms });
}
results.sort((a, b) => b.ms - a.ms);
for (const r of results) {
  const queries = median > 0 ? Math.round(r.ms / median) : 0;
  const bar = '█'.repeat(Math.min(40, Math.round(r.ms / 40)));
  console.log(`  ${String(r.ms).padStart(5)} ms  ${bar} ${r.label}  (≈ ${queries} เท่าของเวลาไป-กลับ 1 ครั้ง)`);
}

const slowest = results[0];
console.log(
  `\nช้าที่สุดคือ ${slowest.label} ที่ ${slowest.ms} ms` +
  `\nถ้าเวลาไป-กลับฐานข้อมูลคือ ${median} ms แปลว่าหน้านี้รอฐานข้อมูลราว ${Math.round(slowest.ms / median)} รอบ` +
  '\nลดจำนวนรอบ (ยิงพร้อมกันแทนต่อกัน) หรือย้ายฐานข้อมูลให้ใกล้เซิร์ฟเวอร์ จะได้ผลมากที่สุด\n'
);

await session.cleanup();
await db.end();
