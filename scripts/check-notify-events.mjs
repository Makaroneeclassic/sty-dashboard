/**
 * ตรวจการแจ้งเตือนของงานขายและงานแต่ละสายธุรกิจ
 *   node scripts/check-notify-events.mjs
 *
 * ครอบคลุมสามชั้น:
 *   1. เหตุการณ์ใหม่ถูกประกาศครบ และหน้าตั้งค่าผูกกลุ่มได้จริง (ทั้ง LINE และ Telegram)
 *   2. ข้อความ Flex ของแต่ละเหตุการณ์ประกอบได้และมีข้อมูลที่คนอ่านต้องใช้
 *   3. โค้ดฝั่ง API เรียก notify() ที่จุดที่ควรเรียกจริง
 *
 * ข้อ 3 ตรวจจากตัวโค้ดแทนการยิงงานจริง เพราะการสร้างทริป/ออเดอร์จริงทิ้งข้อมูลค้าง
 * ไว้ในระบบ — สิ่งที่ต้องกันไม่ให้พังคือ "ลืมต่อสาย notify" ซึ่งอ่านจากโค้ดเห็นได้
 */

import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  EVENT_TYPES,
  quotationCreatedFlex,
  quotationAcceptedFlex,
  cateringOrderFlex,
  vanTripFlex,
  vanJobFlex,
  projectCreatedFlex,
} from '../lib/flex.js';
import { loginAsTestOwner } from './test-login.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const ROOT = process.cwd();
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

const NEW_EVENTS = [
  'quotation_created',
  'quotation_accepted',
  'catering_order_created',
  'van_trip_created',
  'van_job_accepted',
  'van_job_closed',
];

// ---- 1. รายการเหตุการณ์ ------------------------------------------------------
console.log('\n1) เหตุการณ์ที่ผูกกลุ่มได้');
for (const key of [...NEW_EVENTS, 'project_created', 'venue_booked']) {
  const row = EVENT_TYPES.find((e) => e.key === key);
  check(`มีเหตุการณ์ ${key}`, Boolean(row), 'ไม่พบใน EVENT_TYPES');
  if (row) check(`  ${key} มีชื่อภาษาไทย`, Boolean(row.labelTh?.trim()));
}
check('คีย์ไม่ซ้ำกัน', new Set(EVENT_TYPES.map((e) => e.key)).size === EVENT_TYPES.length);

// ---- 2. ข้อความ Flex ---------------------------------------------------------
console.log('\n2) ข้อความที่ส่งเข้ากลุ่ม');

/** ข้อความ Flex ที่ใช้ได้จริงต้องมีทั้ง altText (ที่โผล่บนหน้าจอล็อก) และตัว bubble */
function wellFormed(msg) {
  return msg?.type === 'flex' && typeof msg.altText === 'string' && msg.altText.length > 0
    && msg.contents?.type === 'bubble';
}
const asText = (msg) => JSON.stringify(msg);

const quote = quotationCreatedFlex({
  docNumber: 'QT-2569-0099', customerName: 'บริษัท ทดสอบ จำกัด', amount: 12500,
  issuedBy: 'ผู้ดูแลระบบ', documentId: 'abc',
});
check('ใบเสนอราคา: รูปแบบถูกต้อง', wellFormed(quote));
check('ใบเสนอราคา: มีเลขที่เอกสารใน altText', quote.altText.includes('QT-2569-0099'));
check('ใบเสนอราคา: มียอดเงิน', asText(quote).includes('12,500'));
check('ใบเสนอราคา: มีปุ่มเปิดเอกสาร', asText(quote).includes('/sales/abc'));

const accepted = quotationAcceptedFlex({
  docNumber: 'QT-2569-0099', customerName: 'บริษัท ทดสอบ จำกัด', amount: 12500,
  acceptedByName: 'คุณสมชาย', documentId: 'abc',
});
check('ยืนยันใบเสนอราคา: รูปแบบถูกต้อง', wellFormed(accepted));
check('ยืนยันใบเสนอราคา: บอกชื่อผู้ยืนยัน', asText(accepted).includes('คุณสมชาย'));
// สีหัวการ์ดคือสิ่งที่แยกเรื่องออกจากกันในกลุ่มที่ข้อความเยอะ — ยืนยันแล้วต้องเป็นสีเขียว
check('ยืนยันใบเสนอราคา: หัวการ์ดเป็นสีอนุมัติ', asText(accepted).includes('#16A34A'));

const order = cateringOrderFlex({
  orderNo: 'OD-256908-0001', customerName: 'คุณมานี', eventDate: '2026-09-15T00:00:00.000Z',
  amount: 8000, orderId: 12,
});
check('ออเดอร์หม้อโปรด: รูปแบบถูกต้อง', wellFormed(order));
check('ออเดอร์หม้อโปรด: มีเลขออเดอร์', order.altText.includes('OD-256908-0001'));
check('ออเดอร์หม้อโปรด: มีวันจัดงาน', asText(order).includes('15 ก.ย.'));
check('ออเดอร์หม้อโปรด: ลิงก์ไปหน้าออเดอร์', asText(order).includes('/catering/12'));

const trip = vanTripFlex({
  customerName: 'คุณสมศรี', route: 'สนามบินสุวรรณภูมิ', startAt: '2026-09-20T00:00:00.000Z',
  vehicle: 'ทะเบียน 1กก 1234', amount: 4500, tripId: 7,
});
check('ทริปรถ: รูปแบบถูกต้อง', wellFormed(trip));
check('ทริปรถ: มีปลายทาง', asText(trip).includes('สนามบินสุวรรณภูมิ'));
check('ทริปรถ: ลิงก์ไปหน้างาน', asText(trip).includes('/van/7'));

const jobAccepted = vanJobFlex({ closed: false, customerName: 'คุณสมศรี', route: 'ชลบุรี', tripId: 7 });
const jobClosed = vanJobFlex({ closed: true, customerName: 'คุณสมศรี', route: 'ชลบุรี', tripId: 7 });
check('รับงานรถ: รูปแบบถูกต้อง', wellFormed(jobAccepted));
check('ปิดงานรถ: รูปแบบถูกต้อง', wellFormed(jobClosed));
// สองเหตุการณ์นี้ใช้ตัวสร้างเดียวกัน ถ้าข้อความออกมาเหมือนกันคนอ่านจะแยกไม่ออกว่างานถึงขั้นไหน
check('รับงาน/ปิดงาน อ่านแล้วแยกออกจากกัน', jobAccepted.altText !== jobClosed.altText);
check('ปิดงานรถ: หัวการ์ดเป็นสีอนุมัติ', asText(jobClosed).includes('#16A34A'));

const project = projectCreatedFlex({
  name: 'แคมเปญเปิดตัวสินค้า', clientName: 'บริษัท ลูกค้า จำกัด',
  startDate: '2026-09-01T00:00:00.000Z', endDate: '2026-10-31T00:00:00.000Z',
  budget: 250000, ownerName: 'ผู้ดูแลระบบ', projectId: 'p1',
});
check('โครงการ: รูปแบบถูกต้อง', wellFormed(project));
check('โครงการ: มีชื่อโครงการ', project.altText.includes('แคมเปญเปิดตัวสินค้า'));
check('โครงการ: มีงบประมาณ', asText(project).includes('250,000'));

// ค่าที่ขาดต้องไม่ทำให้ข้อความพัง — ออเดอร์จริงหลายใบไม่ได้กรอกครบทุกช่อง
const sparse = vanTripFlex({ customerName: 'ลูกค้า', route: 'ทริป', tripId: 1 });
check('ข้อมูลไม่ครบก็ยังส่งได้', wellFormed(sparse));
const sparseProject = projectCreatedFlex({ name: 'โครงการภายใน', projectId: 'x' });
check('โครงการที่ยังไม่กรอกงบ ก็ยังส่งได้', wellFormed(sparseProject));

// ---- 3. จุดที่ API ต้องเรียก notify ------------------------------------------
console.log('\n3) API ต่อสายแจ้งเตือนไว้จริง');
const WIRING = [
  ['app/api/sales/route.js', 'quotation_created', 'ออกใบเสนอราคา'],
  ['app/api/sales/[id]/route.js', 'quotation_accepted', 'ยืนยันใบเสนอราคา (พนักงานกด)'],
  ['app/api/public/quotation/[token]/route.js', 'quotation_accepted', 'ลูกค้าเซ็นผ่านลิงก์'],
  ['app/api/catering/orders/route.js', 'catering_order_created', 'เปิดออเดอร์หม้อโปรด'],
  ['app/api/van/trips/route.js', 'van_trip_created', 'เพิ่มทริปรถ'],
  ['app/api/van/trips/[id]/route.js', 'van_job_accepted', 'รับงานจากหน้าทริป'],
  ['app/api/van/trips/[id]/route.js', 'van_job_closed', 'ปิดงานรถ'],
  ['app/api/van/bookings/[id]/route.js', 'van_job_accepted', 'รับงานจากรายการจอง'],
  ['app/api/projects/route.js', 'project_created', 'สร้างโครงการ'],
];
for (const [file, event, what] of WIRING) {
  const src = readFileSync(join(ROOT, file), 'utf8');
  check(`${what} แจ้งเตือน`, src.includes(`'${event}'`), `${file} ไม่มี ${event}`);
}

/**
 * การแจ้งเตือนต้องไม่ทำให้คำสั่งหลักพัง
 *
 * notify() คุยกับ LINE/Telegram ผ่านเน็ต ซึ่งล่มได้ ถ้า await ไว้เฉย ๆ แล้วมันโยน
 * error ออกมา คนกดปุ่ม "ปิดงาน" จะเห็นว่างานล้มเหลวทั้งที่ปิดไปแล้วเรียบร้อย
 */
for (const file of [...new Set(WIRING.map(([f]) => f))]) {
  const src = readFileSync(join(ROOT, file), 'utf8');
  const calls = src.match(/\bnotify\(\s*\n?\s*'[a-z_]+'/g) ?? [];
  const guarded = (src.match(/\)\.catch\(\(\) => \{\}\);/g) ?? []).length;
  check(`${file}: ยิงแบบไม่ให้ล้มคำสั่งหลัก`, guarded >= calls.length, `${calls.length} จุด · กัน ${guarded}`);
}

// ---- 4. หน้าตั้งค่าเห็นเหตุการณ์ใหม่ ------------------------------------------
console.log('\n4) หน้าตั้งค่าระบบแจ้งเตือน');
const session = await loginAsTestOwner(BASE, { prefix: 'notifyev' });
try {
  const res = await fetch(`${BASE}/settings/notifications`, { headers: { cookie: session.cookie } });
  const html = await res.text();
  check('หน้าเปิดได้', res.status === 200, `HTTP ${res.status}`);
  for (const key of NEW_EVENTS) {
    const label = EVENT_TYPES.find((e) => e.key === key)?.labelTh ?? '';
    check(`เลือกผูกกลุ่มให้ "${label}" ได้`, html.includes(label));
  }

  // API ที่บันทึกการผูกกลุ่มต้องยอมรับคีย์ใหม่ ไม่งั้นหน้าจะแสดงตัวเลือกที่บันทึกไม่ได้
  const bad = await fetch(`${BASE}/api/notifications/settings`, {
    method: 'POST',
    headers: { cookie: session.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ eventType: 'ไม่มีเหตุการณ์นี้', groupId: 'x' }),
  });
  check('เหตุการณ์ที่ไม่รู้จักถูกปฏิเสธ', bad.status === 400, `HTTP ${bad.status}`);
} finally {
  await session.cleanup();
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
