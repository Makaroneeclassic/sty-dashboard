/**
 * ตรวจเส้นทางไฟล์แนบของผู้ช่วย AI แบบครบวง
 *   อัปโหลด → เห็นในประวัติ → เปิดไฟล์ได้ → ลบบทสนทนา → ไฟล์บน R2 หายจริง
 *
 *   node test-ai-files.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';
const EMAIL = process.env.LOGIN_EMAIL ?? TEST_OWNER.email;
const PASSWORD = process.env.LOGIN_PASSWORD ?? TEST_OWNER.password;

let pass = 0;
let fail = 0;
const check = (label, condition, detail) => {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
  }
};

// ---- login ------------------------------------------------------------------
const loginRes = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
const cookie = (loginRes.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
console.log(`\nเข้าสู่ระบบ: HTTP ${loginRes.status}`);
if (!loginRes.ok) {
  console.error(await loginRes.text());
  process.exit(1);
}
const api = (path, init = {}) =>
  fetch(`${BASE}${path}`, { ...init, headers: { cookie, ...(init.headers ?? {}) }, redirect: 'manual' });

// ---- 1. สร้างบทสนทนา ---------------------------------------------------------
console.log('\n1) สร้างบทสนทนา');
const convRes = await api('/api/ai/conversations', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ model: 'gemini-pro-latest' }),
});
const conv = await convRes.json();
check('สร้างห้องแชทได้', convRes.ok, JSON.stringify(conv).slice(0, 160));
const conversationId = conv.conversation?.id;

// ---- 2. อัปโหลดรูป ----------------------------------------------------------
console.log('\n2) อัปโหลดไฟล์แนบ');
// PNG 1×1 พิกเซลจริง — ไม่ใช่ไบต์มั่ว จะได้ผ่านการตรวจของ Gemini ถ้าส่งต่อ
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const form = new FormData();
form.append('file', new Blob([PNG], { type: 'image/png' }), 'dot.png');
form.append('conversationId', conversationId);
form.append('model', 'gemini-pro-latest');

const upRes = await api('/api/ai/attachments', { method: 'POST', body: form });
const up = await upRes.json();
check('อัปโหลดรูปสำเร็จ', upRes.status === 201, JSON.stringify(up).slice(0, 160));
check(
  'key อยู่ใต้ ai-temp ของห้องนี้',
  typeof up.key === 'string' && up.key.includes(`/ai-temp/${conversationId}/`),
  up.key
);

// ---- 3. ชนิดไฟล์ที่ไม่รองรับต้องถูกปฏิเสธ --------------------------------------
console.log('\n3) การตรวจไฟล์');
const badForm = new FormData();
badForm.append('file', new Blob([Buffer.from('hello')], { type: 'text/plain' }), 'note.txt');
badForm.append('conversationId', conversationId);
badForm.append('model', 'gemini-pro-latest');
const badRes = await api('/api/ai/attachments', { method: 'POST', body: badForm });
check('ไฟล์ .txt ถูกปฏิเสธ', badRes.status === 400, `HTTP ${badRes.status}`);

const pdfForm = new FormData();
pdfForm.append('file', new Blob([Buffer.from('%PDF-1.4')], { type: 'application/pdf' }), 'doc.pdf');
pdfForm.append('conversationId', conversationId);
pdfForm.append('model', 'grok-4'); // Grok อ่าน PDF ไม่ได้
const pdfRes = await api('/api/ai/attachments', { method: 'POST', body: pdfForm });
check('PDF กับโมเดลที่อ่านไม่ได้ ถูกปฏิเสธ', pdfRes.status === 400, `HTTP ${pdfRes.status}`);

// ---- 4. เปิดดูไฟล์ ----------------------------------------------------------
console.log('\n4) เปิดดูไฟล์แนบ');
const viewRes = await api(up.url);
check('เปิดไฟล์ได้ (302 ไป R2 หรือ 200 จากดิสก์)', [200, 302].includes(viewRes.status), `HTTP ${viewRes.status}`);

const strayRes = await api('/api/ai/attachments/company/x/ai-temp/y/z.png');
check('key ของบริษัทอื่นเข้าไม่ได้', [403, 404].includes(strayRes.status), `HTTP ${strayRes.status}`);

// ---- 5. ส่งข้อความพร้อมไฟล์ --------------------------------------------------
console.log('\n5) ส่งคำถามพร้อมไฟล์');
const chatRes = await api('/api/ai/chat', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    conversationId,
    content: 'ในภาพนี้มีอะไร ตอบสั้น ๆ',
    model: 'gemini-pro-latest',
    attachments: [up],
  }),
});
check('เรียก /api/ai/chat ผ่าน', chatRes.ok, `HTTP ${chatRes.status}`);
const sse = await chatRes.text();
check('สตรีมจบด้วย done', sse.includes('"done":true'), sse.slice(-160));
// โมเดลต้อง "เห็น" ไฟล์จริง ไม่ใช่แค่ route ไม่พัง — คำตอบที่เป็น error
// แปลว่า inline_data ส่งไปไม่ถูกรูปแบบ
check('โมเดลตอบกลับโดยไม่มีข้อผิดพลาด', sse.includes('"delta"') && !sse.includes('"error"'), sse.slice(0, 240));

const strayChat = await api('/api/ai/chat', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    conversationId,
    content: 'ทดสอบ',
    model: 'gemini-pro-latest',
    attachments: [{ ...up, key: 'company/other/ai-temp/other/x.png' }],
  }),
});
check('ไฟล์แนบข้ามห้องถูกปฏิเสธ', strayChat.status === 400, `HTTP ${strayChat.status}`);

// ---- 6. ประวัติต้องคืนไฟล์แนบ -------------------------------------------------
console.log('\n6) ประวัติแชท');
const threadRes = await api(`/api/ai/conversations/${conversationId}`);
const thread = await threadRes.json();
const withFile = (thread.messages ?? []).find((m) => m.attachments?.length);
check('ข้อความที่บันทึกไว้มีไฟล์แนบติดมาด้วย', Boolean(withFile), JSON.stringify(thread.messages?.[0] ?? {}).slice(0, 160));
check('ไฟล์แนบมี url ให้เปิดดู', Boolean(withFile?.attachments?.[0]?.url), JSON.stringify(withFile?.attachments ?? []));

// ---- 7. ลบบทสนทนา แล้วไฟล์ต้องหาย ---------------------------------------------
console.log('\n7) ลบประวัติแชท → ไฟล์ใน temp หายไป');
const delRes = await api(`/api/ai/conversations/${conversationId}`, { method: 'DELETE' });
check('ลบบทสนทนาได้', delRes.ok, `HTTP ${delRes.status}`);

const { pathToFileURL } = await import('node:url');
const { presignR2, storageMode } = await import(
  pathToFileURL(`${process.cwd()}/lib/storage.js`).href
).catch(() => ({}));

if (storageMode?.() === 'r2') {
  const head = await fetch(presignR2('GET', up.key, { expiresIn: 120 }));
  check('ไฟล์บน R2 ถูกลบจริง', head.status === 404, `HTTP ${head.status}`);
} else {
  console.log('  – ข้ามการตรวจ R2 (โหมด local)');
}

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
