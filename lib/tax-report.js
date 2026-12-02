/**
 * รายงานภาษีขาย / ภาษีซื้อ รายเดือน (ประกอบการยื่น ภ.พ.30)
 *
 * ภาษีขาย: ใบกำกับภาษีที่ออก (ใบเสร็จ/ใบกำกับภาษี, ใบกำกับภาษีขายเชื่อ) หักด้วยใบลดหนี้
 *   ตามวันที่ออกเอกสาร ไม่รวมใบที่ยกเลิก
 * ใบเสร็จรับเงินที่ไม่ได้ออกใบกำกับ (ราคารวม VAT) แสดงแยกเป็นยอดรวม — ภาษีส่วนนี้ยังต้องนำส่ง
 *   แต่ไม่อยู่ในรายงานภาษีขายรายใบ ให้ผู้ทำบัญชีตัดสินวิธีรายงาน
 * ภาษีซื้อ: เอกสารซื้อที่มี VAT ตามวันที่ในใบกำกับภาษีของผู้ขาย (ไม่มีให้ใช้วันที่รับของ)
 *
 * ตัวเลขทุกตัวมาจากยอดที่บันทึกบนเอกสาร (vatBase / vatAmount) ไม่คำนวณใหม่
 */

import { prisma } from './db.js';

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** 'YYYY-MM' → ช่วงวันที่ [from, to) แบบ date (UTC เที่ยงคืน ตรงกับคอลัมน์ @db.Date) */
export function monthBounds(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month ?? ''));
  const now = new Date(Date.now() + 7 * 3_600_000);
  const y = m ? Number(m[1]) : now.getUTCFullYear();
  const mo = m ? Number(m[2]) : now.getUTCMonth() + 1;
  return {
    key: `${y}-${String(mo).padStart(2, '0')}`,
    from: new Date(Date.UTC(y, mo - 1, 1)),
    to: new Date(Date.UTC(y, mo, 1)),
  };
}

export const SALES_TAX_TYPES = ['receipt_tax_invoice', 'tax_invoice', 'credit_note'];

export async function buildTaxReport(companyId, month) {
  const { key, from, to } = monthBounds(month);
  const [salesDocs, receipts, purchases] = await Promise.all([
    prisma.salesDocument.findMany({
      where: { companyId, docType: { in: SALES_TAX_TYPES }, status: { notIn: ['cancelled', 'draft'] }, issueDate: { gte: from, lt: to } },
      select: { id: true, docType: true, docNumber: true, issueDate: true, customerName: true, customerTaxId: true, customerBranch: true, vatBase: true, vatAmount: true, grandTotal: true, sourceSystem: true },
      orderBy: [{ issueDate: 'asc' }, { docNumber: 'asc' }],
    }),
    prisma.salesDocument.aggregate({
      where: { companyId, docType: 'receipt', status: { notIn: ['cancelled', 'draft'] }, issueDate: { gte: from, lt: to } },
      _count: { _all: true },
      _sum: { grandTotal: true, vatBase: true, vatAmount: true },
    }),
    prisma.purchaseDocument.findMany({
      where: {
        companyId,
        status: { not: 'cancelled' },
        vatAmount: { gt: 0 },
        OR: [
          { supplierInvoiceDate: { gte: from, lt: to } },
          { supplierInvoiceDate: null, issueDate: { gte: from, lt: to } },
        ],
      },
      select: { id: true, docNumber: true, issueDate: true, supplierInvoiceNo: true, supplierInvoiceDate: true, supplierName: true, supplierTaxId: true, supplierBranch: true, vatBase: true, vatAmount: true, sourceSystem: true },
    }),
  ]);

  const sales = salesDocs.map((d) => {
    const sign = d.docType === 'credit_note' ? -1 : 1;
    return {
      id: d.id,
      date: d.issueDate,
      docNumber: d.docNumber,
      docType: d.docType,
      name: d.customerName,
      taxId: d.customerTaxId,
      branch: d.customerBranch,
      base: round2(sign * Number(d.vatBase)),
      vat: round2(sign * Number(d.vatAmount)),
      history: Boolean(d.sourceSystem),
    };
  });
  const purchaseRows = purchases
    .map((d) => ({
      id: d.id,
      date: d.supplierInvoiceDate ?? d.issueDate,
      docNumber: d.supplierInvoiceNo ?? d.docNumber,
      internalNumber: d.docNumber,
      name: d.supplierName,
      taxId: d.supplierTaxId,
      branch: d.supplierBranch,
      base: round2(Number(d.vatBase)),
      vat: round2(Number(d.vatAmount)),
      history: Boolean(d.sourceSystem),
    }))
    .sort((a, b) => a.date - b.date || String(a.docNumber).localeCompare(String(b.docNumber)));

  const sum = (rows, k) => round2(rows.reduce((n, r) => n + r[k], 0));
  const salesVat = sum(sales, 'vat');
  const purchaseVat = sum(purchaseRows, 'vat');
  const receiptVat = round2(Number(receipts._sum.vatAmount ?? 0));
  return {
    month: key,
    sales,
    purchases: purchaseRows,
    receipts: { count: receipts._count._all, total: round2(Number(receipts._sum.grandTotal ?? 0)), base: round2(Number(receipts._sum.vatBase ?? 0)), vat: receiptVat },
    totals: {
      salesBase: sum(sales, 'base'),
      salesVat,
      purchaseBase: sum(purchaseRows, 'base'),
      purchaseVat,
      // ภาษีที่ต้องชำระ (บวก) หรือชำระเกิน (ลบ) — รวมภาษีในใบเสร็จที่ไม่ได้ออกใบกำกับด้วย
      payable: round2(salesVat + receiptVat - purchaseVat),
    },
  };
}

export const TAX_COLUMNS = (kind) => [
  { key: 'no', label: 'ลำดับ' },
  { key: 'date', label: kind === 'sales' ? 'วันที่' : 'วันที่ใบกำกับ', map: (r) => r.date?.toISOString?.().slice(0, 10) ?? '' },
  { key: 'docNumber', label: kind === 'sales' ? 'เลขที่ใบกำกับภาษี' : 'เลขที่ใบกำกับภาษีผู้ขาย' },
  { key: 'name', label: kind === 'sales' ? 'ชื่อผู้ซื้อ' : 'ชื่อผู้ขาย' },
  { key: 'taxId', label: 'เลขประจำตัวผู้เสียภาษี' },
  { key: 'branch', label: 'สาขา', map: (r) => (r.branch === '00000' ? 'สำนักงานใหญ่' : r.branch ?? '') },
  { key: 'base', label: 'มูลค่าสินค้า/บริการ' },
  { key: 'vat', label: 'ภาษีมูลค่าเพิ่ม' },
];
