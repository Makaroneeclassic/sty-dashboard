/**
 * GET   /api/purchases/:id — เอกสารรับสินค้า + รายการ + การจ่ายเงิน
 * PATCH /api/purchases/:id — { action: 'cancel', reason } ยกเลิกใบรับ (สต็อกออกคืน)
 *                          — { action: 'details', dueDate?, payToAccount? } แก้วันครบกำหนด/บัญชีที่ต้องโอนจ่าย
 *                          — { action: 'editItems', reason, lines, discountAmount, confirmNegative? }
 *                            แก้จำนวน/ราคา/ส่วนลดที่ลงผิด (สต็อกและต้นทุนเฉลี่ยปรับตาม)
 *
 * ยกเลิกได้เมื่อยังไม่ได้จ่ายเงิน — จ่ายไปแล้วต้องลบรายการจ่ายก่อน ไม่งั้นยอดเงินที่จ่ายออกจะลอย
 * ต้นทุนเฉลี่ยไม่ถูกย้อน (ดู lib/stock-ledger.js#reverseStock)
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { reverseStock, reviseStockReceipt } from '@/lib/stock-ledger';
import { summarisePurchase, purchaseStatusOf } from '@/lib/goods-receipt';
import { round2 } from '@/lib/tax';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, conflict, readJson, routeError, isUuid } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'receiving.view');
  if (response) return response;
  const { id } = await params;
  if (!isUuid(id)) return notFound('ไม่พบเอกสารนี้');
  try {
    const doc = await prisma.purchaseDocument.findFirst({
      where: { id, companyId: session.companyId },
      include: {
        items: { orderBy: { sortOrder: 'asc' }, include: { item: { select: { sku: true } } } },
        payments: { orderBy: { paidAt: 'asc' } },
      },
    });
    if (!doc) return notFound('ไม่พบเอกสารนี้');
    return ok({ doc });
  } catch (err) {
    return routeError('[api/purchases/:id GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'receiving.manage');
  if (response) return response;
  const { id } = await params;
  const body = await readJson(request);
  if (body?.action === 'details') return updateDetails(request, session, id, body);
  if (body?.action === 'editItems') return editItems(request, session, id, body);
  if (body?.action !== 'cancel') return badRequest('การกระทำไม่ถูกต้อง');
  const reason = String(body?.reason ?? '').trim();
  if (!reason) return badRequest('ระบุเหตุผลที่ยกเลิก');
  try {
    const doc = await prisma.purchaseDocument.findFirst({ where: { id, companyId: session.companyId }, include: { payments: true } });
    if (!doc) return notFound('ไม่พบเอกสารนี้');
    if (doc.status === 'cancelled') return badRequest('เอกสารนี้ถูกยกเลิกแล้ว');
    if (doc.payments.length) return badRequest('มีการบันทึกจ่ายเงินแล้ว — ลบรายการจ่ายก่อนจึงยกเลิกได้');

    await prisma.$transaction(async (tx) => {
      if (doc.stockPosted) {
        await reverseStock(tx, {
          companyId: doc.companyId,
          sourceDocType: 'purchase_document',
          sourceDocId: doc.id,
          reference: `ยกเลิก ${doc.docNumber}`,
          note: reason.slice(0, 500),
          createdById: session.sub,
        });
      }
      await tx.purchaseDocument.update({
        where: { id: doc.id },
        data: { status: 'cancelled', stockPosted: false, cancelledAt: new Date(), cancelReason: reason },
      });
    });
    await writeAudit({ session, action: 'purchase.cancel', entityType: 'purchase_document', entityId: doc.id, after: { reason }, companyId: doc.companyId, request });
    return ok({ status: 'cancelled' });
  } catch (err) {
    return routeError('[api/purchases/:id PATCH]', err);
  }
}

/**
 * แก้วันครบกำหนดชำระ / บัญชีที่ต้องโอนจ่าย — บิลจริงของผู้จำหน่ายมักมาทีหลังของ
 * แก้ได้จนกว่าจะจ่ายครบหรือยกเลิก (หลังจากนั้นเป็นประวัติ ไม่ควรเปลี่ยน)
 */
async function updateDetails(request, session, id, body) {
  if (!isUuid(id)) return notFound('ไม่พบเอกสารนี้');
  try {
    const doc = await prisma.purchaseDocument.findFirst({ where: { id, companyId: session.companyId } });
    if (!doc) return notFound('ไม่พบเอกสารนี้');
    if (doc.status === 'cancelled' || doc.status === 'paid') return badRequest('เอกสารนี้จ่ายครบหรือยกเลิกแล้ว แก้ไม่ได้');

    const data = {};
    if (body.dueDate !== undefined) {
      if (doc.paymentTerm !== 'credit') return badRequest('ใบนี้ไม่ใช่การซื้อเชื่อ');
      const s = String(body.dueDate ?? '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return badRequest('วันครบกำหนดไม่ถูกต้อง');
      const due = new Date(`${s}T00:00:00.000Z`);
      if (due < doc.issueDate) return badRequest('วันครบกำหนดชำระต้องไม่ก่อนวันที่รับของ');
      data.dueDate = due;
    }
    if (body.payToAccount !== undefined) data.payToAccount = String(body.payToAccount ?? '').trim().slice(0, 200) || null;
    if (!Object.keys(data).length) return badRequest('ไม่มีอะไรให้บันทึก');

    const updated = await prisma.purchaseDocument.update({ where: { id }, data });
    await writeAudit({
      session,
      action: 'purchase.details',
      entityType: 'purchase_document',
      entityId: id,
      before: { dueDate: doc.dueDate, payToAccount: doc.payToAccount },
      after: { dueDate: updated.dueDate, payToAccount: updated.payToAccount },
      companyId: doc.companyId,
      request,
    });
    return ok({ dueDate: updated.dueDate, payToAccount: updated.payToAccount });
  } catch (err) {
    return routeError('[api/purchases/:id details]', err);
  }
}

/**
 * แก้จำนวน / ราคา / ส่วนลด ที่ลงผิดในใบรับสินค้า
 *
 * - บรรทัดที่ไม่ส่งมา = ลบออก (ต้องเหลืออย่างน้อย 1) · เพิ่มสินค้าใหม่ไม่ได้ (ทำใบรับใหม่)
 * - สต็อกลงเฉพาะส่วนต่าง และต้นทุนเฉลี่ยถอดของเดิมใส่ของใหม่ (lib/stock-ledger.js#reviseStockReceipt)
 * - ใบเงินสด: รายการจ่ายอัตโนมัติเปลี่ยนตามยอดใหม่ (จ่ายตามบิลจริงอยู่แล้ว)
 * - ใบเครดิต: ยอดใหม่ต่ำกว่าที่จ่ายไปแล้วไม่ได้ — เงินที่จ่ายเกินต้องไม่ลอยอยู่เงียบ ๆ
 * - แก้แล้วสต็อกติดลบ (ขายไปแล้ว) ต้องยืนยันก่อน (confirmNegative)
 */
async function editItems(request, session, id, body) {
  if (!isUuid(id)) return notFound('ไม่พบเอกสารนี้');
  const reason = String(body?.reason ?? '').trim();
  if (!reason) return badRequest('ระบุเหตุผลที่แก้ไข');
  const raw = Array.isArray(body?.lines) ? body.lines : [];
  if (!raw.length) return badRequest('ต้องเหลือสินค้าอย่างน้อย 1 รายการ — ถ้ารับผิดทั้งใบให้ยกเลิกใบแทน');

  try {
    const doc = await prisma.purchaseDocument.findFirst({
      where: { id, companyId: session.companyId },
      include: { items: { orderBy: { sortOrder: 'asc' } }, payments: true, company: { select: { vatRegistered: true } } },
    });
    if (!doc) return notFound('ไม่พบเอกสารนี้');
    if (doc.status === 'cancelled') return badRequest('เอกสารนี้ถูกยกเลิกแล้ว');
    if (doc.sourceSystem) return badRequest('ใบที่ยกมาจาก ProMaxx แก้ไม่ได้');

    const byId = new Map(doc.items.map((it) => [it.id, it]));
    const seen = new Set();
    const lines = [];
    for (const [i, l] of raw.entries()) {
      const old = byId.get(l?.id);
      if (!old || seen.has(old.id)) return badRequest(`รายการที่ ${i + 1}: ไม่พบในใบนี้`);
      seen.add(old.id);
      const quantity = Number(l?.quantity);
      const unitPrice = Number(l?.unitPrice);
      const discountAmount = Number(l?.discountAmount ?? 0);
      if (!(quantity > 0)) return badRequest(`${old.name}: จำนวนต้องมากกว่า 0 (ถ้าไม่ได้รับให้ลบบรรทัดนี้)`);
      if (!(unitPrice >= 0)) return badRequest(`${old.name}: ราคาไม่ถูกต้อง`);
      if (!(discountAmount >= 0) || discountAmount > quantity * unitPrice) return badRequest(`${old.name}: ส่วนลดไม่ถูกต้อง`);
      lines.push({ id: old.id, itemId: old.itemId, quantity: round2(quantity), unitPrice: round2(unitPrice), discountAmount: round2(discountAmount) });
    }

    const sum = summarisePurchase(
      { items: lines, discountAmount: Number(body?.discountAmount ?? doc.discountAmount) || 0, vatMode: doc.vatMode, vatRate: Number(doc.vatRate) },
      { vatRecoverable: Boolean(doc.company.vatRegistered) }
    );
    const newTotal = round2(sum.grandTotal);
    if (sum.discountAmount > sum.subtotal) return badRequest('ส่วนลดท้ายบิลมากกว่ายอดรวม');

    // ---- การจ่ายเงิน ----
    const cashAuto = doc.paymentTerm === 'cash' && doc.payments.length === 1;
    const paid = cashAuto ? newTotal : round2(Number(doc.paidAmount));
    if (!cashAuto && paid > newTotal) {
      return badRequest(
        `ยอดใหม่ ${newTotal.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท น้อยกว่าที่จ่ายไปแล้ว ${paid.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท — แก้หรือลบรายการจ่ายเงินก่อน`
      );
    }

    // ---- สต็อก: เทียบเก่ากับใหม่ทีละบรรทัด (บรรทัดที่ลบ = ใหม่เป็น 0) ----
    const newById = new Map(sum.lines.map((l, i) => [lines[i].id, l]));
    const changes = doc.items.map((old) => {
      const next = newById.get(old.id);
      return {
        itemId: old.itemId,
        oldQty: Number(old.quantity),
        oldCost: Number(old.unitCost ?? 0),
        newQty: next ? Number(next.quantity) : 0,
        newCost: next ? Number(next.unitCost) : 0,
      };
    });

    if (doc.stockPosted && body?.confirmNegative !== true) {
      const need = new Map();
      for (const c of changes) if (c.itemId) need.set(c.itemId, (need.get(c.itemId) ?? 0) + c.newQty - c.oldQty);
      const stock = await prisma.inventoryItem.findMany({
        where: { id: { in: [...need.keys()] }, tracksStock: true },
        select: { id: true, name: true, quantity: true, unit: true },
      });
      const negative = stock.filter((s) => Number(s.quantity) + need.get(s.id) < 0);
      if (negative.length) {
        return Response.json(
          {
            needsConfirm: true,
            error: `แก้แล้วสต็อกจะติดลบ: ${negative
              .map((s) => `${s.name} เหลือ ${round2(Number(s.quantity) + need.get(s.id))} ${s.unit ?? ''}`.trim())
              .join(', ')} — น่าจะขายออกไปแล้ว`,
          },
          { status: 409 }
        );
      }
    }

    const before = {
      grandTotal: Number(doc.grandTotal),
      discountAmount: Number(doc.discountAmount),
      lines: doc.items.map((it) => ({ name: it.name, quantity: Number(it.quantity), unitPrice: Number(it.unitPrice), discountAmount: Number(it.discountAmount) })),
    };

    const updated = await prisma.$transaction(async (tx) => {
      // กันสองคนแก้พร้อมกัน — ใบต้องยังเป็นฉบับเดียวกับที่อ่านมา
      const guard = await tx.purchaseDocument.updateMany({
        where: { id: doc.id, updatedAt: doc.updatedAt, status: { not: 'cancelled' } },
        data: {
          subtotal: sum.subtotal,
          discountAmount: sum.discountAmount,
          vatBase: sum.vatBase,
          vatAmount: sum.vatAmount,
          grandTotal: newTotal,
          paidAmount: paid,
          status: purchaseStatusOf(newTotal, paid),
        },
      });
      if (guard.count === 0) return null;

      const keep = new Set(lines.map((l) => l.id));
      const removed = doc.items.filter((it) => !keep.has(it.id)).map((it) => it.id);
      if (removed.length) await tx.purchaseDocumentItem.deleteMany({ where: { id: { in: removed } } });
      for (const [i, l] of sum.lines.entries()) {
        await tx.purchaseDocumentItem.update({
          where: { id: lines[i].id },
          data: { quantity: l.quantity, unitPrice: l.unitPrice, discountAmount: l.discountAmount, lineTotal: l.lineTotal, unitCost: l.unitCost },
        });
      }
      if (cashAuto) {
        await tx.purchasePayment.update({ where: { id: doc.payments[0].id }, data: { amount: newTotal } });
      }
      if (doc.stockPosted) {
        await reviseStockReceipt(tx, {
          companyId: doc.companyId,
          sourceDocType: 'purchase_document',
          sourceDocId: doc.id,
          reference: `แก้ไข ${doc.docNumber}`,
          note: reason.slice(0, 500),
          createdById: session.sub,
          changes,
        });
      }
      return tx.purchaseDocument.findUnique({ where: { id: doc.id } });
    });
    if (!updated) return conflict('ใบนี้เพิ่งถูกแก้หรือยกเลิกโดยคนอื่น — โหลดหน้าใหม่แล้วลองอีกครั้ง');

    await writeAudit({
      session,
      action: 'purchase.edit_items',
      entityType: 'purchase_document',
      entityId: doc.id,
      before,
      after: {
        reason,
        grandTotal: newTotal,
        discountAmount: sum.discountAmount,
        lines: sum.lines.map((l, i) => ({ name: byId.get(lines[i].id).name, quantity: l.quantity, unitPrice: l.unitPrice, discountAmount: l.discountAmount })),
      },
      companyId: doc.companyId,
      request,
    });
    return ok({ grandTotal: newTotal, status: updated.status });
  } catch (err) {
    return routeError('[api/purchases/:id editItems]', err);
  }
}
