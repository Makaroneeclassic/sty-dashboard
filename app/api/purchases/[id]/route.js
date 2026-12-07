/**
 * GET   /api/purchases/:id — เอกสารรับสินค้า + รายการ + การจ่ายเงิน
 * PATCH /api/purchases/:id — { action: 'cancel', reason } ยกเลิกใบรับ (สต็อกออกคืน)
 *                          — { action: 'details', dueDate?, payToAccount? } แก้วันครบกำหนด/บัญชีที่ต้องโอนจ่าย
 *
 * ยกเลิกได้เมื่อยังไม่ได้จ่ายเงิน — จ่ายไปแล้วต้องลบรายการจ่ายก่อน ไม่งั้นยอดเงินที่จ่ายออกจะลอย
 * ต้นทุนเฉลี่ยไม่ถูกย้อน (ดู lib/stock-ledger.js#reverseStock)
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { reverseStock } from '@/lib/stock-ledger';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, readJson, routeError, isUuid } from '@/lib/json';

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
