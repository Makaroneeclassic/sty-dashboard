/**
 * ตรวจการสร้างโฟลเดอร์และการดูตัวอย่างไฟล์ในหน้าเอกสาร
 *   node scripts/check-drive-preview.mjs
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { fileKind, KIND_META } from '../lib/drive.js';
import { putObject, deleteObject } from '../lib/storage.js';
import { buildDocx } from '../lib/office.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

// ---- 1. การจำแนกชนิดไฟล์ (ตัวตัดสินว่าจะแสดงตัวอย่างแบบไหน) ----------------
console.log('\n1) จำแนกชนิดไฟล์');
check('รูปภาพ', fileKind('image/jpeg', 'a.jpg') === 'image');
check('PDF', fileKind('application/pdf', 'a.pdf') === 'pdf');
check('เอกสาร Word', fileKind('', 'สัญญา.docx') === 'doc');
check('ตาราง Excel', fileKind('', 'ยอดขาย.xlsx') === 'sheet');
check('ไฟล์ export แบบ CSV นับเป็นตาราง', fileKind('text/csv', 'export.csv') === 'sheet');
check('ไฟล์บีบอัด', fileKind('', 'a.zip') === 'archive');
check('ทุกชนิดมีป้ายชื่อไทย', ['image', 'pdf', 'doc', 'sheet', 'archive', 'file'].every((k) => KIND_META[k]?.label));

// ---- 2. ยิงจริง -------------------------------------------------------------
console.log('\n2) สร้างโฟลเดอร์และดูตัวอย่างจริง');
const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'Drive2569test';
const hash = await bcrypt.hash(PASSWORD, 10);
await db.query(`DELETE FROM users WHERE email LIKE 'drivechk-%@example.com'`);
const { rows: [company] } = await db.query(`SELECT id FROM companies WHERE "isActive" ORDER BY code LIMIT 1`);

const email = `drivechk-${stamp}@example.com`;
const { rows: [user] } = await db.query(
  `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
   VALUES (gen_random_uuid(), $1, $2, 'ทดสอบไดรฟ์', 'admin', 'active', $3, now(), now())
   RETURNING id`,
  [company.id, email, hash]
);

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password: PASSWORD }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');

if (!cookie) {
  console.error('เข้าสู่ระบบด้วยบัญชีทดสอบไม่สำเร็จ');
  await db.end();
  process.exitCode = 1;
} else {
  const call = (path, init = {}) =>
    fetch(`${BASE}${path}`, {
      ...init,
      headers: { cookie, ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) },
    });
  const json = async (res) => ({ status: res.status, body: await res.json().catch(() => ({})) });

  const keys = [];
  const nodeIds = [];

  // --- 2.1 สร้างโฟลเดอร์ ---
  const folder = await json(await call('/api/drive', {
    method: 'POST',
    body: JSON.stringify({ kind: 'folder', name: `โฟลเดอร์ทดสอบ ${stamp}` }),
  }));
  check('สร้างโฟลเดอร์ได้', folder.status === 201 || folder.status === 200, `HTTP ${folder.status} ${folder.body.error ?? ''}`);
  const folderId = folder.body.folder?.id ?? folder.body.node?.id ?? folder.body.id;
  check('ได้ id ของโฟลเดอร์กลับมา', Boolean(folderId), JSON.stringify(folder.body).slice(0, 150));
  if (folderId) nodeIds.push(folderId);

  const noName = await json(await call('/api/drive', {
    method: 'POST', body: JSON.stringify({ kind: 'folder', name: '   ' }),
  }));
  check('ชื่อโฟลเดอร์ว่าง ถูกปฏิเสธ', noName.status === 400, `HTTP ${noName.status}`);

  // --- 2.2 อัปโหลดไฟล์สามชนิดแล้วขอดูตัวอย่าง ---
  async function addFile(title, buffer, mimeType) {
    const target = await json(await call('/api/files/target', {
      method: 'POST',
      body: JSON.stringify({ filename: title, contentType: mimeType, category: 'general' }),
    }));
    await putObject(target.body.key, buffer, mimeType);
    keys.push(target.body.key);

    const saved = await json(await call('/api/drive', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'file', title, storageKey: target.body.key,
        mimeType, fileSize: buffer.length, folderId,
      }),
    }));
    const id = saved.body.file?.id ?? saved.body.node?.id ?? saved.body.id;
    if (id) nodeIds.push(id);
    return { status: saved.status, id, body: saved.body };
  }

  // ข้อความล้วน — ตรวจว่าเนื้อหาถูกอ่านกลับมาครบ
  const textFile = await addFile(
    `บันทึกทดสอบ-${stamp}.txt`,
    Buffer.from('บรรทัดแรกของไฟล์ทดสอบ\nบรรทัดที่สอง', 'utf8'),
    'text/plain'
  );
  check('อัปโหลดไฟล์ข้อความเข้าไดรฟ์ได้', Boolean(textFile.id), JSON.stringify(textFile.body).slice(0, 150));

  const textPreview = await json(await call(`/api/drive/${textFile.id}/preview`));
  check('ดูตัวอย่างไฟล์ข้อความได้', textPreview.status === 200, `HTTP ${textPreview.status} ${textPreview.body.error ?? ''}`);
  check('เนื้อหาที่อ่านกลับมาถูกต้อง', textPreview.body.text?.includes('บรรทัดแรกของไฟล์ทดสอบ'));

  // Word — ต้องแกะข้อความออกจาก .docx ได้เอง ไม่ส่งไฟล์ออกนอกระบบ
  const docx = buildDocx({ title: `เอกสารทดสอบ ${stamp}`, markdown: '# หัวเรื่อง\n\nเนื้อหาในเอกสารเวิร์ด' });
  const docFile = await addFile(
    `เอกสารทดสอบ-${stamp}.docx`,
    Buffer.isBuffer(docx) ? docx : Buffer.from(docx),
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
  check('อัปโหลดไฟล์ Word ได้', Boolean(docFile.id));
  const docPreview = await json(await call(`/api/drive/${docFile.id}/preview`));
  check('ดูตัวอย่างไฟล์ Word ได้', docPreview.status === 200, `HTTP ${docPreview.status} ${docPreview.body.error ?? ''}`);
  check('อ่านข้อความในเอกสารเวิร์ดออก', docPreview.body.text?.includes('เนื้อหาในเอกสารเวิร์ด'),
    String(docPreview.body.text ?? '').slice(0, 120));

  // รูป — ต้องไม่ต้องพึ่ง endpoint นี้ (เปิดจาก URL ตรงได้)
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  const imgFile = await addFile(`รูปทดสอบ-${stamp}.png`, png, 'image/png');
  check('อัปโหลดรูปได้', Boolean(imgFile.id));
  const imgPreview = await json(await call(`/api/drive/${imgFile.id}/preview`));
  check('รูปไม่ต้องใช้ endpoint แกะข้อความ', imgPreview.status === 415, `HTTP ${imgPreview.status}`);

  const detail = await json(await call(`/api/drive/${imgFile.id}`));
  check('ขอ URL สำหรับแสดงรูปได้', detail.status === 200 && Boolean(detail.body.downloadUrl));

  // --- 2.3 สิทธิ์ ---
  const otherEmail = `drivechk-other-${stamp}@example.com`;
  await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, 'ทดสอบไดรฟ์ (อีกคน)', 'employee', 'active', $3, now(), now())`,
    [company.id, otherEmail, hash]
  );
  const otherLogin = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: otherEmail, password: PASSWORD }),
  });
  const otherCookie = (otherLogin.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  const sneak = await fetch(`${BASE}/api/drive/${textFile.id}/preview`, { headers: { cookie: otherCookie } });
  check('คนอื่นแอบดูตัวอย่างไฟล์ส่วนตัวไม่ได้', [401, 403, 404].includes(sneak.status), `HTTP ${sneak.status}`);

  // --- 2.4 หน้าจอ ---
  const page = await call('/documents');
  const html = Buffer.from(await page.arrayBuffer()).toString('utf8');
  check('หน้าเอกสารเปิดได้', page.status === 200, `HTTP ${page.status}`);

  // ---- เก็บกวาด ----
  for (const id of nodeIds) {
    await db.query(`DELETE FROM document_shares WHERE "documentId" = $1 OR "folderId" = $1`, [id]).catch(() => {});
    await db.query(`DELETE FROM documents WHERE id = $1`, [id]).catch(() => {});
    await db.query(`DELETE FROM document_folders WHERE id = $1`, [id]).catch(() => {});
  }
  for (const key of keys) await deleteObject(key).catch(() => {});
  await db.query(`DELETE FROM audit_logs WHERE "userId" = $1`, [user.id]).catch(() => {});
  await db.query(`DELETE FROM users WHERE email LIKE 'drivechk-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
