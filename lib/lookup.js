/**
 * ค้นสินค้า / คู่ค้า สำหรับช่อง "พิมพ์แล้วขึ้นรายการให้เลือก" ทุกหน้า (components/LookupInput.js)
 *
 * ต่างจาก productSearchWhere / partnerSearchWhere ใน lib/shop.js (ที่หน้ารายการใช้) สามข้อ:
 *
 *   1. **ไม่สนช่องว่าง ขีด และเครื่องหมายคำพูด** — "2x1/2" เจอ "2 X 1/2\"" · "TR30" เจอ "TR-30"
 *      · เบอร์ "0812345678" เจอ "081-234-5678" (เทียบหลังตัดอักขระพวกนั้นทิ้งทั้งสองฝั่ง)
 *   2. **เรียงตามความตรง** — รหัส/บาร์โค้ดตรงเป๊ะขึ้นก่อน → ชื่อขึ้นต้นด้วยคำค้น → ที่เหลือ
 *      เดิมเรียงตามรหัสแล้วตัด 8 แถว ตัวที่ต้องการจึงหลุดไปเมื่อคำค้นกว้าง
 *   3. **รวมรายการที่ปิดใช้งาน** พร้อม isActive=false ให้หน้าจอติดป้าย "ไม่ใช้งาน"
 *      (สินค้าหลายร้อยตัวถูกปิดตามสถานะใน ProMaxx แต่ยังมีของขายจริง)
 *
 * ใช้ raw SQL เพราะ Prisma กรองด้วยนิพจน์ (regexp_replace) และเรียงด้วย CASE ไม่ได้
 * ทุกค่าที่มาจากผู้ใช้ผ่าน Prisma.sql (parameterised) — ไม่มีการต่อสตริง SQL เอง
 */

import { Prisma } from '@prisma/client';
import { prisma } from './db';
import { canSeeCost, PRODUCT_TYPE } from './shop';

/** อักขระที่ไม่นับตอนเทียบ — ต้องตรงกับ normaliseQuery ด้านล่าง */
const STRIP_SQL = `[[:space:]"'“”‘’-]+`;
const STRIP_JS = /[\s"'“”‘’-]+/g;

/** ทำคำค้นให้อยู่รูปเดียวกับคอลัมน์ที่ผ่าน norm() และกันอักขระพิเศษของ LIKE */
function normaliseWord(w) {
  return w.toLowerCase().replace(STRIP_JS, '').replace(/[\\%_]/g, (c) => `\\${c}`);
}

function words(q) {
  return String(q ?? '')
    .trim()
    .split(/\s+/)
    .map(normaliseWord)
    .filter(Boolean)
    .slice(0, 5);
}

const norm = (expr) => Prisma.sql`regexp_replace(lower(${expr}), ${STRIP_SQL}, '', 'g')`;

/**
 * @param {object} session
 * @param {string} q
 * @param {{ limit?: number, companyId?: string|null }} opts companyId = null → ทุกบริษัทที่เห็นได้
 */
export async function lookupProducts(session, q, { limit = 20, companyId } = {}) {
  const ws = words(q);
  if (ws.length === 0) return [];
  const raw = String(q).trim();
  const lowered = raw.toLowerCase();
  const first = `${ws[0]}%`;

  const haystack = norm(
    Prisma.sql`coalesce(i.name, '') || ' ' || coalesce(i.sku, '') || ' ' || coalesce(i."shortName", '')`
  );
  const conds = ws.map(
    (w) => Prisma.sql`(${haystack} LIKE ${`%${w}%`}
      OR EXISTS (SELECT 1 FROM item_barcodes b WHERE b."itemId" = i.id AND lower(b.barcode) LIKE ${`%${w}%`}))`
  );
  const scope = companyId ? Prisma.sql`AND i."companyId" = ${companyId}::uuid` : Prisma.empty;

  const rows = await prisma.$queryRaw`
    SELECT i.id, i.sku, i.name, i.unit, i.quantity, i."salePrice", i."unitCost", i."isActive",
           i."tracksStock", i."taxType", i."companyId",
           (SELECT b.barcode FROM item_barcodes b WHERE b."itemId" = i.id ORDER BY b."createdAt" LIMIT 1) AS barcode
      FROM inventory_items i
     WHERE i."deletedAt" IS NULL AND i."itemType" = ${PRODUCT_TYPE}
       ${scope}
       AND ${Prisma.join(conds, ' AND ')}
     ORDER BY
       CASE
         WHEN lower(i.sku) = ${lowered}
           OR EXISTS (SELECT 1 FROM item_barcodes b WHERE b."itemId" = i.id AND lower(b.barcode) = ${lowered}) THEN 0
         WHEN ${norm(Prisma.sql`i.name`)} LIKE ${first} THEN 1
         ELSE 2
       END,
       i."isActive" DESC,
       length(i.name),
       i.name
     LIMIT ${Math.min(Math.max(limit, 1), 50)}`;

  const showCost = canSeeCost(session);
  return rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    name: r.name,
    unit: r.unit,
    barcode: r.barcode,
    onHand: r.tracksStock ? Number(r.quantity) : null,
    salePrice: r.salePrice == null ? null : Number(r.salePrice),
    ...(showCost ? { unitCost: r.unitCost == null ? null : Number(r.unitCost) } : {}),
    taxType: r.taxType,
    isActive: r.isActive,
  }));
}

/**
 * @param {{ type?: 'customer'|'supplier', limit?: number, companyId?: string|null }} opts
 */
export async function lookupPartners(session, q, { type, limit = 20, companyId } = {}) {
  const ws = words(q);
  if (ws.length === 0) return [];
  const lowered = String(q).trim().toLowerCase();
  const first = `${ws[0]}%`;

  const haystack = norm(
    Prisma.sql`coalesce(p.name, '') || ' ' || coalesce(p.code, '') || ' ' || coalesce(p."taxId", '') || ' ' ||
               coalesce(p.phone, '') || ' ' || coalesce(p.mobile, '')`
  );
  const conds = ws.map((w) => Prisma.sql`${haystack} LIKE ${`%${w}%`}`);
  const scope = companyId ? Prisma.sql`AND p."companyId" = ${companyId}::uuid` : Prisma.empty;
  const typeCond =
    type === 'customer' || type === 'supplier' ? Prisma.sql`AND p.type IN (${type}, 'both')` : Prisma.empty;

  const rows = await prisma.$queryRaw`
    SELECT p.id, p.code, p.name, p.type, p."taxId", p."taxBranch", p.phone, p.mobile, p.email,
           p."creditDays", p."priceLevel", p."useLastPrice", p."isActive",
           a."addressLine", a.province, a."postalCode", a."contactName"
      FROM partners p
      LEFT JOIN LATERAL (
        SELECT x."addressLine", x.province, x."postalCode", x."contactName"
          FROM partner_addresses x
         WHERE x."partnerId" = p.id
         ORDER BY x."isDefault" DESC, (x.kind = 'billing') DESC, x."createdAt"
         LIMIT 1
      ) a ON true
     WHERE true ${scope} ${typeCond}
       AND ${Prisma.join(conds, ' AND ')}
     ORDER BY
       CASE
         WHEN lower(p.code) = ${lowered} OR p."taxId" = ${lowered} THEN 0
         WHEN ${norm(Prisma.sql`p.name`)} LIKE ${first} THEN 1
         ELSE 2
       END,
       p."isActive" DESC,
       length(p.name),
       p.name
     LIMIT ${Math.min(Math.max(limit, 1), 50)}`;

  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    type: r.type,
    taxId: r.taxId,
    taxBranch: r.taxBranch,
    phone: r.phone || r.mobile || null,
    mobile: r.mobile,
    email: r.email,
    creditDays: r.creditDays,
    priceLevel: r.priceLevel,
    useLastPrice: r.useLastPrice,
    isActive: r.isActive,
    contactName: r.contactName,
    address: [r.addressLine, r.province, r.postalCode].filter(Boolean).join(' ') || null,
  }));
}
