/**
 * รูป/ไฟล์บิลตัวจริงที่มากับสินค้า แนบกับใบรับสินค้า (PurchaseAttachment)
 *
 * ไฟล์นี้ไม่แตะฐานข้อมูล ใช้ได้ทั้งหน้าเว็บ (ตรวจก่อนอัปโหลด) และ API (ตรวจซ้ำ)
 */

export const MAX_BILL_FILES = 10;
export const MAX_BILL_BYTES = 10 * 1024 * 1024;
export const BILL_FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'];
/** ค่า accept ของ <input type="file"> — มือถือขึ้นตัวเลือก "ถ่ายรูป" ให้เอง */
export const BILL_FILE_ACCEPT = 'image/*,application/pdf';

/** @returns {string|null} ข้อความผิดพลาด หรือ null ถ้าไฟล์ใช้ได้ */
export function billFileProblem(file) {
  const type = String(file?.type ?? '').toLowerCase();
  if (!BILL_FILE_TYPES.includes(type)) return `"${file?.name}" ไม่ใช่รูปหรือ PDF`;
  if (Number(file?.size ?? 0) > MAX_BILL_BYTES) return `"${file?.name}" ใหญ่เกิน 10 MB`;
  return null;
}
