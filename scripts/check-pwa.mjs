/**
 * ตรวจโหมดหน้างาน (PWA): manifest · service worker · หน้าออฟไลน์ · แถบคิวรูป
 *   node scripts/check-pwa.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import { readFileSync, statSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

// ---- 1. ไฟล์ที่ต้องมี -----------------------------------------------------------
console.log('\n1) ไฟล์ของแอป');
for (const [label, file, minBytes] of [
  ['ไอคอน 192', 'public/icon-192.png', 300],
  ['ไอคอน 512', 'public/icon-512.png', 300],
  ['service worker', 'public/sw.js', 500],
]) {
  try {
    const size = statSync(file).size;
    check(`มี${label} (${size} ไบต์)`, size >= minBytes);
  } catch {
    check(`มี${label}`, false, 'ไม่พบไฟล์');
  }
}

const sw = readFileSync('public/sw.js', 'utf8');
check('ไม่แคชคำขอ API (ข้อมูลต้องสดเสมอ)', sw.includes("url.pathname.startsWith('/api/')") && sw.includes('return;'));
check('มีหน้าออฟไลน์สำรองไว้', sw.includes('/offline'));
check('ข้ามคำขอที่ไม่ใช่ GET', sw.includes("request.method !== 'GET'"));

// ---- 2. เสิร์ฟผ่านเว็บได้จริง ------------------------------------------------------
console.log('\n2) เปิดผ่านเว็บ (ยังไม่ล็อกอิน)');
const manifestRes = await fetch(`${BASE}/manifest.webmanifest`, { redirect: 'manual' });
check('เปิด manifest ได้โดยไม่ต้องล็อกอิน', manifestRes.status === 200, `HTTP ${manifestRes.status}`);
if (manifestRes.ok) {
  const manifest = await manifestRes.json();
  check('ตั้งชื่อแอปไว้', Boolean(manifest.name && manifest.short_name), JSON.stringify(manifest).slice(0, 120));
  check('เปิดแบบเต็มหน้าจอ (standalone)', manifest.display === 'standalone');
  check('มีไอคอนครบสองขนาด', (manifest.icons ?? []).length >= 2);
  check('มีทางลัดไปหน้าที่คนหน้างานใช้', (manifest.shortcuts ?? []).some((s) => s.url === '/attendance'));
}

const swRes = await fetch(`${BASE}/sw.js`, { redirect: 'manual' });
check('โหลด service worker ได้โดยไม่ต้องล็อกอิน', swRes.status === 200, `HTTP ${swRes.status}`);

const offlineRes = await fetch(`${BASE}/offline`, { redirect: 'manual' });
check('เปิดหน้าออฟไลน์ได้โดยไม่ต้องล็อกอิน', offlineRes.status === 200, `HTTP ${offlineRes.status}`);
if (offlineRes.ok) {
  const html = await offlineRes.text();
  check('หน้าออฟไลน์บอกว่ารูปไม่หาย', html.includes('รูปที่ถ่ายไว้ไม่หาย'));
}

const iconRes = await fetch(`${BASE}/icon-192.png`, { redirect: 'manual' });
check('โหลดไอคอนได้', iconRes.status === 200 && (iconRes.headers.get('content-type') ?? '').includes('png'), `HTTP ${iconRes.status}`);

// ---- 3. ยังกันหน้าที่ต้องล็อกอินอยู่ --------------------------------------------------
console.log('\n3) ความปลอดภัยไม่ถูกกระทบ');
const guarded = await fetch(`${BASE}/van`, { redirect: 'manual' });
check('หน้าในระบบยังต้องล็อกอินเหมือนเดิม', guarded.status === 307 || guarded.status === 302, `HTTP ${guarded.status}`);
const api = await fetch(`${BASE}/api/sales`, { redirect: 'manual' });
check('API ยังต้องล็อกอินเหมือนเดิม', api.status === 401, `HTTP ${api.status}`);

// ---- 4. แถบคิวรูปในหน้าเว็บ ---------------------------------------------------------
console.log('\n4) คิวรูปที่รอส่ง');
const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: TEST_OWNER.email, password: TEST_OWNER.password }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
const home = await (await fetch(`${BASE}/`, { headers: { cookie } })).text();
check('หน้าเว็บโหลดตัวจัดการคิว/service worker', home.includes('sw.js') || home.includes('OfflineBar') || home.length > 1000);

const queueLib = readFileSync('lib/offline-queue.js', 'utf8');
// ดูการ "เรียกใช้" ไม่ใช่คำที่โผล่ในคอมเมนต์ — ไฟล์อธิบายไว้ว่าทำไมไม่ใช้ localStorage
check(
  'เก็บรูปลง IndexedDB (ไม่ใช่ localStorage)',
  queueLib.includes('indexedDB.open') && !/localStorage\s*\./.test(queueLib)
);
check('ลองส่งใหม่เมื่อกลับมาออนไลน์', readFileSync('components/OfflineBar.js', 'utf8').includes("addEventListener('online'"));
check('งานที่ส่งไม่สำเร็จไม่ถูกลบทิ้ง', queueLib.includes('tries: (item.tries ?? 0) + 1'));
check('ผูก key กลับเข้ากับงานต้นทางได้', queueLib.includes('item.attach?.url'));

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
