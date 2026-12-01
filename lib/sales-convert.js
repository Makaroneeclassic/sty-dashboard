/**
 * แปลงใบเสนอราคาหรือใบแจ้งหนี้เป็นใบเสร็จ/ใบกำกับภาษี
 *
 * แยกออกมาจาก route เพราะถูกเรียกจากสองทาง:
 *   1. คนกดปุ่ม "แปลงเป็นใบเสร็จ" เอง
 *   2. ระบบออกให้อัตโนมัติเมื่อรับเงินครบ (ตามที่ตกลงว่าเก็บครบแล้วต้องมีใบเสร็จทันที)
 *
 * เขียนไว้ที่เดียวเพื่อให้เอกสารที่ออกโดยคนกับที่ออกอัตโนมัติหน้าตาเหมือนกันเป๊ะ
 * — เลขที่เอกสารออกในทรานแซกชันเดียวกับที่สร้างใบ จึงไม่มีทางซ้ำแม้เกิดพร้อมกัน
 */

import { SALES_DOC_TYPES, buildIssuerSnapshot, nextDocNumber } from './tax';

/**
 * สถานะที่ใบต้นทางจะกลายเป็นหลังแปลง
 *
 * ใบเสนอราคาจบหน้าที่ตัวเองเมื่อถูกแปลง จึงเป็น "แปลงแล้ว" ได้เต็มปาก
 *
 * ใบแจ้งหนี้ต่างออกไป — ใบที่เก็บเงินครบแล้วต้องคงสถานะ "ชำระครบแล้ว" ไว้ เพราะ
 * รายงานยอดขายและการ์ดสรุปในหน้ารายการนับจากสถานะนี้ ถ้าเปลี่ยนเป็น "แปลงแล้ว"
 * ยอดที่เก็บได้จริงจะหายออกจากรายงานทันทีที่ออกใบเสร็จ ซึ่งกลับหัวกลับหางกับความจริง
 * ความเชื่อมโยงระหว่างสองใบเก็บไว้ที่ convertedFromId อยู่แล้ว ไม่ต้องพึ่งสถานะ
 */
function sourceStatusAfterConvert(doc) {
  return doc.docType === 'quotation' ? 'converted' : doc.status;
}

/**
 * @param {import('@prisma/client').Prisma.TransactionClient} tx
 * @param {object} doc เอกสารต้นทางพร้อม company และ items
 * @param {{targetType?: string, userId: string, paidAmount?: number}} opts
 */
export async function convertQuotation(tx, doc, { targetType, userId, paidAmount } = {}) {
  const type = targetType ?? (doc.company.vatRegistered ? 'receipt_tax_invoice' : 'receipt');

  if (SALES_DOC_TYPES[type]?.needsVatRegistration && !doc.company.vatRegistered) {
    throw new Error('บริษัทนี้ยังไม่ได้จดทะเบียน VAT จึงออกใบกำกับภาษีไม่ได้');
  }

  const issueDate = new Date();
  const docNumber = await nextDocNumber(tx, { company: doc.company, docType: type, issueDate });
  const paid = Number(paidAmount ?? 0);
  const fullyPaid = paid >= Number(doc.netPayable) - 0.01;

  const created = await tx.salesDocument.create({
    data: {
      companyId: doc.companyId,
      docType: type,
      docNumber,
      // ใบที่ออกเพราะรับเงินครบแล้ว ต้องขึ้นเป็น "ชำระครบ" ตั้งแต่วินาทีแรก
      status: fullyPaid ? 'paid' : 'sent',
      issueDate,
      // วันให้บริการติดไปกับงาน ไม่ใช่กับกระดาษ — ใบปลายทางต้องรับรู้รายได้วันเดียวกับต้นทาง
      serviceDate: doc.serviceDate ?? null,
      sentAt: issueDate,
      // ออกใหม่ = snapshot หัวบริษัทใหม่ ณ วันที่ออกใบเสร็จ
      issuerSnapshot: buildIssuerSnapshot(doc.company),

      customerName: doc.customerName,
      customerTaxId: doc.customerTaxId,
      customerBranch: doc.customerBranch,
      customerAddress: doc.customerAddress,
      customerPhone: doc.customerPhone,
      customerEmail: doc.customerEmail,
      contactPerson: doc.contactPerson,

      subtotal: doc.subtotal,
      discountAmount: doc.discountAmount,
      vatMode: doc.vatMode,
      vatRate: doc.vatRate,
      vatBase: doc.vatBase,
      vatAmount: doc.vatAmount,
      grandTotal: doc.grandTotal,
      withholdingRate: doc.withholdingRate,
      withholdingAmount: doc.withholdingAmount,
      netPayable: doc.netPayable,
      paidAmount: paid,
      paidAt: fullyPaid ? issueDate : null,

      notes: doc.notes,
      terms: doc.terms,
      convertedFromId: doc.id,
      // เซลตามไปกับงาน — ค่าคอมนับที่ใบปลายสาย (lib/commission.js)
      salesAgentId: doc.salesAgentId ?? null,
      commissionPercent: doc.commissionPercent ?? null,
      commissionMode: doc.commissionMode ?? null,
      sourceSystem: doc.sourceSystem,
      sourceRef: doc.sourceRef,
      createdById: userId,

      items: {
        create: doc.items.map((i) => ({
          sortOrder: i.sortOrder,
          name: i.name,
          description: i.description,
          quantity: i.quantity,
          unitLabel: i.unitLabel,
          unitPrice: i.unitPrice,
          discountAmount: i.discountAmount,
          lineTotal: i.lineTotal,
          isVatExempt: i.isVatExempt,
        })),
      },
    },
  });

  const nextStatus = sourceStatusAfterConvert(doc);
  if (nextStatus !== doc.status) {
    await tx.salesDocument.update({ where: { id: doc.id }, data: { status: nextStatus } });
  }
  return created;
}
