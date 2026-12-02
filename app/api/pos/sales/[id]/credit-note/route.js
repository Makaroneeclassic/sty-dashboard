/**
 * GET  /api/pos/sales/:id/credit-note — บิลต้นทาง + จำนวนที่ยังคืนได้ต่อบรรทัด
 * POST /api/pos/sales/:id/credit-note — รับคืนสินค้า ออกใบลดหนี้
 *   { lines: [{ itemId, quantity }], reason, refundMethod?: 'cash'|'transfer'|'promptpay'|'card' }
 *
 * - ราคาคืนใช้ราคาต่อหน่วยหลังส่วนลดบรรทัดของบิลเดิม (สัดส่วนส่วนลดท้ายบิลถูกหักด้วย)
 *   ลูกค้าจึงได้คืนเท่าที่จ่ายจริง ไม่ใช่ราคาป้าย
 * - คืนได้ไม่เกินจำนวนที่ขาย ลบด้วยที่คืนไปแล้วในใบลดหนี้ก่อนหน้า (ที่ไม่ถูกยกเลิก)
 * - ของกลับเข้าคลัง (ส่วนต่างบวก) ผูกกับใบลดหนี้ — ยกเลิกใบลดหนี้แล้วสต็อกกลับออกเอง
 * - บิลเงินสด: บันทึกคืนเงินบนใบลดหนี้ · บิลขายเชื่อที่ยังค้าง: หักยอดค้างของบิลเดิม
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { nextDocNumber, summariseDocument, buildIssuerSnapshot, round2 } from '@/lib/tax';
import { POS_BUSINESS_LINE, PAYMENT_METHODS } from '@/lib/pos';
import { postStock } from '@/lib/stock-ledger';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, notFound, readJson, routeError, isUuid } from '@/lib/json';

/** จำนวนที่ยังคืนได้ และราคาคืนต่อหน่วย ของแต่ละสินค้าในบิล */
async function returnable(db, doc) {
  const priorNotes = await db.salesDocument.findMany({
    where: { convertedFromId: doc.id, docType: 'credit_note', status: { not: 'cancelled' } },
    include: { items: true },
  });
  const returned = new Map();
  for (const n of priorNotes) for (const it of n.items) returned.set(it.itemId, (returned.get(it.itemId) ?? 0) + Number(it.quantity));

  // สัดส่วนส่วนลดท้ายบิล — กระจายตามยอดบรรทัด
  const subtotal = Number(doc.subtotal) || 0;
  const billDiscountRatio = subtotal > 0 ? Number(doc.discountAmount) / subtotal : 0;

  const perItem = new Map();
  for (const it of doc.items) {
    if (!it.itemId) continue;
    const p = perItem.get(it.itemId) ?? { itemId: it.itemId, name: it.name, unitLabel: it.unitLabel, sku: it.description, sold: 0, value: 0, isVatExempt: it.isVatExempt };
    p.sold += Number(it.quantity);
    p.value += Number(it.lineTotal) * (1 - billDiscountRatio);
    perItem.set(it.itemId, p);
  }
  return [...perItem.values()].map((p) => ({
    ...p,
    sold: round2(p.sold),
    returned: round2(returned.get(p.itemId) ?? 0),
    remaining: round2(p.sold - (returned.get(p.itemId) ?? 0)),
    unitRefund: p.sold > 0 ? round2(p.value / p.sold) : 0,
  }));
}

async function loadDoc(session, id) {
  if (!isUuid(id)) return null;
  return prisma.salesDocument.findFirst({
    where: { id, companyId: session.companyId, docType: { not: 'credit_note' } },
    include: { items: { orderBy: { sortOrder: 'asc' } } },
  });
}

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'pos.refund');
  if (response) return response;
  const { id } = await params;
  try {
    const doc = await loadDoc(session, id);
    if (!doc) return notFound('ไม่พบบิลนี้');
    return ok({ doc: { id: doc.id, docNumber: doc.docNumber, docType: doc.docType, status: doc.status, customerName: doc.customerName, grandTotal: doc.grandTotal }, lines: await returnable(prisma, doc) });
  } catch (err) {
    return routeError('[api/pos/sales/:id/credit-note GET]', err);
  }
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'pos.refund');
  if (response) return response;
  const { id } = await params;
  const body = await readJson(request);
  const reason = String(body?.reason ?? '').trim();
  if (!reason) return badRequest('ระบุเหตุผลที่รับคืน เช่น สินค้าผิดรุ่น / ชำรุด');
  const wanted = (Array.isArray(body?.lines) ? body.lines : []).filter((l) => isUuid(l?.itemId) && Number(l?.quantity) > 0);
  if (!wanted.length) return badRequest('เลือกสินค้าที่รับคืนและจำนวน');

  try {
    const doc = await loadDoc(session, id);
    if (!doc) return notFound('ไม่พบบิลนี้');
    if (doc.status === 'cancelled') return badRequest('บิลนี้ถูกยกเลิกแล้ว');
    if (!doc.stockPosted && doc.businessLine !== POS_BUSINESS_LINE) return badRequest('ออกใบลดหนี้ได้เฉพาะบิลขายสินค้า');

    const company = await prisma.company.findUnique({ where: { id: doc.companyId } });
    const result = await prisma.$transaction(async (tx) => {
      // คิดจำนวนที่คืนได้ใหม่ในทรานแซกชัน — กันกดคืนซ้ำพร้อมกันสองเครื่อง
      const avail = new Map((await returnable(tx, doc)).map((l) => [l.itemId, l]));
      const lines = wanted.map((w) => {
        const a = avail.get(w.itemId);
        const qty = round2(Number(w.quantity));
        if (!a) throw Object.assign(new Error('x'), { userMessage: 'มีสินค้าที่ไม่อยู่ในบิลนี้' });
        if (qty > a.remaining) throw Object.assign(new Error('x'), { userMessage: `${a.name} คืนได้อีกไม่เกิน ${a.remaining} ${a.unitLabel}` });
        return { ...a, quantity: qty };
      });

      const sum = summariseDocument({
        items: lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitRefund, isVatExempt: l.isVatExempt })),
        vatMode: doc.vatMode,
        vatRate: Number(doc.vatRate),
      });
      const now = new Date();
      const issueDate = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(now)}T00:00:00.000Z`);
      const docNumber = await nextDocNumber(tx, { company, docType: 'credit_note', issueDate: now });
      const unpaidCredit = Math.max(0, round2(Number(doc.grandTotal) - Number(doc.paidAmount)));
      const applyToOriginal = Math.min(unpaidCredit, sum.grandTotal);
      const refundCash = round2(sum.grandTotal - applyToOriginal);
      const method = PAYMENT_METHODS[body?.refundMethod] ? body.refundMethod : 'cash';

      const note = await tx.salesDocument.create({
        data: {
          companyId: doc.companyId,
          docType: 'credit_note',
          docNumber,
          status: 'paid',
          issueDate,
          issuerSnapshot: buildIssuerSnapshot(company),
          customerName: doc.customerName,
          customerTaxId: doc.customerTaxId,
          customerBranch: doc.customerBranch,
          customerAddress: doc.customerAddress,
          customerPhone: doc.customerPhone,
          partnerId: doc.partnerId,
          convertedFromId: doc.id,
          subtotal: sum.subtotal,
          discountAmount: 0,
          vatMode: sum.vatMode,
          vatRate: sum.vatRate,
          vatBase: sum.vatBase,
          vatAmount: sum.vatAmount,
          grandTotal: sum.grandTotal,
          netPayable: sum.grandTotal,
          paidAmount: sum.grandTotal,
          paymentMethod: refundCash > 0 ? method : 'credit',
          paidAt: now,
          notes: `อ้างอิงเอกสารเลขที่ ${doc.docNumber} ลงวันที่ ${doc.issueDate.toISOString().slice(0, 10)}\nเหตุผล: ${reason}`.slice(0, 2000),
          businessLine: POS_BUSINESS_LINE,
          stockPosted: true,
          createdById: session.sub,
          items: {
            create: sum.lines.map((l, i) => ({
              sortOrder: i,
              itemId: lines[i].itemId,
              name: lines[i].name,
              description: lines[i].sku,
              quantity: l.quantity,
              unitLabel: lines[i].unitLabel,
              unitPrice: l.unitPrice,
              lineTotal: l.lineTotal,
              isVatExempt: Boolean(l.isVatExempt),
            })),
          },
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });

      if (refundCash > 0) {
        await tx.salesPayment.create({
          data: { companyId: doc.companyId, documentId: note.id, kind: 'refund', amount: refundCash, method, paidAt: now, recordedById: session.sub, note: `คืนเงินลูกค้า ตามใบลดหนี้ ${docNumber}` },
        });
      }
      if (applyToOriginal > 0) {
        // บิลขายเชื่อที่ยังค้าง — ใบลดหนี้หักยอดค้างแทนการคืนเงินสด
        await tx.salesPayment.create({
          data: { companyId: doc.companyId, documentId: doc.id, kind: 'credit_note', amount: applyToOriginal, method: 'credit_note', reference: docNumber, paidAt: now, recordedById: session.sub },
        });
        const paid = round2(Number(doc.paidAmount) + applyToOriginal);
        await tx.salesDocument.update({
          where: { id: doc.id },
          data: { paidAmount: paid, status: paid >= Number(doc.grandTotal) ? 'paid' : 'partial' },
        });
      }

      await postStock(tx, {
        companyId: doc.companyId,
        sourceDocType: 'sales_document',
        sourceDocId: note.id,
        reference: docNumber,
        note: `รับคืนจาก ${doc.docNumber}: ${reason}`.slice(0, 500),
        createdById: session.sub,
        lines: lines.map((l) => ({ itemId: l.itemId, delta: l.quantity, movement: 'receive' })),
      });
      return { note, refundCash, applyToOriginal };
    });

    await writeAudit({
      session,
      action: 'pos.credit_note',
      entityType: 'sales_document',
      entityId: result.note.id,
      after: { docNumber: result.note.docNumber, original: doc.docNumber, total: Number(result.note.grandTotal), reason },
      companyId: doc.companyId,
      request,
    });
    return created({ doc: { ...result.note, originalNumber: doc.docNumber }, refund: result.refundCash, appliedToOriginal: result.applyToOriginal });
  } catch (err) {
    if (err?.userMessage) return badRequest(err.userMessage);
    return routeError('[api/pos/sales/:id/credit-note POST]', err);
  }
}
