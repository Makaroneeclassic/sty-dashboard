/**
 * ไฟล์แนบในห้องแชท AI
 *
 * ไฟล์ถูกเก็บบน R2 ใต้ prefix ชั่วคราว `company/<id>/ai-temp/<conversationId>/`
 * แล้วผูกกับข้อความผ่านคอลัมน์ attachments (JSON)
 *
 * **อายุของไฟล์ผูกกับประวัติแชท** — ลบบทสนทนาทิ้งเมื่อไหร่ ไฟล์บน R2 ถูกลบตาม
 * เป็นข้อกำหนดที่ตั้งใจ: ไฟล์ที่ผู้ใช้ลากเข้ามาถามคำถามคือของชั่วคราว ไม่ใช่
 * เอกสารของบริษัท ถ้าอยากเก็บถาวรให้อัปโหลดเข้าหน้าเอกสารแทน
 *
 * เหตุที่แยก prefix `ai-temp` ออกจาก `general`: มองจากรายการไฟล์บน R2 ก็รู้ทันที
 * ว่าอันไหนลบได้ อันไหนเป็นของจริง — ไม่ต้องไปไล่เทียบกับฐานข้อมูล
 */

import { randomUUID } from 'crypto';
import { presignR2, storageMode, readLocal, putObject, deleteObject } from '@/lib/storage';
import { ATTACHMENT_TYPES } from './providers';

/** สร้าง key สำหรับไฟล์แนบหนึ่งไฟล์ */
export function attachmentKey({ companyId, conversationId, filename }) {
  const ext = String(filename ?? '')
    .split('.')
    .pop()
    ?.toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  return `company/${companyId}/ai-temp/${conversationId}/${randomUUID()}${ext ? `.${ext}` : ''}`;
}

/**
 * ไฟล์ชนิดนี้แนบได้ไหม และต้องใช้ความสามารถอะไรของโมเดล
 *
 * บางเบราว์เซอร์ส่ง mime ว่างหรือ application/octet-stream มากับไฟล์ .docx/.csv
 * จึงถอยไปดูนามสกุลไฟล์ให้ด้วย ไม่งั้นผู้ใช้จะเจอ "ไม่รองรับไฟล์ชนิดนี้"
 * ทั้งที่เป็นไฟล์ที่รองรับอยู่แล้ว
 */
export function classifyAttachment(mimeType, filename) {
  for (const [capability, spec] of Object.entries(ATTACHMENT_TYPES)) {
    if (spec.mimes.includes(mimeType)) {
      return { capability, label: spec.label, maxMb: spec.maxMb, alwaysAvailable: spec.alwaysAvailable };
    }
  }

  const ext = String(filename ?? '').split('.').pop()?.toLowerCase();
  const byExt = {
    docx: 'documents', xlsx: 'documents', doc: 'documents', rtf: 'documents',
    txt: 'documents', md: 'documents', csv: 'documents', tsv: 'documents', json: 'documents',
    pdf: 'files',
    png: 'vision', jpg: 'vision', jpeg: 'vision', webp: 'vision', heic: 'vision', heif: 'vision',
  }[ext];

  if (!byExt) return null;
  const spec = ATTACHMENT_TYPES[byExt];
  return { capability: byExt, label: spec.label, maxMb: spec.maxMb, alwaysAvailable: spec.alwaysAvailable };
}

/** ตรวจไฟล์ก่อนรับ — คืนข้อความผิดพลาด หรือ null ถ้าผ่าน */
export function validateAttachment({ mimeType, size, capabilities, filename }) {
  const kind = classifyAttachment(mimeType, filename);
  if (!kind) {
    return 'รองรับรูปภาพ (PNG, JPEG, WebP, HEIC) · PDF · และไฟล์เอกสาร (Word .docx, Excel .xlsx, .txt, .csv, .rtf)';
  }
  // ไฟล์เอกสารถูกแกะเป็นข้อความตั้งแต่ตอนอัปโหลด จึงไม่ต้องพึ่งความสามารถของโมเดล
  if (!kind.alwaysAvailable && !capabilities?.[kind.capability]) {
    return kind.capability === 'files'
      ? 'โมเดลที่เลือกอ่านไฟล์ PDF ไม่ได้ — เปลี่ยนเป็น Gemini แล้วลองใหม่'
      : 'โมเดลที่เลือกอ่านรูปภาพไม่ได้ — เปลี่ยนโมเดลแล้วลองใหม่';
  }
  if (size > kind.maxMb * 1024 * 1024) {
    return `${kind.label}ต้องไม่เกิน ${kind.maxMb} MB`;
  }
  return null;
}

/** เขียนไฟล์ลงที่เก็บ — รองรับทั้ง R2 และดิสก์ในเครื่อง */
export async function storeAttachment(key, buffer, mimeType) {
  await putObject(key, buffer, mimeType);
}

/**
 * อ่านไฟล์แนบกลับมาเป็น base64 เพื่อส่งให้โมเดล
 *
 * อ่านใหม่ทุกครั้งแทนที่จะเก็บ base64 ไว้ในฐานข้อมูล — ไฟล์ 20 MB กลายเป็น
 * ข้อความ 27 MB ในตาราง ซึ่งทำให้ประวัติแชทบวมจนโหลดช้าทั้งที่ส่วนใหญ่ไม่ได้ใช้
 */
export async function readAttachmentBase64(key) {
  if (storageMode() !== 'r2') {
    const buffer = await readLocal(key);
    return buffer.toString('base64');
  }

  const url = presignR2('GET', key, { expiresIn: 900 });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`อ่านไฟล์แนบไม่สำเร็จ (HTTP ${res.status})`);
  return Buffer.from(await res.arrayBuffer()).toString('base64');
}

/**
 * ลบไฟล์แนบทั้งหมดของบทสนทนา
 *
 * ล้มเหลวเงียบทีละไฟล์โดยตั้งใจ — การลบบทสนทนาต้องสำเร็จเสมอแม้ไฟล์บน R2
 * จะถูกลบไปแล้วหรือเข้าถึงไม่ได้ ไฟล์ที่ค้างไว้เป็นขยะที่ไม่มีใครเห็น
 * ส่วนบทสนทนาที่ลบไม่ได้เป็นปัญหาที่ผู้ใช้เจอทันที
 *
 * @returns {Promise<{deleted:number, failed:number}>}
 */
export async function purgeAttachments(keys = []) {
  let deleted = 0;
  let failed = 0;

  for (const key of keys) {
    if (!key) continue;
    try {
      await deleteObject(key);
      deleted += 1;
    } catch {
      failed += 1;
    }
  }
  return { deleted, failed };
}

/**
 * key นี้เป็นของบทสนทนานี้จริงไหม
 *
 * หน้าเว็บส่ง key กลับมาตอนกดส่งข้อความ ซึ่งแปลว่าใครก็พิมพ์ key ของคนอื่นมาได้
 * รูปแบบ key ฝัง companyId กับ conversationId ไว้อยู่แล้ว จึงเทียบตรงนั้นได้เลย
 */
export function keyBelongsTo(key, { companyId, conversationId }) {
  return typeof key === 'string' && key.startsWith(`company/${companyId}/ai-temp/${conversationId}/`);
}

/**
 * เติมข้อมูล base64 ให้ไฟล์แนบก่อนส่งให้โมเดล
 *
 * อ่านเฉพาะไฟล์ในข้อความท้าย ๆ ตาม `limit` — ห้องแชทที่คุยกันยาวอาจมีรูปสะสมสิบกว่า
 * ไฟล์ การอ่านทั้งหมดใหม่ทุกครั้งที่พิมพ์คำถามหมายถึงดาวน์โหลดหลายสิบเมกะไบต์จาก R2
 * ต่อหนึ่งคำถาม ทั้งที่คำถามส่วนใหญ่พูดถึงไฟล์ล่าสุดเท่านั้น
 *
 * ไฟล์ที่อ่านไม่ได้ถูกตัดทิ้งเงียบ ๆ — คำถามยังส่งได้ ดีกว่าปฏิเสธทั้งคำถาม
 * เพราะไฟล์เก่าไฟล์เดียวหาย
 */
export async function hydrateMessages(messages, { limit = 6 } = {}) {
  const budget = { left: limit };

  // ไล่จากท้ายมาหน้า เพื่อให้โควตาตกกับไฟล์ล่าสุดก่อน
  const out = [...messages];
  for (let i = out.length - 1; i >= 0; i -= 1) {
    const files = parseAttachments(out[i].attachments);
    if (files.length === 0) continue;

    const taken = files.slice(-budget.left);
    budget.left -= taken.length;

    const hydrated = [];
    for (const file of taken) {
      // ไฟล์เอกสารถูกแกะเป็นข้อความไว้ตั้งแต่ตอนอัปโหลดแล้ว ส่งข้อความไปตรง ๆ
      // ไม่ต้องดาวน์โหลดไฟล์กลับมาและไม่ต้องพึ่งความสามารถอ่านไฟล์ของโมเดล
      if (file.text) {
        hydrated.push({ name: file.name, text: file.text, truncated: file.truncated });
        continue;
      }
      try {
        hydrated.push({ mimeType: file.mimeType, data: await readAttachmentBase64(file.key) });
      } catch {
        /* ไฟล์หาย — ส่งคำถามต่อโดยไม่มีไฟล์นี้ */
      }
    }
    out[i] = { ...out[i], attachments: hydrated };
    if (budget.left <= 0) break;
  }

  return out;
}

/** ดึง key ของไฟล์แนบออกจากรายการข้อความ */
export function collectKeys(messages = []) {
  return messages.flatMap((m) => parseAttachments(m.attachments).map((a) => a.key)).filter(Boolean);
}

/**
 * ที่อยู่สำหรับเปิดดูไฟล์แนบ
 *
 * ชี้มาที่ route ของเราเอง ไม่ใช่ URL ที่เซ็นแล้วของ R2 โดยตรง — URL ที่เซ็นหมดอายุ
 * ใน 15 นาที ถ้าฝังลงในข้อความที่บันทึกไว้ ประวัติแชทเมื่อวานจะกลายเป็นรูปเสียทั้งหมด
 */
export function attachmentUrl(key) {
  return `/api/ai/attachments/${String(key).split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * แปลงคอลัมน์ attachments เป็นอาร์เรย์พร้อม url สำหรับหน้าเว็บ
 * PostgreSQL คืนมาเป็น object อยู่แล้ว ส่วน D1 เก็บเป็นข้อความ JSON
 */
export function hydrateUrls(value) {
  return parseAttachments(value).map((file) => ({ ...file, url: attachmentUrl(file.key) }));
}

/**
 * แปลงคอลัมน์ attachments เป็นอาร์เรย์
 * PostgreSQL คืนมาเป็น object อยู่แล้ว ส่วน D1 เก็บเป็นข้อความ JSON
 */
export function parseAttachments(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}
