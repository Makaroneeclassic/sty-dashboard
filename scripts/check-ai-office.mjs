/**
 * ตรวจการทำเอกสารของผู้ช่วย AI และการแนบไฟล์เอกสาร
 *   node scripts/check-ai-office.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import { buildDocx, extractText, safeFileName, MAX_EXTRACTED_CHARS } from '../lib/office.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

const MARKDOWN = `# บันทึกข้อความ เรื่อง ปรับเวลาเข้างาน

## เรียน พนักงานทุกท่าน

ตามที่บริษัทได้พิจารณาแล้วนั้น จึงขอแจ้ง **การปรับเวลาเข้างาน** ดังนี้

1. เวลาเข้างานใหม่ 09.30 น.
2. เวลาเลิกงาน 18.30 น.

- มีผลตั้งแต่ 1 กันยายน 2569
- พนักงานที่ทำงานเป็นกะ *ไม่ได้รับผลกระทบ*

| หัวข้อ | เดิม | ใหม่ |
| --- | --- | --- |
| เวลาเข้างาน | 09.00 น. | 09.30 น. |
| เวลาเลิกงาน | 18.00 น. | 18.30 น. |

---

> จึงเรียนมาเพื่อทราบ

ลงชื่อ [ผู้มีอำนาจลงนาม]`;

// ---- 1. สร้างไฟล์ Word ----------------------------------------------------------
console.log('\n1) สร้างไฟล์ Word (.docx)');
const docx = buildDocx({ title: 'บันทึกข้อความ', markdown: MARKDOWN, footer: 'สร้างจากผู้ช่วย AI' });

check('ได้ไฟล์ออกมาเป็นไบต์', Buffer.isBuffer(docx) && docx.length > 1000, `${docx?.length} ไบต์`);
check('เป็นไฟล์ ZIP ที่ถูกต้อง (PK header)', docx[0] === 0x50 && docx[1] === 0x4b);
check('มี central directory ปิดท้าย', docx.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06])));

// อ่านกลับด้วยตัวแกะของเราเอง = ไฟล์ที่เขียนออกไปอ่านกลับได้จริง
const back = extractText({
  buffer: docx,
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  filename: 'test.docx',
});
check('อ่านไฟล์ที่สร้างเองกลับมาได้', !back.error, back.error);
check('เนื้อหาหัวเรื่องอยู่ครบ', back.text?.includes('ปรับเวลาเข้างาน'));
check('รายการมีลำดับอยู่ครบ', back.text?.includes('เวลาเข้างานใหม่ 09.30 น.'));
check('ตารางถูกแปลงเป็นเนื้อหาด้วย', back.text?.includes('09.00 น.') && back.text?.includes('18.30 น.'));
check('ตัวหนาไม่ทำให้ข้อความหาย', back.text?.includes('การปรับเวลาเข้างาน'));
check('ข้อความในเครื่องหมายคำพูดยังอยู่', back.text?.includes('จึงเรียนมาเพื่อทราบ'));
check('ชื่อไฟล์ภาษาไทยปลอดภัย', safeFileName('บันทึก/ข้อความ: ทดสอบ', 'docx') === 'บันทึก ข้อความ ทดสอบ.docx');

// ---- 2. แกะข้อความจากไฟล์ที่แนบ ------------------------------------------------------
console.log('\n2) อ่านไฟล์เอกสารที่แนบเข้ามา');
const plain = extractText({ buffer: Buffer.from('บรรทัดหนึ่ง\nบรรทัดสอง', 'utf8'), mimeType: 'text/plain', filename: 'a.txt' });
check('ไฟล์ .txt อ่านได้', plain.text === 'บรรทัดหนึ่ง\nบรรทัดสอง', JSON.stringify(plain).slice(0, 120));

const csv = extractText({ buffer: Buffer.from('ชื่อ,ยอด\nสมชาย,1200', 'utf8'), mimeType: 'text/csv', filename: 'a.csv' });
check('ไฟล์ .csv อ่านได้', csv.text?.includes('สมชาย,1200'));

const legacy = extractText({ buffer: Buffer.from('anything'), mimeType: 'application/msword', filename: 'old.doc' });
check('ไฟล์ .doc รุ่นเก่า บอกวิธีแก้ให้ชัด', legacy.error?.includes('บันทึกเป็น'), legacy.error);

const broken = extractText({ buffer: Buffer.from('ไม่ใช่ zip'), mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', filename: 'x.docx' });
check('ไฟล์เสีย ไม่ทำให้ระบบล้ม', Boolean(broken.error), JSON.stringify(broken).slice(0, 120));

const empty = extractText({ buffer: Buffer.from('   \n  ', 'utf8'), mimeType: 'text/plain', filename: 'blank.txt' });
check('ไฟล์ว่าง บอกว่าไม่มีข้อความให้อ่าน', Boolean(empty.error));

const huge = extractText({
  buffer: Buffer.from('ก'.repeat(MAX_EXTRACTED_CHARS + 5000), 'utf8'),
  mimeType: 'text/plain',
  filename: 'big.txt',
});
check('ไฟล์ยาวเกิน ถูกตัดและติดธงไว้', huge.truncated === true && huge.text.length === MAX_EXTRACTED_CHARS);

// ---- 3. ยิงจริงผ่าน API -----------------------------------------------------------
console.log('\n3) เรียกผ่าน API');
const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: TEST_OWNER.email, password: TEST_OWNER.password }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');

const docRes = await fetch(`${BASE}/api/ai/document`, {
  method: 'POST',
  headers: { cookie, 'content-type': 'application/json' },
  body: JSON.stringify({ content: MARKDOWN, format: 'docx' }),
});
check('สร้างไฟล์ผ่าน API ได้', docRes.ok, `HTTP ${docRes.status}`);
if (docRes.ok) {
  const bytes = Buffer.from(await docRes.arrayBuffer());
  check('ชนิดไฟล์เป็น Word', (docRes.headers.get('content-type') ?? '').includes('wordprocessingml'));
  check('ตั้งชื่อไฟล์จากหัวเรื่องแรก', decodeURIComponent(docRes.headers.get('content-disposition') ?? '').includes('บันทึกข้อความ'));
  check('ไฟล์ที่ได้เปิดได้จริง', extractText({ buffer: bytes, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }).text?.includes('09.30'));
}

const emptyDoc = await fetch(`${BASE}/api/ai/document`, {
  method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ content: '  ' }),
});
check('เนื้อหาว่าง ถูกปฏิเสธ', emptyDoc.status === 400, `HTTP ${emptyDoc.status}`);

const anon = await fetch(`${BASE}/api/ai/document`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: MARKDOWN }),
});
check('ไม่ได้เข้าสู่ระบบ สร้างไฟล์ไม่ได้', anon.status === 401, `HTTP ${anon.status}`);

const md = await fetch(`${BASE}/api/ai/document`, {
  method: 'POST', headers: { cookie, 'content-type': 'application/json' },
  body: JSON.stringify({ content: MARKDOWN, format: 'md' }),
});
check('บันทึกเป็น Markdown ได้ด้วย', md.ok && (md.headers.get('content-type') ?? '').includes('markdown'), `HTTP ${md.status}`);

// ---- 4. แนบไฟล์เอกสารในห้องแชท -------------------------------------------------------
console.log('\n4) แนบไฟล์เอกสารในห้องแชท');
const convoRes = await fetch(`${BASE}/api/ai/conversations`, {
  method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({}),
});
const convo = await convoRes.json();
const conversationId = convo.conversation?.id;
check('เปิดห้องแชททดสอบได้', Boolean(conversationId), JSON.stringify(convo).slice(0, 160));

if (conversationId) {
  const upload = async (name, type, data) => {
    const form = new FormData();
    form.append('file', new Blob([data], { type }), name);
    form.append('conversationId', conversationId);
    const res = await fetch(`${BASE}/api/ai/attachments`, { method: 'POST', headers: { cookie }, body: form });
    return { res, data: await res.json() };
  };

  const wordFile = await upload(
    'บันทึก.docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    docx
  );
  check('แนบไฟล์ Word ได้', wordFile.res.status === 201, JSON.stringify(wordFile.data).slice(0, 200));
  check('ระบบแกะข้อความจากไฟล์ให้', wordFile.data.text?.includes('ปรับเวลาเข้างาน'), String(wordFile.data.text).slice(0, 80));
  check('บอกจำนวนตัวอักษรที่อ่านได้', Number(wordFile.data.characters) > 50);

  const textFile = await upload('รายการ.csv', 'text/csv', 'ชื่อ,ยอด\nสมชาย,1200');
  check('แนบไฟล์ .csv ได้', textFile.res.status === 201 && textFile.data.text?.includes('สมชาย'));

  const legacyFile = await upload('เก่า.doc', 'application/msword', 'binary junk');
  check('ไฟล์ .doc รุ่นเก่า ถูกปฏิเสธพร้อมบอกวิธี', legacyFile.res.status === 400 && legacyFile.data.error?.includes('.docx'), legacyFile.data.error);

  const exe = await upload('virus.exe', 'application/x-msdownload', 'MZ');
  check('ไฟล์ชนิดที่ไม่รองรับ ถูกปฏิเสธ', exe.res.status === 400, `HTTP ${exe.res.status}`);

  await fetch(`${BASE}/api/ai/conversations/${conversationId}`, { method: 'DELETE', headers: { cookie } });
  console.log('  – ลบห้องแชททดสอบแล้ว');
}

// ---- 5. หน้าเว็บ ------------------------------------------------------------------
console.log('\n5) หน้าเว็บ');
const page = await (await fetch(`${BASE}/ai`, { headers: { cookie } })).text();
check('มีปุ่มแนบไฟล์เอกสาร', page.includes('แนบไฟล์เอกสาร'));
check('มีตัวอย่างคำสั่งร่างเอกสาร', page.includes('ร่างเอกสารงานออฟฟิศ'));

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
