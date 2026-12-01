/**
 * ร้านค้า STY — ตัวช่วยกลางของสินค้าและคู่ค้า (ใช้ทั้งหน้าเว็บและ API)
 *
 * สินค้าคือ InventoryItem ที่ itemType = 'product' ส่วนใหญ่มาจาก ProMaxx
 * (sourceSystem = 'promaxx') — ช่วงที่ ProMaxx ยังเป็นระบบหลัก การซิงค์ทุกคืนจะทับ
 * ชื่อ ราคา ต้นทุน และกลุ่มของสินค้าเหล่านั้น หน้าจอจึงต้องบอกผู้ใช้ให้แก้ที่ ProMaxx
 */

import { scopeOf } from './rbac.js';

export const PRODUCT_TYPE = 'product';
export const PAGE_SIZE = 50;

export const PARTNER_TYPES = {
  customer: { label: 'ลูกค้า', prefix: 'CM', tone: 'badge-brand' },
  supplier: { label: 'ผู้จำหน่าย', prefix: 'SP', tone: 'badge-violet' },
  both: { label: 'ลูกค้า + ผู้จำหน่าย', prefix: 'CM', tone: 'badge-info' },
};

export const TAX_TYPES = {
  V: 'มี VAT',
  N: 'ไม่มี VAT',
};

/** แหล่งข้อมูลที่ซิงค์ทับทุกคืน — ใช้เตือนก่อนแก้ */
export const SYNCED_SOURCES = { promaxx: 'ProMaxx' };

export function syncedFrom(row) {
  return row?.sourceSystem ? SYNCED_SOURCES[row.sourceSystem] ?? row.sourceSystem : null;
}

/** เห็นต้นทุนไหม — พนักงานขายไม่ควรเห็นกำไรต่อชิ้น */
export function canSeeCost(session) {
  return scopeOf(session, 'product.cost.view') !== false;
}

/** ตัดต้นทุนออกจากข้อมูลสินค้าสำหรับคนที่ไม่มีสิทธิ์เห็น */
export function productForViewer(item, session) {
  if (!item || canSeeCost(session)) return item;
  const rest = { ...item };
  delete rest.unitCost;
  return rest;
}

/** where ของการค้นสินค้า: ชื่อ · รหัส · บาร์โค้ด */
export function productSearchWhere(q) {
  const text = String(q ?? '').trim();
  if (!text) return {};
  // คำค้นหลายคำ ("ปั๊ม 1HP") ต้องตรงทุกคำ แต่อยู่ตรงไหนของชื่อก็ได้
  const words = text.split(/\s+/).slice(0, 5);
  return {
    AND: words.map((w) => ({
      OR: [
        { name: { contains: w, mode: 'insensitive' } },
        { sku: { contains: w, mode: 'insensitive' } },
        { barcodes: { some: { barcode: { contains: w, mode: 'insensitive' } } } },
      ],
    })),
  };
}

export function partnerSearchWhere(q) {
  const text = String(q ?? '').trim();
  if (!text) return {};
  const words = text.split(/\s+/).slice(0, 5);
  return {
    AND: words.map((w) => ({
      OR: [
        { name: { contains: w, mode: 'insensitive' } },
        { code: { contains: w, mode: 'insensitive' } },
        { taxId: { contains: w } },
        { phone: { contains: w } },
        { mobile: { contains: w } },
      ],
    })),
  };
}

/** ปี พ.ศ. 2 หลักท้ายตามเวลาไทย เช่น 2569 → "69" */
export function buddhistYY(date = new Date()) {
  const year = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Bangkok', year: 'numeric' }).format(date));
  return String((year + 543) % 100).padStart(2, '0');
}

/**
 * รหัสคู่ค้าถัดไปแบบ ProMaxx: CM-690917 = CM- + พ.ศ. 2 หลัก + เลขรัน 4 หลัก
 *
 * หาเลขสูงสุดที่มีจริงในตาราง (รวมที่ถูกปิดใช้งาน) ไม่ใช้ตัวนับแยก — รหัสจาก ProMaxx
 * ที่ซิงค์เข้ามาทีหลังจึงไม่ชนกับรหัสที่ออกในระบบนี้ (แผนกำหนดให้ช่วงใช้คู่กัน
 * ห้ามสร้างคู่ค้าใหม่สองฝั่ง แต่กันไว้อีกชั้น)
 */
export function nextPartnerCode(existingCodes, type, date = new Date()) {
  const prefix = `${PARTNER_TYPES[type]?.prefix ?? 'CM'}-${buddhistYY(date)}`;
  let max = 0;
  for (const code of existingCodes) {
    if (!code?.startsWith(prefix)) continue;
    const n = Number(code.slice(prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}

/** ตัวเลขเงินจากฟอร์ม: '' → null, ติดลบหรือไม่ใช่ตัวเลข → undefined (ไม่ถูกต้อง) */
export function parseMoney(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(n * 100) / 100;
}

/** ทำบาร์โค้ดให้เป็นรูปเดียวกัน — เครื่องยิงบางรุ่นส่งช่องว่าง/ขึ้นบรรทัดติดมา */
export function normaliseBarcode(value) {
  return String(value ?? '').replace(/\s+/g, '').trim();
}
