/**
 * หาสินค้าจากสิ่งที่ยิง/พิมพ์มา — ใช้ร่วมกันระหว่างหน้าค้นสินค้า POS และนับสต็อก
 *
 * ลำดับ: บาร์โค้ดตรงทุกตัว → รหัสสินค้าตรงทุกตัว (ไม่สนตัวพิมพ์เล็กใหญ่ทั้งคู่)
 * ถ้ามีอักษรไทยและหาไม่เจอ ลองแปลงจากแป้นเกษมณีอีกรอบ (ยิงตอนแป้นค้างภาษาไทย)
 * ไม่ค้นบางส่วน — ยิงแล้วต้องได้สินค้าตัวเดียวที่แน่นอน
 */

import { prisma } from './db.js';
import { PRODUCT_TYPE, normaliseBarcode } from './shop.js';
import { fromThaiLayout, hasThai } from './barcode-keyboard.js';

const INCLUDE = {
  group: { select: { id: true, name: true, parent: { select: { name: true } } } },
  barcodes: { select: { id: true, barcode: true, unitLabel: true, qtyPerScan: true } },
};

async function findByCode(scope, code) {
  const byBarcode = await prisma.itemBarcode.findFirst({
    where: { ...scope, barcode: { equals: code, mode: 'insensitive' }, item: { itemType: PRODUCT_TYPE, deletedAt: null } },
    select: { qtyPerScan: true, unitLabel: true, item: { include: INCLUDE } },
  });
  if (byBarcode) {
    return { item: byBarcode.item, matchedBy: 'barcode', qtyPerScan: Number(byBarcode.qtyPerScan) || 1, unitLabel: byBarcode.unitLabel };
  }
  const bySku = await prisma.inventoryItem.findFirst({
    where: { ...scope, itemType: PRODUCT_TYPE, sku: { equals: code, mode: 'insensitive' } },
    include: INCLUDE,
  });
  return bySku ? { item: bySku, matchedBy: 'sku', qtyPerScan: 1, unitLabel: null } : null;
}

/**
 * @param {object} scope where ของบริษัท เช่น companyScope(session, 'product.view')
 * @param {string} raw สิ่งที่ยิงมา
 * @returns {Promise<null | { item, matchedBy, qtyPerScan, unitLabel, scanned }>}
 */
export async function lookupProduct(scope, raw) {
  const code = normaliseBarcode(raw);
  if (!code) return null;
  const candidates = hasThai(code) ? [code, fromThaiLayout(code)] : [code];
  for (const candidate of candidates) {
    const hit = await findByCode(scope, candidate);
    if (hit) return { ...hit, scanned: candidate };
  }
  return null;
}

/**
 * itemId ที่หน้าเว็บส่งมากับรายการเอกสาร — เก็บเฉพาะที่เป็นสินค้าของบริษัทนี้จริง
 * (ค่าที่ไม่ผ่านกลายเป็นรายการข้อความอิสระ ไม่ทำให้บันทึกทั้งใบล้ม)
 * @returns {Promise<Set<string>>}
 */
export async function validItemIds(companyId, items) {
  const ids = [...new Set((items ?? []).map((i) => i?.itemId).filter((v) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)))];
  if (!ids.length) return new Set();
  const rows = await prisma.inventoryItem.findMany({
    where: { companyId, id: { in: ids }, itemType: PRODUCT_TYPE },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}
