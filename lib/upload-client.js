'use client';

/**
 * อัปโหลดไฟล์จากเบราว์เซอร์ — ใช้ร่วมกันทุกที่ที่ขอปลายทางจาก /api/files/target
 *
 * ทางหลักคือ **PUT ตรงไปยัง R2** ด้วย presigned URL ไฟล์จึงไม่ไหลผ่านเซิร์ฟเวอร์
 * แต่การยิงข้ามโดเมนแบบนั้นต้องตั้ง CORS ของบัคเก็ตให้อนุญาตโดเมนของระบบก่อน
 * ถ้ายังไม่ได้ตั้ง เบราว์เซอร์จะบล็อกคำขอตั้งแต่ก่อนออกเครื่อง แล้ว fetch โยน
 * TypeError โดยไม่มีสถานะอะไรให้ดูเลย — ผู้ใช้เห็นแค่ "อัปโหลดไม่สำเร็จ"
 *
 * จึงมีทางสำรอง: ส่งไฟล์มาที่ /api/files/upload ของเราเอง (โดเมนเดียวกัน ไม่ติด CORS)
 * แล้วให้เซิร์ฟเวอร์เขียนขึ้น R2 ต่อ ช้ากว่าเล็กน้อยแต่ทำงานได้ทันทีโดยไม่ต้องรอ
 * ให้ใครไปตั้งค่าบน Cloudflare — และยังใช้ทางตรงเมื่อ CORS ถูกตั้งแล้ว
 */

/**
 * ลายเซ็นไบต์แรกของไฟล์ → ชนิดจริง
 *
 * ใช้เมื่อเบราว์เซอร์บอกชนิดไม่ได้ ซึ่งเกิดจริงเมื่อผู้ใช้ตั้งชื่อไฟล์โดยไม่มีนามสกุล
 * (เช่นเปลี่ยนชื่อรูปเป็น "ใบกำกับภาษี แม็คโคร1") — ระบบปฏิบัติการเดาชนิดจากนามสกุล
 * เป็นหลัก พอไม่มีนามสกุล File.type จึงเป็นสตริงว่าง
 *
 * ผลที่ตามมาถ้าปล่อยไว้: ไฟล์ถูกเก็บเป็น application/octet-stream และ key ไม่มี
 * นามสกุล เวลาเปิดดูจึงไม่มีอะไรบอกได้ว่าเป็น PDF หรือรูป — ตัวแสดงผลเดาว่าเป็นรูป
 * แล้วขึ้นรูปแตก ทั้งที่ไฟล์อยู่ครบ
 */
const MAGIC = [
  { type: 'application/pdf', ext: '.pdf', bytes: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  { type: 'image/jpeg', ext: '.jpg', bytes: [0xff, 0xd8, 0xff] },
  { type: 'image/png', ext: '.png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { type: 'image/gif', ext: '.gif', bytes: [0x47, 0x49, 0x46, 0x38] },
];

/** ตรวจ WEBP/HEIC ที่ดูจากไบต์ต้นอย่างเดียวไม่พอ — ต้องดูป้ายชนิดที่ออฟเซ็ต 8 ด้วย */
function containerType(head) {
  const tag = (start, len) =>
    String.fromCharCode(...head.slice(start, start + len));
  if (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP') return { type: 'image/webp', ext: '.webp' };
  if (tag(4, 4) === 'ftyp') {
    const brand = tag(8, 4);
    if (brand.startsWith('hei') || brand.startsWith('mif')) return { type: 'image/heic', ext: '.heic' };
    if (brand.startsWith('qt')) return { type: 'video/quicktime', ext: '.mov' };
    return { type: 'video/mp4', ext: '.mp4' };
  }
  return null;
}

/**
 * หาชนิดและชื่อไฟล์ที่ควรใช้จริงก่อนขอปลายทางอัปโหลด
 *
 * คืนชื่อไฟล์ที่เติมนามสกุลให้แล้ว เพราะ key บนที่เก็บไฟล์ถูกตั้งจากนามสกุลของชื่อนี้
 * — ไฟล์ที่ไม่มีนามสกุลจะเปิดดูไม่ได้ในภายหลัง
 *
 * @param {File} file
 * @returns {Promise<{contentType: string, filename: string}>}
 */
export async function describeFile(file) {
  const name = file?.name ?? 'file';
  const hasExt = /\.[a-z0-9]{2,5}$/i.test(name);
  const declared = file?.type && file.type !== 'application/octet-stream' ? file.type : '';

  // เบราว์เซอร์บอกชนิดมาแล้วและชื่อไฟล์มีนามสกุล — ไม่ต้องอ่านไบต์ให้เสียเวลา
  if (declared && hasExt) return { contentType: declared, filename: name };

  let sniffed = null;
  try {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    sniffed =
      MAGIC.find((m) => m.bytes.every((b, i) => head[i] === b)) ?? containerType(head);
  } catch {
    /* อ่านไบต์ไม่ได้ก็ใช้ที่เบราว์เซอร์บอกมา */
  }

  const contentType = declared || sniffed?.type || 'application/octet-stream';
  const ext = sniffed?.ext ?? extFromType(contentType);
  return { contentType, filename: hasExt || !ext ? name : `${name}${ext}` };
}

/** นามสกุลที่คู่กับชนิดไฟล์ ใช้ตอนรู้ชนิดแต่ชื่อไฟล์ไม่มีนามสกุล */
function extFromType(type) {
  return {
    'application/pdf': '.pdf',
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/heic': '.heic',
    'image/gif': '.gif',
  }[type] ?? '';
}

/**
 * ชนิดไฟล์ที่ต้องติดไปกับการอัปโหลด — เชื่อปลายทางก่อน File.type
 *
 * ปลายทางถูกสร้างจากชนิดที่ describeFile() อ่านได้จากไบต์จริง ส่วน File.type เป็น
 * สตริงว่างเมื่อไฟล์ไม่มีนามสกุล ถ้าทางสำรองใช้ File.type ไฟล์จะถูกเก็บเป็น
 * application/octet-stream แล้วเบราว์เซอร์จะบังคับดาวน์โหลดแทนที่จะเปิดดู
 * (เกิดจริง: ใบกำกับภาษี PDF ที่ถูกตั้งชื่อใหม่เป็นภาษาไทยไม่มีนามสกุล)
 */
function contentTypeOf(file, target) {
  const fromTarget = target?.headers?.['content-type'] || target?.headers?.['Content-Type'];
  return fromTarget || file?.type || '';
}

/**
 * @param {File|Blob} file
 * @param {{key: string, uploadUrl: string, method?: string, headers?: object, fallbackUrl?: string}} target
 * @returns {Promise<{ok: boolean, key?: string, via?: 'direct'|'server', error?: string}>}
 */
export async function uploadToTarget(file, target) {
  if (!file || !target?.uploadUrl) return { ok: false, error: 'ไม่พบไฟล์หรือปลายทางอัปโหลด' };

  const contentType = contentTypeOf(file, target);

  try {
    const res = await fetch(target.uploadUrl, {
      method: target.method ?? 'PUT',
      headers: target.headers ?? {},
      body: file,
    });
    if (res.ok) return { ok: true, key: target.key, via: 'direct' };
  } catch {
    /* ลองทางสำรองด้านล่าง */
  }

  if (!target.fallbackUrl) {
    return { ok: false, error: 'อัปโหลดไปยังที่เก็บไฟล์ไม่สำเร็จ' };
  }

  try {
    const res = await fetch(target.fallbackUrl, {
      method: 'POST',
      headers: contentType ? { 'content-type': contentType } : {},
      body: file,
    });
    if (res.ok) return { ok: true, key: target.key, via: 'server' };

    const data = await res.json().catch(() => ({}));
    return { ok: false, error: data.error ?? `อัปโหลดไม่สำเร็จ (HTTP ${res.status})` };
  } catch {
    return { ok: false, error: 'ติดต่อเซิร์ฟเวอร์ไม่ได้ระหว่างอัปโหลดไฟล์' };
  }
}

/**
 * อัปโหลดพร้อมรายงานความคืบหน้า — ใช้ XMLHttpRequest เพราะ fetch ยังบอก
 * ความคืบหน้าของ request body ไม่ได้ ไฟล์ใหญ่ (วิดีโอ เอกสารพนักงาน) จึงต้องใช้ทางนี้
 * ตรรกะสำรองเหมือน uploadToTarget ทุกประการ
 *
 * @param {File|Blob} file
 * @param {object} target ปลายทางจาก /api/files/target
 * @param {(percent: number) => void} onProgress
 */
export function uploadWithProgress(file, target, onProgress = () => {}) {
  const send = (url, method, headers) =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, url);
      for (const [k, v] of Object.entries(headers ?? {})) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(new Error(`อัปโหลดล้มเหลว (HTTP ${xhr.status})`));
      xhr.onerror = () => reject(new Error('เชื่อมต่อระหว่างอัปโหลดล้มเหลว'));
      xhr.send(file);
    });

  const contentType = contentTypeOf(file, target);

  return send(target.uploadUrl, target.method ?? 'PUT', target.headers).catch((err) => {
    if (!target.fallbackUrl) throw err;
    onProgress(0);
    return send(target.fallbackUrl, 'POST', contentType ? { 'content-type': contentType } : {});
  });
}

/**
 * ขอปลายทางแล้วอัปโหลดให้จบในขั้นตอนเดียว
 *
 * @param {File} file
 * @param {{category?: string, maxSizeMb?: number}} options
 */
export async function uploadFile(file, { category = 'general' } = {}) {
  const seen = await describeFile(file);
  const targetRes = await fetch('/api/files/target', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ filename: seen.filename, contentType: seen.contentType, category }),
  });
  const target = await targetRes.json();
  if (!targetRes.ok) return { ok: false, error: target.error ?? 'ขอปลายทางอัปโหลดไม่สำเร็จ' };

  if (target.maxSizeMb && file.size > target.maxSizeMb * 1024 * 1024) {
    return { ok: false, error: `ไฟล์ใหญ่เกิน ${target.maxSizeMb} MB` };
  }

  return uploadToTarget(file, target);
}
