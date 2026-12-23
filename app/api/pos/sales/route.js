/**
 * GET  /api/pos/sales — บิลที่ออกจากหน้า POS วันนี้ (ล่าสุด 30 ใบ) สำหรับพิมพ์ซ้ำ
 * POST /api/pos/sales — ออกบิลขายหน้าร้าน
 *
 * body: {
 *   billType: 'receipt' | 'receipt_tax_invoice' | 'invoice' | 'tax_invoice',
 *   partnerId?: uuid,
 *   customer?: { name, taxId, branch, address, phone }   // ทับข้อมูลจากคู่ค้าได้ (ใบกำกับภาษี)
 *   lines: [{ itemId, quantity, unitPrice, discountAmount? }],
 *   discountAmount?: number,                              // ส่วนลดท้ายบิล
 *   payment?: { method: 'cash'|'transfer'|'promptpay'|'card', received?: number, reference? }
 *   note?: string,
 *   quotationId?: uuid                                   // เปิดบิลจากใบเสนอราคา (หักมัดจำที่รับไว้ · ปิดใบเสนอราคา)
 *   replacesId?: uuid, replaceReason?: string            // แก้ไขบิล: ยกเลิกบิลนี้แล้วออกใหม่แทน (lib/pos-reissue.js)
 * }
 *
 * ทุกอย่างอยู่ในทรานแซกชันเดียว: ออกเลขใบ (คำนำหน้าตามข้อมูลบริษัท) → บันทึกบิล + รายการ
 * → บันทึกรับเงิน (บิลเงินสด) → ตัดสต็อกทุกบรรทัดที่เป็นสินค้าตัดสต็อก → ราคาล่าสุดของลูกค้า
 * ถ้าขั้นใดล้ม ไม่มีอะไรถูกบันทึกเลย เลขใบไม่ถูกกิน
 *
 * ราคาและต้นทุนรับจากหน้าเว็บเฉพาะราคาขาย (พนักงานต่อราคาได้) ส่วนชื่อ หน่วย ต้นทุน อ่านจาก
 * ฐานข้อมูลเสมอ — ไม่เชื่อสิ่งที่หน้าเว็บส่งมา
 *
 * สต็อกติดลบได้ตั้งใจ: ยอดในระบบอาจคลาดจากของจริง (ยังไม่ได้นับยกมา / รับของยังไม่ได้บันทึก)
 * การห้ามขายตอนสต็อกไม่พอจะทำให้หน้าร้านขายของที่มีอยู่จริงไม่ได้ — ให้แก้ด้วยการปรับยอดตามการนับจริง
 */

import { prisma } from '@/lib/db';
import { warrantyQr } from '@/lib/warranty';
import { authorize } from '@/lib/session';
import { nextDocNumber, summariseDocument, buildIssuerSnapshot, round2, BLANK_DATE_DOC_TYPES } from '@/lib/tax';
import { POS_BILL_TYPES, POS_BUSINESS_LINE, PAYMENT_METHODS, WALK_IN_NAME, taxInvoiceMissing, printCompanyOf } from '@/lib/pos';
import { PRODUCT_TYPE } from '@/lib/shop';
import { postStock, reverseStock } from '@/lib/stock-ledger';
import { reissueProblem, REISSUE_INCLUDE } from '@/lib/pos-reissue';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, forbidden, readJson, routeError, isUuid } from '@/lib/json';

const MAX_LINES = 200;

export async function GET(request) {
  const { session, response } = await authorize(request, 'pos.sell');
  if (response) return response;
  const start = new Date();
  start.setTime(start.getTime() - 24 * 3_600_000);
  try {
    const docs = await prisma.salesDocument.findMany({
      where: { companyId: session.companyId, businessLine: POS_BUSINESS_LINE, createdAt: { gte: start } },
      select: { id: true, docNumber: true, docType: true, customerName: true, grandTotal: true, status: true, paymentMethod: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return ok({ docs });
  } catch (err) {
    return routeError('[api/pos/sales GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'pos.sell');
  if (response) return response;
  const body = await readJson(request);

  const bill = POS_BILL_TYPES[body?.billType];
  if (!bill) return badRequest('เลือกชนิดบิลก่อน');
  const rawLines = Array.isArray(body?.lines) ? body.lines : [];
  if (!rawLines.length) return badRequest('ยังไม่มีสินค้าในบิล');
  if (rawLines.length > MAX_LINES) return badRequest(`บิลหนึ่งมีได้ไม่เกิน ${MAX_LINES} รายการ`);

  // ---- ตรวจบรรทัด ---------------------------------------------------------
  const lines = [];
  for (const [i, l] of rawLines.entries()) {
    const quantity = Number(l?.quantity);
    const unitPrice = Number(l?.unitPrice);
    const discountAmount = Number(l?.discountAmount ?? 0);
    if (!isUuid(l?.itemId)) return badRequest(`รายการที่ ${i + 1}: ไม่ได้ระบุสินค้า`);
    if (!Number.isFinite(quantity) || quantity <= 0) return badRequest(`รายการที่ ${i + 1}: จำนวนต้องมากกว่า 0`);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) return badRequest(`รายการที่ ${i + 1}: กรุณากรอกราคาขาย`);
    if (!Number.isFinite(discountAmount) || discountAmount < 0 || discountAmount > quantity * unitPrice) {
      return badRequest(`รายการที่ ${i + 1}: ส่วนลดไม่ถูกต้อง`);
    }
    // รายละเอียดที่แคชเชียร์พิมพ์เพิ่มใต้ชื่อสินค้า (เลขเครื่อง · สเปก · หมายเหตุ) — ไม่บังคับ
    const description = String(l?.description ?? '').trim().slice(0, 1000) || null;
    lines.push({ itemId: l.itemId, quantity: round2(quantity), unitPrice: round2(unitPrice), discountAmount: round2(discountAmount), description });
  }

  const companyId = session.companyId;
  try {
    const [company, items, partner] = await Promise.all([
      prisma.company.findUnique({ where: { id: companyId } }),
      prisma.inventoryItem.findMany({
        where: { companyId, id: { in: [...new Set(lines.map((l) => l.itemId))] }, itemType: PRODUCT_TYPE },
        select: { id: true, sku: true, name: true, unit: true, unitCost: true, taxType: true, tracksStock: true },
      }),
      isUuid(body?.partnerId)
        ? prisma.partner.findFirst({
            where: { id: body.partnerId, companyId, isActive: true },
            include: { addresses: { where: { isDefault: true }, take: 1 } },
          })
        : null,
    ]);
    if (!company) return forbidden();
    if (bill.tax && !company.vatRegistered) return badRequest('บริษัทยังไม่ได้ตั้งเป็นผู้จด VAT จึงออกใบกำกับภาษีไม่ได้');
    const byId = new Map(items.map((it) => [it.id, it]));
    const missingItem = lines.find((l) => !byId.has(l.itemId));
    if (missingItem) return badRequest('มีสินค้าในบิลที่ไม่พบหรือถูกลบไปแล้ว — ยิงใหม่อีกครั้ง');
    if (body?.partnerId && !partner) return badRequest('ไม่พบลูกค้าที่เลือก');

    // ---- เปิดบิลจากใบเสนอราคา ---------------------------------------------
    let quotation = null;
    if (body?.quotationId) {
      quotation = isUuid(body.quotationId)
        ? await prisma.salesDocument.findFirst({
            // ใบแจ้งหนี้ที่ยังไม่ตัดสต็อกเปิดบิลได้เหมือนใบเสนอราคา (ใบเสนอราคา → ใบแจ้งหนี้ → ใบเสร็จ)
            where: { id: body.quotationId, companyId, deletedAt: null, OR: [{ docType: 'quotation' }, { docType: 'invoice', stockPosted: false }] },
            include: { convertedTo: { where: { status: { not: 'cancelled' } }, select: { docNumber: true } } },
          })
        : null;
      if (!quotation) return badRequest('ไม่พบใบเสนอราคา/ใบแจ้งหนี้ที่อ้างถึง');
      const kind = quotation.docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสนอราคา';
      if (quotation.status === 'cancelled') return badRequest(`${kind} ${quotation.docNumber} ถูกยกเลิกแล้ว`);
      if (quotation.convertedTo.length) {
        return badRequest(`${kind} ${quotation.docNumber} เปิดบิลไปแล้ว (${quotation.convertedTo[0].docNumber})`);
      }
      // ลูกค้ามาจ่ายตามใบแจ้งหนี้ — ต้องออกใบเสร็จ ขายเชื่อซ้ำจะได้ลูกหนี้สองใบต่องานเดียว
      if (quotation.docType === 'invoice' && bill.credit) {
        return badRequest('เปิดบิลจากใบแจ้งหนี้ต้องเป็นใบเสร็จ (เงินสด/โอน) — ใบแจ้งหนี้คือการขายเชื่ออยู่แล้ว');
      }
    }
    if (bill.credit && !partner) return badRequest('ขายเชื่อต้องเลือกลูกค้าก่อน');

    // ---- แก้ไขบิล: ยกเลิกบิลเดิมแล้วออกใหม่ ---------------------------------
    let original = null;
    if (body?.replacesId) {
      if (quotation) return badRequest('แก้ไขบิลพร้อมเปิดจากใบเสนอราคาไม่ได้');
      original = isUuid(body.replacesId)
        ? await prisma.salesDocument.findFirst({ where: { id: body.replacesId, companyId }, include: REISSUE_INCLUDE })
        : null;
      const problem = reissueProblem(session, original);
      if (problem) return badRequest(problem);
    }
    const replaceReason = String(body?.replaceReason ?? '').trim().slice(0, 300) || 'ลูกค้าเพิ่ม/แก้รายการ';

    // ---- ข้อมูลลูกค้าบนบิล (snapshot) -------------------------------------
    const c = body?.customer ?? {};
    const addr = partner?.addresses?.[0];
    const customer = {
      customerName: String(c.name ?? '').trim() || partner?.name || WALK_IN_NAME,
      customerTaxId: String(c.taxId ?? partner?.taxId ?? '').replace(/\D/g, '') || null,
      customerBranch: String(c.branch ?? partner?.taxBranch ?? '').trim() || null,
      customerAddress: String(c.address ?? '').trim() || [addr?.addressLine, addr?.province, addr?.postalCode].filter(Boolean).join(' ') || null,
      customerPhone: String(c.phone ?? '').trim() || partner?.mobile || partner?.phone || null,
    };
    if (bill.tax) {
      const missing = taxInvoiceMissing(customer);
      if (missing.length) return badRequest(`ใบกำกับภาษีต้องมี ${missing.join(' · ')}`);
    }

    // ---- ยอดเงิน -------------------------------------------------------------
    const docItems = lines.map((l, i) => {
      const it = byId.get(l.itemId);
      return {
        sortOrder: i,
        itemId: it.id,
        name: it.name,
        // ไม่ได้พิมพ์รายละเอียด = รหัสสินค้า (แบบเดิม) — สลิปแยกออกได้ด้วยการเทียบกับ sku
        description: l.description || it.sku,
        quantity: l.quantity,
        unitLabel: String(it.unit || 'ชิ้น').slice(0, 32),
        unitPrice: l.unitPrice,
        discountAmount: l.discountAmount,
        isVatExempt: it.taxType === 'N',
        unitCostAtSale: it.unitCost,
      };
    });
    // บิลที่ไม่ใช่ใบกำกับภาษี คิด VAT ตามที่ตั้งไว้ในข้อมูลบริษัท (receiptChargesVat)
    const chargeVat = company.vatRegistered && (bill.tax || company.receiptChargesVat !== false);
    const sum = summariseDocument({
      items: docItems,
      discountAmount: Number(body?.discountAmount ?? 0) || 0,
      vatMode: chargeVat ? 'inclusive' : 'none',
      vatRate: chargeVat ? Number(company.vatRate ?? 7) : 0,
    });
    if (sum.grandTotal <= 0) return badRequest('ยอดสุทธิต้องมากกว่า 0');

    // เงินมัดจำที่รับไว้ที่ใบเสนอราคา — นับเป็นเงินที่ชำระแล้วของบิลนี้ (เงินจริงบันทึกอยู่ที่ใบเสนอราคา)
    // แก้ไขบิล: เงินที่จ่ายไว้ในบิลเดิมย้ายมานับในบิลนี้ (แถวรับชำระย้ายตามมาด้วย)
    const carried = original ? round2(Number(original.paidAmount ?? 0)) : 0;
    if (original && carried > sum.grandTotal) {
      return badRequest(
        `ยอดบิลใหม่ ${sum.grandTotal.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท น้อยกว่าที่ลูกค้าจ่ายไปแล้ว ${carried.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท — ถ้าลูกค้าคืนของ ให้ใช้ "รับคืนสินค้า" ที่บิลเดิม`
      );
    }
    const deposit = quotation ? Math.min(round2(Number(quotation.paidAmount ?? 0)), sum.grandTotal) : carried;
    const due = round2(sum.grandTotal - deposit);

    // ---- การชำระ (บิลเงินสด) -----------------------------------------------
    let method = null;
    let received = null;
    let change = 0;
    if (!bill.credit) {
      method = PAYMENT_METHODS[body?.payment?.method] ? body.payment.method : 'cash';
      received = method === 'cash' && body?.payment?.received != null && body.payment.received !== '' ? round2(Number(body.payment.received)) : due;
      if (!Number.isFinite(received) || received < due) {
        return badRequest(`รับเงินไม่พอ — ต้องรับ ${due.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท`);
      }
      change = round2(received - due);
    }
    const creditPaid = bill.credit ? deposit : sum.grandTotal;

    const now = new Date();
    const issueDate = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(now)}T00:00:00.000Z`);
    const creditDays = partner?.creditDays ?? 30;
    const note = String(body?.note ?? '').trim().slice(0, 500) || null;

    const doc = await prisma.$transaction(async (tx) => {
      // แก้ไขบิล: ยกเลิกบิลเดิมก่อน (กันสองเครื่องแก้บิลเดียวกันพร้อมกัน) แล้วคืนสต็อก
      if (original) {
        const voided = await tx.salesDocument.updateMany({
          where: { id: original.id, status: { not: 'cancelled' } },
          data: { status: 'cancelled', stockPosted: false, shareEnabled: false, shareTokenHash: null },
        });
        if (!voided.count) throw Object.assign(new Error('x'), { userMessage: `บิล ${original.docNumber} เพิ่งถูกยกเลิกหรือแก้ไปแล้ว — ตรวจที่รายการบิลล่าสุด` });
        if (original.stockPosted) {
          await reverseStock(tx, {
            companyId,
            sourceDocType: 'sales_document',
            sourceDocId: original.id,
            reference: `แก้ไขบิล ${original.docNumber}`,
            note: replaceReason,
            createdById: session.sub,
          });
        }
      }
      const docNumber = await nextDocNumber(tx, { company, docType: bill.docType, issueDate: now });
      const saved = await tx.salesDocument.create({
        data: {
          companyId,
          docType: bill.docType,
          docNumber,
          status: !bill.credit || creditPaid >= sum.grandTotal ? 'paid' : creditPaid > 0 ? 'partial' : 'sent',
          issueDate,
          dueDate: bill.credit ? new Date(issueDate.getTime() + creditDays * 86_400_000) : null,
          // ขายเชื่อ (ไม่มีใบกำกับ) เลือกเว้นวันที่ไว้เขียนเองได้ — ใบกำกับภาษีกฎหมายบังคับวันที่
          hideIssueDate: body.hideIssueDate === true && BLANK_DATE_DOC_TYPES.includes(bill.docType),
          issuerSnapshot: buildIssuerSnapshot(company),
          ...customer,
          partnerId: partner?.id ?? null,
          subtotal: sum.subtotal,
          discountAmount: sum.discountAmount,
          vatMode: sum.vatMode,
          vatRate: sum.vatRate,
          vatBase: sum.vatBase,
          vatAmount: sum.vatAmount,
          grandTotal: sum.grandTotal,
          netPayable: sum.netPayable,
          paidAmount: creditPaid,
          paymentMethod: bill.credit ? 'credit' : method,
          paymentRef: String(body?.payment?.reference ?? '').trim().slice(0, 120) || null,
          paidAt: bill.credit ? null : now,
          notes: company.paymentNote ?? null,
          internalNotes: [note, original ? `แทนบิล ${original.docNumber} (ยกเลิกแล้ว) — ${replaceReason}${carried > 0 ? ` · ยกยอดที่จ่ายไว้ ${carried.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท` : ''}` : null, quotation && deposit > 0 ? `หักมัดจำ ${deposit.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท ที่รับไว้ใน${quotation.docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสนอราคา'} ${quotation.docNumber}` : null].filter(Boolean).join('\n') || null,
          convertedFromId: quotation?.id ?? null,
          businessLine: POS_BUSINESS_LINE,
          stockPosted: true,
          createdById: session.sub,
          items: {
            create: sum.lines.map((l) => ({
              sortOrder: l.sortOrder,
              itemId: l.itemId,
              name: l.name,
              description: l.description,
              quantity: l.quantity,
              unitLabel: l.unitLabel,
              unitPrice: l.unitPrice,
              discountAmount: l.discountAmount,
              lineTotal: l.lineTotal,
              isVatExempt: l.isVatExempt,
              unitCostAtSale: l.unitCostAtSale,
            })),
          },
        },
        include: { items: { orderBy: { sortOrder: 'asc' }, include: { item: { select: { sku: true } } } } },
      });

      if (original) {
        // เงิน รูปใบรับประกัน และงานติดตามของบิลเดิม ย้ายมาอยู่กับบิลใหม่
        await tx.salesPayment.updateMany({ where: { documentId: original.id }, data: { documentId: saved.id } });
        await tx.salesWarrantyPhoto.updateMany({ where: { documentId: original.id }, data: { documentId: saved.id } });
        await tx.salesFollowUp.updateMany({ where: { documentId: original.id }, data: { documentId: saved.id } });
        await tx.salesDocument.update({
          where: { id: original.id },
          data: { internalNotes: [original.internalNotes, `ยกเลิก: แก้ไขบิล — ออกใหม่เป็น ${saved.docNumber} (${replaceReason})`].filter(Boolean).join('\n') },
        });
      }

      if (!bill.credit && due > 0) {
        await tx.salesPayment.create({
          data: { companyId, documentId: saved.id, kind: deposit > 0 ? 'balance' : 'full', amount: due, method, reference: saved.paymentRef, paidAt: now, recordedById: session.sub },
        });
      }

      // ปิดใบเสนอราคา — อ่านซ้ำในทรานแซกชันกันสองเครื่องเปิดบิลจากใบเดียวกันพร้อมกัน
      if (quotation) {
        // ใบแจ้งหนี้ที่รับเงินครบไว้ก่อนแล้วคงสถานะ "ชำระครบ" (รายงานนับจากสถานะนี้ ดู lib/sales-convert.js)
        const closed = await tx.salesDocument.updateMany({
          where: { id: quotation.id, status: { notIn: ['cancelled', 'converted'] } },
          data: { status: quotation.docType === 'invoice' && quotation.status === 'paid' ? 'paid' : 'converted' },
        });
        const already = await tx.salesDocument.count({
          where: { convertedFromId: quotation.id, status: { not: 'cancelled' }, id: { not: saved.id } },
        });
        if (!closed.count || already) {
          throw Object.assign(new Error('x'), { userMessage: `ใบเสนอราคา ${quotation.docNumber} เพิ่งถูกเปิดบิลไปแล้ว — ตรวจที่รายการบิลล่าสุด` });
        }
      }

      // ตัดสต็อก (ส่วนต่างติดลบ) — รวมบรรทัดสินค้าเดียวกันและข้ามสินค้าที่ไม่ตัดสต็อกให้เอง
      await postStock(tx, {
        companyId,
        sourceDocType: 'sales_document',
        sourceDocId: saved.id,
        reference: saved.docNumber,
        note: `ขาย ${customer.customerName}`.slice(0, 500),
        createdById: session.sub,
        lines: sum.lines.map((l) => ({ itemId: l.itemId, delta: -l.quantity, movement: 'issue' })),
      });

      // ราคาล่าสุดต่อลูกค้า — ครั้งหน้าขายลูกค้ารายนี้จะเสนอราคานี้
      if (partner) {
        for (const l of sum.lines) {
          await tx.partnerLastPrice.upsert({
            where: { partnerId_itemId: { partnerId: partner.id, itemId: l.itemId } },
            update: { lastPrice: l.unitPrice, lastDate: now, sourceRef: saved.docNumber },
            create: { companyId, partnerId: partner.id, itemId: l.itemId, lastPrice: l.unitPrice, lastDate: now, sourceRef: saved.docNumber },
          });
        }
      }
      return saved;
    });

    if (original) {
      await writeAudit({
        session,
        action: 'pos.reissue',
        entityType: 'sales_document',
        entityId: original.id,
        before: { docNumber: original.docNumber, grandTotal: Number(original.grandTotal), docType: original.docType },
        after: { replacedBy: doc.docNumber, grandTotal: sum.grandTotal, docType: bill.docType, carried, reason: replaceReason },
        companyId,
        request,
      });
    }
    await writeAudit({
      session,
      action: 'pos.sale',
      entityType: 'sales_document',
      entityId: doc.id,
      after: { docNumber: doc.docNumber, grandTotal: sum.grandTotal, lines: lines.length },
      companyId,
      request,
    });

    // QR หน้ารับประกัน — ขึ้นเมื่อแนบรูปใบรับประกันแล้ว (บิลเพิ่งออกยังไม่มี → แนบแล้วกด "พิมพ์สลิป" อีกครั้ง)
    const warrantyQrSvg = (await warrantyQr(doc, { onlyWithPhotos: true }).catch(() => null))?.svg ?? null;
    return created({ doc: { ...doc, warrantyQrSvg, printCompany: printCompanyOf(company) }, received, change, depositApplied: deposit, due, replaced: original?.docNumber ?? null });
  } catch (err) {
    if (err?.userMessage) return badRequest(err.userMessage);
    return routeError('[api/pos/sales POST]', err);
  }
}
