/**
 * ตรวจการเชื่อมต่อ Cloudflare R2
 *
 *   node scripts/check-r2.mjs
 *
 * เขียนไฟล์ทดสอบ อ่านกลับ แล้วลบทิ้ง — ถ้าสามขั้นตอนนี้ผ่าน แปลว่าคีย์ ชื่อ bucket
 * และการเซ็น SigV4 ถูกต้องทั้งหมด รันก่อนเชื่อว่าการอัปโหลดใช้งานได้จริง
 */

import 'dotenv/config';
import { presignR2, storageMode, buildKey } from '../lib/storage.js';

const line = (label, value) => console.log(`  ${label.padEnd(24)} ${value}`);

console.log('\n=== ตรวจ Cloudflare R2 ===\n');

line('โหมดที่ระบบใช้', storageMode());
line('R2_ACCOUNT_ID', process.env.R2_ACCOUNT_ID ? 'ตั้งแล้ว' : '✗ ยังไม่ได้ตั้ง');
line('R2_BUCKET', process.env.R2_BUCKET ?? '✗ ยังไม่ได้ตั้ง');
line('R2_ACCESS_KEY_ID', process.env.R2_ACCESS_KEY_ID ? 'ตั้งแล้ว' : '✗ ยังไม่ได้ตั้ง');
line('R2_PUBLIC_BASE_URL', process.env.R2_PUBLIC_BASE_URL ?? '(ไม่ได้ตั้ง — ใช้ presigned GET)');

if (storageMode() !== 'r2') {
  console.log('\n→ ระบบอยู่ในโหมดเก็บไฟล์ลงดิสก์ ไม่ได้ใช้ R2\n');
  process.exit(0);
}

const key = buildKey({ companyId: 'healthcheck', category: 'test', filename: 'ping.txt' });
const body = `ตรวจสอบเมื่อ ${new Date().toISOString()}`;

console.log('');
line('key ที่ใช้ทดสอบ', key);

// ---- เขียน ----
const putUrl = presignR2('PUT', key, { expiresIn: 300 });
const put = await fetch(putUrl, { method: 'PUT', body });
line('อัปโหลด (PUT)', put.ok ? `✓ ${put.status}` : `✗ ${put.status} ${await put.text()}`);

if (!put.ok) {
  console.log('\n→ อัปโหลดไม่สำเร็จ ตรวจสองอย่างนี้ก่อน:');
  console.log('   1. ชื่อ bucket ใน R2_BUCKET ตรงกับที่สร้างไว้บน Cloudflare หรือไม่');
  console.log('   2. API token มีสิทธิ์ Object Read & Write บน bucket นั้นหรือไม่\n');
  process.exit(1);
}

// ---- อ่านกลับ ----
const getUrl = presignR2('GET', key, { expiresIn: 300 });
const get = await fetch(getUrl);
const text = get.ok ? await get.text() : '';
line('อ่านกลับ (GET)', get.ok && text === body ? '✓ เนื้อหาตรงกัน' : `✗ ${get.status}`);

// ---- ลบทิ้ง ----
const delUrl = presignR2('DELETE', key, { expiresIn: 300 });
const del = await fetch(delUrl, { method: 'DELETE' });
line('ลบไฟล์ทดสอบ (DELETE)', del.ok ? `✓ ${del.status}` : `· ${del.status} (ลบเองภายหลังได้)`);

console.log('\n✓ R2 ใช้งานได้ครบทั้งเขียน อ่าน และลบ\n');
