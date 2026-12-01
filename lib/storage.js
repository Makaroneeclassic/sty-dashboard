/**
 * Document + video storage (§7).
 *
 * Two modes, chosen by whether R2 credentials are present:
 *
 *   r2    — the browser uploads straight to Cloudflare R2 with a presigned PUT,
 *           so large video files never pass through this Node process. The
 *           signature is AWS SigV4, implemented here with node:crypto rather
 *           than pulling in the whole AWS SDK for two endpoints.
 *   local — files are written under LOCAL_UPLOAD_DIR and served from
 *           /api/files/[...key]. Development only: no CDN, no lifecycle rules.
 *
 * Storage keys are `company/<companyId>/<category>/<uuid>.<ext>` so a key can
 * always be traced back to its tenant, and a stray key from another company is
 * visible at a glance.
 */

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { mkdir, writeFile, readFile, unlink } from 'fs/promises';
import path from 'path';

const REGION = 'auto'; // R2 always signs with region "auto"
const SERVICE = 's3';

export function storageMode() {
  return process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && process.env.R2_ACCOUNT_ID
    ? 'r2'
    : 'local';
}

/** `company/<id>/videos/9f3c….mp4` */
export function buildKey({ companyId, category = 'general', filename, contentType }) {
  const fromName = path.extname(filename || '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);

  /**
   * ไม่มีนามสกุลในชื่อไฟล์ก็ยังต้องได้นามสกุลบน key
   *
   * ผู้ใช้ตั้งชื่อไฟล์เองโดยไม่มีนามสกุลได้ (เช่นเปลี่ยนชื่อรูปในเครื่องเป็นชื่อไทยล้วน)
   * key ที่ไม่มีนามสกุลจะเปิดดูไม่ได้ในภายหลัง เพราะทั้ง mimeFromKey และตัวแสดงไฟล์
   * ใช้ปลายทางของ key เป็นตัวบอกว่าไฟล์เป็น PDF หรือรูป
   */
  const ext = fromName || extFromContentType(contentType);
  return `company/${companyId}/${category}/${randomUUID()}${ext}`;
}

function extFromContentType(contentType) {
  return {
    'application/pdf': '.pdf',
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/heic': '.heic',
    'image/gif': '.gif',
    'video/mp4': '.mp4',
    'video/quicktime': '.mov',
  }[String(contentType || '').toLowerCase()] ?? '';
}

// ---------- SigV4 -------------------------------------------------------------

const hmac = (key, data) => createHmac('sha256', key).update(data, 'utf8').digest();
const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

function signingKey(secret, dateStamp) {
  const kDate = hmac(`AWS4${secret}`, dateStamp);
  const kRegion = hmac(kDate, REGION);
  const kService = hmac(kRegion, SERVICE);
  return hmac(kService, 'aws4_request');
}

function encodeKey(key) {
  return key.split('/').map(encodeURIComponent).join('/');
}

/**
 * Presigned URL for a single-part PUT or GET.
 * @param {'PUT'|'GET'} method
 * @param {number} expiresIn seconds
 */
export function presignR2(method, key, { expiresIn = 900, query = {} } = {}) {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKey = process.env.R2_ACCESS_KEY_ID;
  const secretKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET;
  if (!accountId || !accessKey || !secretKey || !bucket) {
    throw new Error('R2 credentials are incomplete');
  }

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ''); // 20260818T101500Z
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${REGION}/${SERVICE}/aws4_request`;
  const canonicalUri = `/${bucket}/${encodeKey(key)}`;

  const params = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKey}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresIn),
    'X-Amz-SignedHeaders': 'host',
    ...query,
  };
  const canonicalQuery = Object.keys(params)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`)
    .join('&');

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signature = createHmac('sha256', signingKey(secretKey, dateStamp))
    .update(stringToSign, 'utf8')
    .digest('hex');

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

// ---------- ลายเซ็นของ key ที่ระบบออกให้ (ทางอัปโหลดผ่านเซิร์ฟเวอร์) ----------

/**
 * key ที่ /api/files/target ออกให้ถูกเซ็นไว้ — ทางอัปโหลดผ่านเซิร์ฟเวอร์ (/api/files/upload)
 * จึงรู้ได้ว่า key นี้ระบบออกให้จริง ไม่ใช่ path ที่พิมพ์แก้เองใน query string
 *
 * ทำไมต้องมี: ใบเบิก/เงินทดรอง/ใบขอซื้อขอในนามบริษัทอื่นในเครือได้ ไฟล์จึงอยู่ใต้โฟลเดอร์
 * ของบริษัทเจ้าของเอกสาร ไม่ใช่ของผู้อัปโหลด — เดิมด่านเช็คแค่ว่า key ขึ้นต้นด้วยบริษัทของ
 * ผู้ใช้ พนักงาน รวย3000 ที่เบิกในนาม ออร์บิท จึงโดนตีกลับ "storage key ไม่ตรงกับบริษัทของผู้ใช้"
 * ส่วนการปล่อยให้เขียนโฟลเดอร์ไหนก็ได้คือเปิดช่องให้เขียนทับไฟล์ของบริษัทอื่นเล่น ๆ
 *
 * อายุ 1 ชั่วโมง เท่ากับ presigned URL ของ R2 ที่ออกพร้อมกัน
 */
const UPLOAD_SIG_TTL_SEC = 3600;

function uploadSecret() {
  return process.env.JWT_SECRET || process.env.R2_SECRET_ACCESS_KEY || '';
}

export function signUploadKey(key, exp = Math.floor(Date.now() / 1000) + UPLOAD_SIG_TTL_SEC) {
  const secret = uploadSecret();
  if (!secret) return null;
  const sig = createHmac('sha256', secret).update(`upload:${key}|${exp}`, 'utf8').digest('hex').slice(0, 40);
  return { exp, sig };
}

export function verifyUploadKey(key, exp, sig) {
  const e = Number(exp);
  if (!key || !sig || !Number.isFinite(e) || e < Date.now() / 1000) return false;
  const expected = signUploadKey(key, e);
  if (!expected) return false;
  // เทียบแบบเวลาคงที่ ไม่ให้เดาลายเซ็นทีละตัวจากเวลาตอบกลับได้
  const a = Buffer.from(expected.sig);
  const b = Buffer.from(String(sig));
  return a.length === b.length && timingSafeEqual(a, b);
}

function signedUploadPath(key) {
  const signed = signUploadKey(key);
  const base = `/api/files/upload?key=${encodeURIComponent(key)}`;
  return signed ? `${base}&exp=${signed.exp}&sig=${signed.sig}` : base;
}

// ---------- Public API --------------------------------------------------------

/**
 * A URL the browser can PUT the file to.
 * In local mode the browser posts to our own /api/files/upload instead.
 *
 * @returns {{mode: string, key: string, uploadUrl: string, method: string, headers?: object}}
 */
export function createUploadTarget({ companyId, category, filename, contentType }) {
  const key = buildKey({ companyId, category, filename, contentType });

  if (storageMode() === 'r2') {
    return {
      mode: 'r2',
      key,
      method: 'PUT',
      uploadUrl: presignR2('PUT', key, { expiresIn: 3600 }),
      headers: contentType ? { 'content-type': contentType } : {},
      // ทางสำรองเมื่อเบราว์เซอร์ยิงตรงไป R2 ไม่ได้ (บัคเก็ตยังไม่ได้ตั้ง CORS)
      // ส่งผ่านเซิร์ฟเวอร์ของเราเองแทน — ดู lib/upload-client.js
      fallbackUrl: signedUploadPath(key),
    };
  }

  return {
    mode: 'local',
    key,
    method: 'POST',
    uploadUrl: signedUploadPath(key),
    headers: {},
  };
}

/** A URL that renders/downloads the object. Presigned for 15 min on R2. */
export function resolveDownloadUrl(key) {
  if (!key) return null;
  if (storageMode() === 'r2') {
    const publicBase = process.env.R2_PUBLIC_BASE_URL;
    if (publicBase) return `${publicBase.replace(/\/$/, '')}/${encodeKey(key)}`;
    return presignR2('GET', key, { expiresIn: 900 });
  }
  return `/api/files/${key.split('/').map(encodeURIComponent).join('/')}`;
}

// ---------- Local-mode disk helpers ------------------------------------------

/**
 * Local mode always writes to <project>/uploads. The folder is a literal rather
 * than an env var so the bundler can scope its dependency trace to that one
 * subfolder instead of tracing the whole project. Local mode is a development
 * convenience; production uses R2, where the path never touches the filesystem.
 */
const UPLOAD_DIR = 'uploads';

function localPath(key) {
  const root = path.join(process.cwd(), UPLOAD_DIR);
  const target = path.resolve(root, key);
  // Refuse anything that escapes the upload root — the key reaches us from a
  // query string, so `../../etc` must not resolve outside.
  if (!target.startsWith(root + path.sep) && target !== root) {
    throw new Error('invalid storage key');
  }
  return target;
}

export async function writeLocal(key, buffer) {
  const target = localPath(key);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, buffer);
  return key;
}

export async function readLocal(key) {
  return readFile(localPath(key));
}

export async function deleteLocal(key) {
  try {
    await unlink(localPath(key));
  } catch {
    /* already gone */
  }
}

/** Guessed from the extension — enough for inline rendering of the common types. */
/**
 * ลบไฟล์หนึ่งไฟล์ออกจากที่เก็บ ไม่ว่าจะอยู่บน R2 หรือดิสก์
 *
 * R2 ตอบ 204 เมื่อลบสำเร็จ และตอบ 204 เหมือนกันเมื่อไฟล์ไม่มีอยู่แล้ว —
 * การลบซ้ำจึงไม่ใช่ข้อผิดพลาด ซึ่งตรงกับที่เราต้องการ
 */
export async function deleteObject(key) {
  if (!key) return;

  if (storageMode() !== 'r2') {
    await deleteLocal(key);
    return;
  }

  const res = await fetch(presignR2('DELETE', key, { expiresIn: 300 }), { method: 'DELETE' });
  if (!res.ok && res.status !== 404) {
    throw new Error(`ลบไฟล์ไม่สำเร็จ (HTTP ${res.status})`);
  }
}

/**
 * เขียนไฟล์หนึ่งไฟล์จากฝั่งเซิร์ฟเวอร์ ไม่ว่าจะไป R2 หรือดิสก์
 *
 * ต่างจาก createUploadTarget() ตรงที่ไบต์วิ่งผ่าน Node — ใช้กับไฟล์เล็กที่เซิร์ฟเวอร์
 * ถือไว้อยู่แล้ว (รูปที่อัปโหลดมาทาง multipart, ภาพที่ AI สร้าง) ไฟล์วิดีโอยังต้อง
 * อัปโหลดตรงจากเบราว์เซอร์เหมือนเดิม
 */
export async function putObject(key, buffer, contentType) {
  if (storageMode() !== 'r2') {
    await writeLocal(key, buffer);
    return key;
  }

  const res = await fetch(presignR2('PUT', key, { expiresIn: 900 }), {
    method: 'PUT',
    headers: contentType ? { 'content-type': contentType } : {},
    body: buffer,
  });
  if (!res.ok) throw new Error(`อัปโหลดไฟล์ไม่สำเร็จ (HTTP ${res.status})`);
  return key;
}

export function mimeFromKey(key) {
  const ext = path.extname(key || '').toLowerCase();
  return {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    // ไอคอนแท็บเบราว์เซอร์ — ไม่มีสองชนิดนี้แล้วไฟล์จะถูกส่งเป็น octet-stream
    // ซึ่งเบราว์เซอร์ไม่ยอมใช้เป็นไอคอน
    '.ico': 'image/x-icon',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }[ext] ?? 'application/octet-stream';
}

export const MAX_DOCUMENT_MB = 25;
export const MAX_VIDEO_MB = 2048;

/**
 * ไฟล์รูปเล็ก ๆ เป็น data URL — ใช้กับหน้าสาธารณะที่ผู้เปิดไม่ได้ล็อกอิน
 *
 * ลายเซ็นผู้มีอำนาจลงนามบนลิงก์ให้ลูกค้าเซ็น (/q) และลิงก์ให้ผู้บริหารเซ็น (/s) เดิมชี้ไป
 * /api/files/... ซึ่งต้องล็อกอิน ลูกค้าจึงเห็นช่องลายเซ็นว่าง (เจอจริง: INV-2569-0081)
 * ส่วนคนในบริษัทที่ล็อกอินอยู่เห็นปกติ เลยไม่มีใครรู้ — ฝังไฟล์ลงหน้าเลย ไม่ต้องขอสิทธิ์
 * และไม่หมดอายุแบบ presigned URL ของ R2 (หน้าที่ลูกค้าเปิดค้างไว้นาน ๆ รูปยังอยู่)
 *
 * คืน null เมื่อโหลดไม่ได้หรือไฟล์ใหญ่เกิน — หน้าเอกสารแสดงต่อได้แค่ไม่มีรูปลายเซ็น
 */
export async function inlineImage(key, { maxBytes = 1024 * 1024 } = {}) {
  if (!key) return null;
  try {
    let buffer;
    if (storageMode() === 'local') {
      buffer = await readLocal(key);
    } else {
      const res = await fetch(resolveDownloadUrl(key));
      if (!res.ok) return null;
      buffer = Buffer.from(await res.arrayBuffer());
    }
    if (!buffer?.length || buffer.length > maxBytes) return null;
    return `data:${mimeFromKey(key)};base64,${buffer.toString('base64')}`;
  } catch {
    return null;
  }
}
