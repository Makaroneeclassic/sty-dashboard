/**
 * ใบรับประกันบนบิล — ร้านรวบรวมรูปใบรับประกันของผู้ผลิตไว้ให้ลูกค้ากลับมาเปิดดูได้
 *
 * การรับประกันเป็นของบริษัทเจ้าของสินค้า ระบบไม่คิดระยะประกันเอง แค่:
 *   1. พนักงานแนบรูปใบรับประกันไว้ที่บิล (SalesWarrantyPhoto)
 *   2. ใบเสร็จ (สลิป 80 มม. และ A4) พิมพ์ QR ไปหน้า /w/<docId>/<sig> ที่เปิดได้โดยไม่ล็อกอิน
 *   3. ลูกค้ากดแจ้งเคลมได้จากหน้านั้น (WarrantyClaim) → เข้าระบบเสมอ + แจ้ง LINE ถ้าผูกไว้
 *
 * ลิงก์ใช้ลายเซ็น HMAC ของ id บิล ไม่ได้สุ่มเก็บในตาราง — QR ต้องพิมพ์ซ้ำได้ทุกเมื่อ
 * (พิมพ์สลิปซ้ำ เปิดใบกำกับภาษีย้อนหลัง) และได้ลิงก์เดิมทุกครั้ง ส่วนคนที่ไม่มีลายเซ็น
 * เดา URL ของบิลอื่นไม่ได้ เพราะลายเซ็นคิดจากความลับของเซิร์ฟเวอร์
 */

import { createHmac, timingSafeEqual } from 'crypto';
import QRCode from 'qrcode';
import { prisma } from './db.js';

/** ชนิดเอกสารที่มีหน้ารับประกัน — บิลขายจริง ไม่ใช่ใบเสนอราคาหรือใบลดหนี้ */
export const WARRANTY_DOC_TYPES = ['receipt', 'tax_invoice', 'receipt_tax_invoice', 'invoice'];

export { CLAIM_STATUS } from './warranty-status.js';

export const MAX_WARRANTY_PHOTOS = 12;
export const MAX_CLAIM_PHOTOS = 4;
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
export const WARRANTY_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
/** กันสแปมจากหน้าสาธารณะ — แจ้งเคลมบิลเดียวได้กี่ครั้งต่อ 24 ชั่วโมง */
export const CLAIMS_PER_DOC_PER_DAY = 3;

function secret() {
  const s = process.env.ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!s) throw new Error('ENCRYPTION_KEY is not set');
  return s;
}

/** ลายเซ็นของบิล — 22 ตัวอักษร base64url (132 บิต) */
export function warrantySig(documentId) {
  return createHmac('sha256', secret()).update(`warranty:${documentId}`).digest('base64url').slice(0, 22);
}

export function verifyWarrantySig(documentId, sig) {
  if (typeof sig !== 'string' || sig.length !== 22) return false;
  const expected = Buffer.from(warrantySig(documentId));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function hasWarrantyPage(doc) {
  return Boolean(doc && WARRANTY_DOC_TYPES.includes(doc.docType) && doc.status !== 'cancelled' && doc.status !== 'draft');
}

/** ลิงก์เต็มสำหรับใส่ QR — APP_URL คือโดเมนที่ลูกค้าเปิดได้จริง */
export function warrantyUrl(documentId) {
  const base = (process.env.APP_URL || 'http://localhost:3010').replace(/\/$/, '');
  return `${base}/w/${documentId}/${warrantySig(documentId)}`;
}

/**
 * SVG ของ QR ไปหน้ารับประกัน — คืน null ถ้าบิลนี้ไม่มีหน้ารับประกัน
 *
 * `onlyWithPhotos` — ใช้ตอนพิมพ์ให้ลูกค้า (สลิป · A4): QR ขึ้นเฉพาะบิลที่แนบรูปใบรับประกันแล้ว
 * บิลของทั่วไปที่ไม่มีประกันจะได้ไม่มี QR ที่สแกนแล้วเจอหน้าว่าง · แผงแนบรูปของพนักงานยังเห็นลิงก์เสมอ
 */
export async function warrantyQr(doc, { onlyWithPhotos = false } = {}) {
  if (!hasWarrantyPage(doc)) return null;
  if (onlyWithPhotos && !(await prisma.salesWarrantyPhoto.count({ where: { documentId: doc.id } }))) return null;
  const url = warrantyUrl(doc.id);
  const svg = await QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
  return { url, svg };
}
