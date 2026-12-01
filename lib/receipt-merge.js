/**
 * รวมไฟล์แนบของบิลให้เป็น PDF ฉบับเดียว แล้วเก็บขึ้นที่เก็บไฟล์
 *
 * แยกจาก lib/pdf-merge.js เพราะไฟล์นั้นเป็นตรรกะล้วน ๆ (ไบต์เข้า ไบต์ออก) ทดสอบง่าย
 * ส่วนไฟล์นี้คือส่วนที่คุยกับที่เก็บไฟล์จริง
 *
 * **ไม่ลบไฟล์ต้นฉบับออกจากที่เก็บ** — แถวในฐานข้อมูลถูกแทนที่ด้วยเล่มที่รวมแล้ว
 * แต่ไบต์ของเดิมยังอยู่ ถ้าวันหนึ่งพบว่ารวมผิดหรือต้องการหลักฐานตัวจริงก็ยังกู้ได้
 * เอกสารทางบัญชีไม่ควรหายถาวรเพราะขั้นตอนอำนวยความสะดวก
 */

import { buildKey, putObject, resolveDownloadUrl } from './storage.js';
import { canMerge, mergeToPdf, mergedFileName } from './pdf-merge.js';

/**
 * @param {Array<{fileKey: string, fileName?: string, mimeType?: string}>} files
 * @param {{companyId: string}} opts
 * @returns {Promise<{fileKey, fileName, mimeType, sizeBytes}|null>} ไฟล์เดียวที่รวมแล้ว
 *   หรือ null เมื่อไม่เข้าเงื่อนไข (ไฟล์เดียว หรือมีชนิดที่ฝังลง PDF ไม่ได้)
 */
export async function mergeReceiptsToPdf(files = [], { companyId }) {
  if (!canMerge(files)) return null;

  const loaded = [];
  for (const f of files) {
    const res = await fetch(resolveDownloadUrl(f.fileKey));
    if (!res.ok) return null; // โหลดไฟล์ไหนไม่ได้ = ไม่รวม ดีกว่าได้เล่มที่ขาดแผ่น
    loaded.push({ ...f, bytes: new Uint8Array(await res.arrayBuffer()) });
  }

  let merged;
  try {
    merged = await mergeToPdf(loaded);
  } catch {
    // ไฟล์เสียหรือโครงสร้างแปลก — เก็บของเดิมไว้ดีกว่าทำให้หลักฐานหาย
    return null;
  }
  if (!merged) return null;
  const { bytes, pageCount } = merged;

  const fileName = mergedFileName(files, pageCount);
  const key = buildKey({ companyId, category: 'receipt', filename: fileName, contentType: 'application/pdf' });
  await putObject(key, Buffer.from(bytes), 'application/pdf');

  return { fileKey: key, fileName, mimeType: 'application/pdf', sizeBytes: bytes.length };
}
