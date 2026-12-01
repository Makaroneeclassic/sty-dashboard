/**
 * รวมไฟล์แนบหลายไฟล์ให้เป็น PDF ฉบับเดียว
 *
 * บิลใบเดียวมักมีหลายแผ่น (ใบกำกับภาษีสองหน้า · บิลกับสลิปโอนคู่กัน · รูปหน้างาน
 * เพิ่มอีกใบ) การเปิดดูทีละไฟล์ทำให้คนตรวจต้องกดวนไปมา และเวลาส่งต่อให้บัญชีก็ต้อง
 * แนบหลายไฟล์ — รวมเป็นเล่มเดียวจบในครั้งเดียว
 *
 * รูปภาพถูกฝังเป็นหน้าของ PDF โดยคงอัตราส่วนเดิมและจัดกลางหน้า A4 — ไม่ยืดรูป
 * ให้เต็มหน้าเพราะใบเสร็จที่ถูกยืดจะอ่านตัวเลขไม่ออก
 *
 * ชนิดที่ฝังไม่ได้ (HEIC · ไฟล์เสีย) จะทำให้ทั้งชุด **ไม่ถูกรวม** แล้วคืน null —
 * ดีกว่ารวมแบบตกหล่นบางแผ่นโดยที่ไม่มีใครรู้ว่าหลักฐานหายไป
 */

import { PDFDocument } from 'pdf-lib';

/** ชนิดที่ฝังลง PDF ได้ — pdf-lib ฝังได้เฉพาะ JPEG กับ PNG */
const EMBEDDABLE_IMAGE = /^image\/(jpe?g|png)$/i;

const isPdf = (file) =>
  file.mimeType === 'application/pdf' || /\.pdf$/i.test(file.fileName ?? file.fileKey ?? '');

const isImage = (file) =>
  EMBEDDABLE_IMAGE.test(file.mimeType ?? '') ||
  /\.(jpe?g|png)$/i.test(file.fileName ?? file.fileKey ?? '');

/** รวมได้ไหม — ต้องมีอย่างน้อยสองไฟล์ และทุกไฟล์ต้องเป็นชนิดที่ฝังได้ */
export function canMerge(files = []) {
  if (files.length < 2) return false;
  return files.every((f) => isPdf(f) || isImage(f));
}

/** ขนาดหน้า A4 ที่ 72 dpi — หน่วยเดียวกับที่ pdf-lib ใช้ */
const A4 = { width: 595.28, height: 841.89 };

/**
 * @param {Array<{bytes: Uint8Array, mimeType?: string, fileName?: string, fileKey?: string}>} files
 * @returns {Promise<{bytes: Uint8Array, pageCount: number}|null>} PDF ที่รวมแล้ว
 *   หรือ null เมื่อรวมไม่ได้
 */
export async function mergeToPdf(files = []) {
  if (!canMerge(files)) return null;

  const out = await PDFDocument.create();

  for (const file of files) {
    if (isPdf(file)) {
      /**
       * ignoreEncryption — ใบกำกับภาษีจากระบบของผู้ขายหลายเจ้าใส่การป้องกัน
       * "ห้ามแก้ไข" มาด้วย (ไม่มีรหัสผ่าน) ถ้าไม่เปิดตัวเลือกนี้จะรวมไม่ได้เลย
       * ทั้งที่เปิดอ่านได้ตามปกติ
       */
      const src = await PDFDocument.load(file.bytes, { ignoreEncryption: true });
      const pages = await out.copyPages(src, src.getPageIndices());
      for (const page of pages) out.addPage(page);
      continue;
    }

    const png = /png/i.test(file.mimeType ?? '') || /\.png$/i.test(file.fileName ?? '');
    const image = png ? await out.embedPng(file.bytes) : await out.embedJpg(file.bytes);

    // ย่อให้พอดีหน้า A4 โดยคงอัตราส่วน แล้วจัดกลาง — รูปแนวนอนกับแนวตั้งจึงอ่านได้เท่ากัน
    const scale = Math.min(A4.width / image.width, A4.height / image.height, 1);
    const w = image.width * scale;
    const h = image.height * scale;
    const page = out.addPage([A4.width, A4.height]);
    page.drawImage(image, { x: (A4.width - w) / 2, y: (A4.height - h) / 2, width: w, height: h });
  }

  return { bytes: await out.save(), pageCount: out.getPageCount() };
}

/**
 * ชื่อไฟล์ของเล่มที่รวมแล้ว — อิงชื่อไฟล์แรกเพื่อให้ยังเดาออกว่าเป็นบิลอะไร
 *
 * นับเป็น "หน้า" ไม่ใช่ "ไฟล์" เพราะ PDF ต้นทางหนึ่งไฟล์มีได้หลายหน้า —
 * บอกจำนวนไฟล์จะทำให้ชื่อขัดกับสิ่งที่เห็นตอนเปิด (เขียนว่า 2 แผ่น แต่เปิดมา 3 หน้า)
 */
export function mergedFileName(files = [], pageCount) {
  const first = files[0]?.fileName ?? 'เอกสารแนบ';
  const base = first.replace(/\.[^.]+$/, '');
  const n = Number(pageCount) > 0 ? Number(pageCount) : files.length;
  return `${base} (รวม ${n} หน้า).pdf`;
}
