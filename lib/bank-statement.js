/**
 * สเตทเม้นธนาคารประจำเดือน (ห้องผู้ตรวจบัญชี)
 *
 * เก็บไฟล์ใต้ company/<บริษัท>/statements/ — ด่านอ่านไฟล์ใน /api/files ตรวจตามโฟลเดอร์
 * บริษัทอยู่แล้ว ผู้ตรวจของบริษัทหนึ่งจึงเปิดสเตทเม้นของอีกบริษัทไม่ได้
 */

export const STATEMENT_CATEGORY = 'statements';
export const STATEMENT_ACCEPT = 'application/pdf,image/*,.csv,.xls,.xlsx';

/** ดูในกล่องพรีวิวได้ (PDF · รูป) — ไฟล์ตารางเปิดด้วยการดาวน์โหลดแทน */
export function isPreviewable(name, mimeType) {
  return /^(application\/pdf|image\/)/.test(mimeType ?? '') || /\.(pdf|jpe?g|png|gif|webp|heic)$/i.test(name ?? '');
}

/** ไฟล์ต่อครั้ง — สเตทเม้นเดือนหนึ่งมักเป็น PDF ไฟล์เดียวต่อบัญชี */
export const MAX_STATEMENT_FILES = 10;

const ISO_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isStatementMonth(value) {
  return typeof value === 'string' && ISO_MONTH.test(value);
}

/** key ต้องเป็นของบริษัทนี้และอยู่ในโฟลเดอร์สเตทเม้น — กันการผูกไฟล์ของหมวดอื่นเข้ามา */
export function isStatementKey(key, companyId) {
  return (
    typeof key === 'string' &&
    key.startsWith(`company/${companyId}/${STATEMENT_CATEGORY}/`) &&
    !key.includes('..') &&
    key.length <= 500
  );
}

export function fileUrl(key) {
  return `/api/files/${key.split('/').map(encodeURIComponent).join('/')}`;
}

const clip = (v, n) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, n) : null;
};
export { clip };
