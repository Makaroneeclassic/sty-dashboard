/**
 * ตรวจการดาวน์โหลดข้อมูลเป็นไฟล์ CSV
 *   node scripts/check-export.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import { toCsv, asText, formatDate } from '../lib/csv.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

// ---- 1. ตัวสร้างไฟล์ ------------------------------------------------------------
console.log('\n1) รูปแบบไฟล์');
const csv = toCsv(
  [{ name: 'บริษัท "ก" จำกัด', note: 'บรรทัด1\nบรรทัด2', amount: 1200.5, ok: true, when: new Date('2026-08-25T03:00:00Z') }],
  [
    { label: 'ชื่อ', key: 'name' },
    { label: 'หมายเหตุ', key: 'note' },
    { label: 'ยอด', key: 'amount' },
    { label: 'ผ่าน', key: 'ok' },
    { label: 'เมื่อ', key: 'when' },
  ]
);
check('มี BOM ให้ Excel อ่านภาษาไทยออก', csv.startsWith('﻿'));
check('ครอบเครื่องหมายคำพูดซ้อนถูกต้อง', csv.includes('"บริษัท ""ก"" จำกัด"'));
check('ช่องที่มีขึ้นบรรทัดใหม่ถูกครอบ', csv.includes('"บรรทัด1\nบรรทัด2"'));
check('boolean เป็นภาษาไทย', csv.includes('ใช่'));
check('วันที่เป็น พ.ศ. แบบไทย', csv.includes('25/08/2569'));
check('ขึ้นบรรทัดด้วย CRLF', csv.includes('\r\n'));

const injection = toCsv([{ v: '=1+1' }], [{ label: 'ค่า', key: 'v' }]);
check('กันสูตรที่ฝังมาใน CSV', injection.includes("'=1+1"), injection);
check('เบอร์โทรคงศูนย์หน้า', asText('0812345678') === '="0812345678"');
check('ค่าว่างไม่กลายเป็น ="" ', asText('') === '');
check('formatDate ตัดเวลาออก', formatDate(new Date('2026-08-25T03:00:00Z')) === '25/08/2569');

// ---- 2. ยิงจริง ----------------------------------------------------------------
console.log('\n2) ดาวน์โหลดจริงผ่าน API');
const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const owner = await login(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
const staff = await login(process.env.STAFF_EMAIL ?? TEST_STAFF.email, process.env.STAFF_PASSWORD ?? TEST_STAFF.password);
if (!owner) { console.error('เข้าสู่ระบบไม่สำเร็จ'); process.exit(1); }

const TYPES = [
  'expenses', 'advances', 'purchase', 'sales', 'inventory', 'attendance',
  'leave', 'overtime', 'employees', 'payroll', 'van-trips', 'catering-orders',
];

/**
 * ต้องอ่านเป็นไบต์ ไม่ใช่ res.text() — ตัวถอดรหัสของ fetch ตัด BOM ทิ้งตามสเปก
 * ทำให้ตรวจไม่ได้ว่าไฟล์ที่ผู้ใช้ได้จริงมี BOM ไหม ซึ่งเป็นสิ่งเดียวที่ทำให้
 * Excel บนวินโดวส์อ่านภาษาไทยออก
 */
async function download(type, cookie) {
  const res = await fetch(`${BASE}/api/export?type=${type}`, { headers: { cookie } });
  if (!res.ok) return { res, text: '', hasBom: false };
  const bytes = new Uint8Array(await res.arrayBuffer());
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return { res, text: new TextDecoder('utf-8').decode(bytes), hasBom };
}

for (const type of TYPES) {
  const { res, text, hasBom } = await download(type, owner);
  const body = res.ok ? text : (await res.json()).error;
  const lines = res.ok ? body.trim().split('\r\n').length : 0;
  check(
    `${type}: ดาวน์โหลดได้ (${lines} บรรทัด)`,
    res.ok && hasBom && lines >= 1,
    `HTTP ${res.status} bom=${hasBom} ${String(body).slice(0, 100)}`
  );
  if (res.ok) {
    const cd = res.headers.get('content-disposition') ?? '';
    check(`${type}: ตั้งชื่อไฟล์ให้ดาวน์โหลด`, cd.includes('attachment') && cd.includes(`${type}`), cd);
  }
}

const badType = await fetch(`${BASE}/api/export?type=ไม่มีจริง`, { headers: { cookie: owner } });
check('ชุดข้อมูลที่ไม่รู้จัก ตอบ 400', badType.status === 400, `HTTP ${badType.status}`);

// ---- 3. สิทธิ์ -----------------------------------------------------------------
console.log('\n3) สิทธิ์');
if (staff) {
  const denied = await fetch(`${BASE}/api/export?type=sales`, { headers: { cookie: staff } });
  check('พนักงานทั่วไปดาวน์โหลดเอกสารขายไม่ได้', denied.status === 403, `HTTP ${denied.status}`);

  const { res: own, hasBom: ownBom } = await download('expenses', staff);
  check('พนักงานดาวน์โหลดเบิกจ่ายของตัวเองได้', own.ok, `HTTP ${own.status}`);

  const employees = await fetch(`${BASE}/api/export?type=employees`, { headers: { cookie: staff } });
  if (employees.ok) {
    const text = await employees.text();
    check('ไฟล์พนักงานของคนทั่วไปไม่มีคอลัมน์เงินเดือน', !text.split('\r\n')[0].includes('เงินเดือน'));
  } else {
    check('พนักงานทั่วไปดาวน์โหลดรายชื่อพนักงานไม่ได้', employees.status === 403, `HTTP ${employees.status}`);
  }

  check('ไฟล์ของพนักงานเปิดใน Excel ได้ (มี BOM)', ownBom);
} else {
  console.log('  – ข้าม (เข้าสู่ระบบด้วยบัญชีพนักงานไม่ได้)');
}

const anon = await fetch(`${BASE}/api/export?type=sales`);
check('ไม่ได้เข้าสู่ระบบ ดาวน์โหลดไม่ได้', anon.status === 401, `HTTP ${anon.status}`);

// ---- 4. ข้อมูลอ่อนไหว ------------------------------------------------------------
console.log('\n4) ข้อมูลอ่อนไหว');
const { text: emp } = await download('employees', owner);
check('ไฟล์พนักงานไม่มีเลขบัตรประชาชน', !emp.includes('เลขบัตรประชาชน'));
check('ไฟล์พนักงานไม่มีเลขบัญชีธนาคาร', !emp.includes('เลขบัญชี'));
check('เจ้าของเห็นคอลัมน์เงินเดือน', emp.split('\r\n')[0].includes('เงินเดือน'));

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
