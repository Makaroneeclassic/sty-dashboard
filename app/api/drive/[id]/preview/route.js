/**
 * GET /api/drive/:id/preview — เนื้อหาแบบข้อความสำหรับดูตัวอย่างในหน้าเอกสาร
 *
 * รูปกับ PDF ไม่ต้องผ่านที่นี่ — เบราว์เซอร์เปิดจาก presigned URL ได้ตรง ๆ ผ่าน
 * <img> และ <iframe> ซึ่งไม่ติด CORS เพราะไม่ใช่ fetch
 *
 * แต่ไฟล์ Word / Excel / CSV เปิดดูในเบราว์เซอร์ไม่ได้ ทางที่ระบบอื่นชอบใช้คือส่ง
 * ลิงก์ไปให้ตัวแสดงผลของ Microsoft หรือ Google เรนเดอร์ให้ — ซึ่งเท่ากับส่งเอกสาร
 * ภายในบริษัทออกไปให้บริการภายนอกอ่าน จึงไม่ทำ ที่นี่อ่านไฟล์ฝั่งเซิร์ฟเวอร์แล้ว
 * ดึงข้อความออกมาเอง (lib/office.js ตัวเดียวกับที่ผู้ช่วย AI ใช้อ่านไฟล์แนบ)
 * เอกสารจึงไม่เคยออกนอกระบบ
 */

import { authorize } from '@/lib/session';
import { loadNode } from '@/lib/drive-query';
import { fileKind } from '@/lib/drive';
import { extractText, MAX_EXTRACTED_CHARS } from '@/lib/office';
import { presignR2, readLocal, storageMode, mimeFromKey } from '@/lib/storage';
import { ok, fail, notFound, forbidden, routeError } from '@/lib/json';

/** ใหญ่กว่านี้ไม่คุ้มจะดึงมาทั้งไฟล์เพื่อดูตัวอย่าง — กดดาวน์โหลดเปิดเองเร็วกว่า */
const MAX_PREVIEW_BYTES = 15 * 1024 * 1024;

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'document.view');
  if (response) return response;

  const { id } = await params;
  try {
    const found = await loadNode(id, session);
    if (!found) return notFound('ไม่พบไฟล์นี้');
    if (found.type !== 'file') return fail('โฟลเดอร์ไม่มีตัวอย่างให้ดู', 400);
    if (!found.access.read) return forbidden();

    const file = found.node;
    // รูป วิดีโอ เสียง PDF เปิดดูจาก URL ตรงได้อยู่แล้ว ไม่ต้องมาแกะข้อความที่นี่
    const kind = fileKind(file.mimeType, file.title);
    if (['image', 'video', 'audio', 'pdf', 'archive'].includes(kind)) {
      return fail('ไฟล์ชนิดนี้เปิดดูได้จากตัวไฟล์โดยตรง', 415);
    }
    if (Number(file.fileSize ?? 0) > MAX_PREVIEW_BYTES) {
      return fail('ไฟล์ใหญ่เกินกว่าจะดูตัวอย่าง — กดดาวน์โหลดเพื่อเปิดแทน', 413);
    }

    const buffer = await readObject(file.storageKey);
    const result = extractText({
      buffer,
      mimeType: file.mimeType || mimeFromKey(file.storageKey),
      filename: file.title,
    });

    // extractText บอกเหตุผลมาเป็นภาษาคนอยู่แล้ว (.doc รุ่นเก่า · ไฟล์ใส่รหัส · สแกนเป็นรูป)
    // ส่งต่อข้อความนั้นตรง ๆ ดีกว่ากลบด้วยคำว่า "ไม่รองรับ" ที่ไม่ช่วยให้ผู้ใช้ทำอะไรต่อ
    if (!result?.text) {
      return fail(result?.error ?? 'อ่านเนื้อหาไฟล์นี้ไม่ได้ — กดดาวน์โหลดเพื่อเปิดแทน', 415);
    }

    return ok({
      kind,
      name: file.title,
      text: result.text,
      truncated: Boolean(result.truncated) || result.text.length >= MAX_EXTRACTED_CHARS,
    });
  } catch (err) {
    return routeError('[api/drive/:id/preview]', err);
  }
}

/** อ่านไฟล์จากที่เก็บฝั่งเซิร์ฟเวอร์ — ฝั่งนี้ไม่ติด CORS เหมือนเบราว์เซอร์ */
async function readObject(storageKey) {
  if (storageMode() !== 'r2') return readLocal(storageKey);

  const res = await fetch(presignR2('GET', storageKey, { expiresIn: 300 }));
  if (!res.ok) throw new Error(`อ่านไฟล์จากที่เก็บไม่สำเร็จ (HTTP ${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}
