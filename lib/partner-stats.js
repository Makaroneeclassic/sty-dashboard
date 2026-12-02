/**
 * สถิติคู่ค้า — ลูกค้าซื้อจากเราไปเท่าไหร่ / เราซื้อจากผู้จำหน่ายไปเท่าไหร่ และซื้ออะไรบ้าง
 *
 * รวมทั้งเอกสารที่ออกในระบบนี้และประวัติที่ย้ายมาจากโปรแกรมเดิม (เป็นเอกสารชุดเดียวกัน)
 *
 * ยอดขาย = ใบเสร็จ/ใบแจ้งหนี้/ใบกำกับภาษี ที่ไม่ยกเลิก หักใบลดหนี้
 *   ไม่นับใบแจ้งหนี้ที่แปลงเป็นใบกำกับภาษีแล้ว (converted) — ไม่งั้นยอดเดียวนับสองครั้ง
 * ยอดซื้อ = เอกสารรับสินค้าที่ไม่ยกเลิก ไม่นับใบกำกับภาษีอย่างเดียว (tax_only) เพราะของในใบนั้น
 *   ถูกรับไปแล้วในใบรับสินค้าอีกใบ
 */

import { Prisma } from '@prisma/client';
import { prisma } from './db.js';

const SALE_TYPES = ['invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice'];
const r2 = (n) => Math.round((Number(n ?? 0) + Number.EPSILON) * 100) / 100;
const yearCond = (col, year) => (year ? Prisma.sql`AND EXTRACT(YEAR FROM ${Prisma.raw(col)}) = ${year}` : Prisma.empty);

/** ยอดรวมต่อคู่ค้า — ใช้จัดอันดับในหน้ารายชื่อ @returns Map<partnerId, {total, count, last}> */
export async function partnerTotals(companyId, kind, year = null) {
  const rows =
    kind === 'supplier'
      ? await prisma.$queryRaw`
          SELECT "supplierId" AS id, sum("grandTotal")::float AS total, count(*)::int AS count, max("issueDate") AS last
            FROM purchase_documents
           WHERE "companyId" = ${companyId}::uuid AND "supplierId" IS NOT NULL AND status <> 'cancelled' AND "paymentTerm" <> 'tax_only'
                 ${yearCond('"issueDate"', year)}
           GROUP BY 1`
      : await prisma.$queryRaw`
          SELECT "partnerId" AS id,
                 sum(CASE WHEN "docType" = 'credit_note' THEN -"grandTotal" ELSE "grandTotal" END)::float AS total,
                 count(*) FILTER (WHERE "docType" <> 'credit_note')::int AS count, max("issueDate") AS last
            FROM sales_documents
           WHERE "companyId" = ${companyId}::uuid AND "partnerId" IS NOT NULL AND "deletedAt" IS NULL
                 AND status NOT IN ('cancelled', 'converted', 'draft')
                 AND "docType"::text IN ('invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice', 'credit_note')
                 ${yearCond('"issueDate"', year)}
           GROUP BY 1`;
  return new Map(rows.map((r) => [r.id, { total: r2(r.total), count: r.count, last: r.last }]));
}

/**
 * รายละเอียดของคู่ค้าหนึ่งราย: ยอดต่อปี + สินค้าที่ซื้อ/ขาย (จำนวน ยอด ราคาล่าสุด)
 * @param {'customer'|'supplier'} kind
 */
export async function partnerDetailStats(companyId, partnerId, kind, year = null) {
  if (kind === 'supplier') {
    const [byYear, items] = await Promise.all([
      prisma.$queryRaw`
        SELECT EXTRACT(YEAR FROM "issueDate")::int AS year, sum("grandTotal")::float AS total, count(*)::int AS count
          FROM purchase_documents
         WHERE "companyId" = ${companyId}::uuid AND "supplierId" = ${partnerId}::uuid AND status <> 'cancelled' AND "paymentTerm" <> 'tax_only'
         GROUP BY 1 ORDER BY 1 DESC`,
      prisma.$queryRaw`
        SELECT i."itemId" AS "itemId", max(i.name) AS name, max(i."unitLabel") AS unit, max(inv.sku) AS sku,
               sum(i.quantity)::float AS qty, sum(i."lineTotal")::float AS amount, count(DISTINCT d.id)::int AS docs,
               max(d."issueDate") AS last,
               (array_agg(i."unitPrice" ORDER BY d."issueDate" DESC, d."createdAt" DESC))[1]::float AS "lastPrice"
          FROM purchase_document_items i
          JOIN purchase_documents d ON d.id = i."documentId"
          LEFT JOIN inventory_items inv ON inv.id = i."itemId"
         WHERE d."companyId" = ${companyId}::uuid AND d."supplierId" = ${partnerId}::uuid AND d.status <> 'cancelled' AND d."paymentTerm" <> 'tax_only'
               ${yearCond('d."issueDate"', year)}
         GROUP BY i."itemId", CASE WHEN i."itemId" IS NULL THEN i.name END
         ORDER BY amount DESC NULLS LAST
         LIMIT 200`,
    ]);
    return shape(byYear, items, year);
  }

  const [byYear, items] = await Promise.all([
    prisma.$queryRaw`
      SELECT EXTRACT(YEAR FROM "issueDate")::int AS year,
             sum(CASE WHEN "docType" = 'credit_note' THEN -"grandTotal" ELSE "grandTotal" END)::float AS total,
             count(*) FILTER (WHERE "docType" <> 'credit_note')::int AS count
        FROM sales_documents
       WHERE "companyId" = ${companyId}::uuid AND "partnerId" = ${partnerId}::uuid AND "deletedAt" IS NULL
             AND status NOT IN ('cancelled', 'converted', 'draft')
             AND "docType"::text IN ('invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice', 'credit_note')
       GROUP BY 1 ORDER BY 1 DESC`,
    prisma.$queryRaw`
      SELECT i."itemId" AS "itemId", max(i.name) AS name, max(i."unitLabel") AS unit, max(inv.sku) AS sku,
             sum(CASE WHEN d."docType" = 'credit_note' THEN -i.quantity ELSE i.quantity END)::float AS qty,
             sum(CASE WHEN d."docType" = 'credit_note' THEN -i."lineTotal" ELSE i."lineTotal" END)::float AS amount,
             count(DISTINCT d.id) FILTER (WHERE d."docType" <> 'credit_note')::int AS docs,
             max(d."issueDate") AS last,
             (array_agg(i."unitPrice" ORDER BY d."issueDate" DESC, d."createdAt" DESC) FILTER (WHERE d."docType" <> 'credit_note'))[1]::float AS "lastPrice"
        FROM sales_document_items i
        JOIN sales_documents d ON d.id = i."documentId"
        LEFT JOIN inventory_items inv ON inv.id = i."itemId"
       WHERE d."companyId" = ${companyId}::uuid AND d."partnerId" = ${partnerId}::uuid AND d."deletedAt" IS NULL
             AND d.status NOT IN ('cancelled', 'converted', 'draft')
             AND d."docType"::text IN ('invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice', 'credit_note')
             ${yearCond('d."issueDate"', year)}
       GROUP BY i."itemId", CASE WHEN i."itemId" IS NULL THEN i.name END
       ORDER BY amount DESC NULLS LAST
       LIMIT 200`,
  ]);
  return shape(byYear, items, year);
}

function shape(byYear, items, year) {
  const years = byYear.map((y) => ({ year: y.year, total: r2(y.total), count: y.count }));
  const scope = year ? years.filter((y) => y.year === year) : years;
  return {
    years,
    total: r2(scope.reduce((n, y) => n + y.total, 0)),
    count: scope.reduce((n, y) => n + y.count, 0),
    items: items.map((i) => ({
      itemId: i.itemId,
      name: i.name,
      sku: i.sku,
      unit: i.unit,
      qty: r2(i.qty),
      amount: r2(i.amount),
      docs: i.docs,
      last: i.last,
      lastPrice: i.lastPrice == null ? null : r2(i.lastPrice),
    })),
  };
}

export { SALE_TYPES };
