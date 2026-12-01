/**
 * ตรวจการอัปโหลดโลโก้บริษัท และการแสดงโลโก้ที่มุมซ้ายบนของระบบ
 *   node scripts/check-company-logo.mjs
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { isPhotoKey, photoUrl, PHOTO_PURPOSES, validatePhoto } from '../lib/photos.js';
import { deleteObject } from '../lib/storage.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

// PNG 1×1 พิกเซล — เล็กที่สุดที่ยังเป็นไฟล์ PNG ที่ถูกต้อง
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

console.log('\n1) กติกาของรูป');
check('มี purpose สำหรับโลโก้บริษัท', Boolean(PHOTO_PURPOSES.company));
check('โลโก้ใช้สิทธิ์เดียวกับการแก้ข้อมูลบริษัท', PHOTO_PURPOSES.company?.permission === 'company.profile.edit');
check('โลโก้เก็บแยกโฟลเดอร์ของตัวเอง', PHOTO_PURPOSES.company?.category === 'photos/company');
check('รับเฉพาะไฟล์รูป', validatePhoto({ mimeType: 'application/pdf', size: 100 }) !== null);
check('ไฟล์ใหญ่เกินถูกปฏิเสธ', validatePhoto({ mimeType: 'image/png', size: 20 * 1024 * 1024 }) !== null);
check('PNG ขนาดปกติผ่าน', validatePhoto({ mimeType: 'image/png', size: 5000 }) === null);
check('key ของบริษัทอื่นไม่ผ่านการตรวจ', isPhotoKey('company/aaa/photos/company/x.png', 'bbb') === false);
check('ลิงก์รูปชี้ผ่าน route ของระบบเอง', photoUrl('company/a/photos/company/x.png').startsWith('/api/files/'));
check('ไม่มี key ก็ไม่มีลิงก์', photoUrl(null) === null);

console.log('\n2) อัปโหลดจริง');
const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'Logo2569test';
const hash = await bcrypt.hash(PASSWORD, 10);
await db.query(`DELETE FROM users WHERE email LIKE 'logotest-%@example.com'`);
const { rows: [company] } = await db.query(
  `SELECT id, name, "logoKey" FROM companies WHERE "isActive" ORDER BY code LIMIT 1`
);
const originalLogo = company.logoKey;

const makeUser = async (role) => {
  const email = `logotest-${role}-${stamp}@example.com`;
  await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, now(), now())`,
    [company.id, email, `ทดสอบโลโก้ (${role})`, role, hash]
  );
  return email;
};
const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

const adminCookie = await login(await makeUser('admin'));
const staffCookie = await login(await makeUser('employee'));

if (!adminCookie || !staffCookie) {
  console.error('เข้าสู่ระบบด้วยบัญชีทดสอบไม่สำเร็จ');
  await db.end();
  process.exitCode = 1;
} else {
  const upload = async (cookie, purpose, bytes = PNG, filename = 'logo.png', type = 'image/png') => {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type }), filename);
    form.append('purpose', purpose);
    const res = await fetch(`${BASE}/api/uploads/photo`, { method: 'POST', headers: { cookie }, body: form });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  const staffTry = await upload(staffCookie, 'company');
  check('พนักงานทั่วไปอัปโหลดโลโก้ไม่ได้', staffTry.status === 403, `HTTP ${staffTry.status}`);

  const badType = await upload(adminCookie, 'company', Buffer.from('ไม่ใช่รูป'), 'a.pdf', 'application/pdf');
  check('อัปโหลดไฟล์ที่ไม่ใช่รูปไม่ได้', badType.status === 400, `HTTP ${badType.status}`);

  const uploaded = await upload(adminCookie, 'company');
  check('อัปโหลดโลโก้สำเร็จ', uploaded.status === 201, `HTTP ${uploaded.status} ${uploaded.body.error ?? ''}`);
  check('key อยู่ในโฟลเดอร์โลโก้ของบริษัทนี้', isPhotoKey(uploaded.body.key, company.id));
  check('ได้ลิงก์สำหรับแสดงรูปกลับมา', uploaded.body.url?.startsWith('/api/files/'));

  console.log('\n3) บันทึกลงโปรไฟล์บริษัท');
  const patch = (cookie, body) =>
    fetch(`${BASE}/api/companies/${company.id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const foreign = await patch(adminCookie, {
    logoKey: 'company/00000000-0000-0000-0000-000000000000/photos/company/x.png',
  });
  check('ใส่ key ของบริษัทอื่นไม่ได้', foreign.status === 400, `HTTP ${foreign.status}`);

  const saved = await patch(adminCookie, { logoKey: uploaded.body.key });
  const savedBody = await saved.json();
  check('บันทึกโลโก้ลงบริษัทได้', saved.status === 200, `HTTP ${saved.status} ${savedBody.error ?? ''}`);
  check('ค่าที่บันทึกตรงกับไฟล์ที่อัปโหลด', savedBody.company?.logoKey === uploaded.body.key);

  console.log('\n4) แสดงผล');
  const home = await fetch(`${BASE}/`, { headers: { cookie: adminCookie } });
  const html = Buffer.from(await home.arrayBuffer()).toString('utf8');
  check('หน้าแรกเปิดได้', home.status === 200, `HTTP ${home.status}`);
  check('มุมซ้ายบนแสดงโลโก้ที่อัปโหลด', html.includes(photoUrl(uploaded.body.key)));

  const file = await fetch(`${BASE}${uploaded.body.url}`, { headers: { cookie: adminCookie } });
  check('เปิดไฟล์โลโก้ผ่านระบบได้', file.status === 200, `HTTP ${file.status}`);

  const settings = await fetch(`${BASE}/settings/company`, { headers: { cookie: adminCookie } });
  const settingsHtml = Buffer.from(await settings.arrayBuffer()).toString('utf8');
  check('หน้าข้อมูลบริษัทมีช่องอัปโหลดโลโก้', settingsHtml.includes('โลโก้บริษัท'));

  const cleared = await patch(adminCookie, { logoKey: '' });
  check('เอาโลโก้ออกได้', cleared.status === 200 && (await cleared.json()).company?.logoKey === null);

  const homeAfter = await fetch(`${BASE}/`, { headers: { cookie: adminCookie } });
  const htmlAfter = Buffer.from(await homeAfter.arrayBuffer()).toString('utf8');
  check('เอาโลโก้ออกแล้วกลับไปใช้อักษรย่อ', !htmlAfter.includes(photoUrl(uploaded.body.key)));

  // ---- เก็บกวาด: คืนค่าโลโก้เดิมและลบไฟล์ทดสอบ ----
  await deleteObject(uploaded.body.key).catch(() => {});
  await db.query(`UPDATE companies SET "logoKey" = $1 WHERE id = $2`, [originalLogo, company.id]);
  await db.query(`DELETE FROM audit_logs WHERE "entityId" = $1 AND action = 'company.profile.update'
                    AND "createdAt" > now() - interval '5 minutes'`, [company.id]);
  await db.query(`DELETE FROM users WHERE email LIKE 'logotest-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
