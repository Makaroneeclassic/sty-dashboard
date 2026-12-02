/**
 * POST   /api/purchases/:id/payments — บันทึกจ่ายเงินผู้จำหน่าย { amount, method, reference?, paidAt?, note? }
 * DELETE /api/purchases/:id/payments?paymentId= — ลบรายการจ่ายที่บันทึกผิด
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { round2 } from '@/lib/tax';
import { PURCHASE_PAY_METHODS, purchaseStatusOf } from '@/lib/goods-receipt';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, notFound, readJson, routeError, isUuid } from '@/lib/json';

async function recompute(tx, doc) {
  const agg = await tx.purchasePayment.aggregate({ where: { documentId: doc.id }, _sum: { amount: true } });
  const paid = round2(Number(agg._sum.amount ?? 0));
  return tx.purchaseDocument.update({ where: { id: doc.id }, data: { paidAmount: paid, status: purchaseStatusOf(doc.grandTotal, paid) } });
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'payable.pay');
  if (response) return response;
  const { id } = await params;
  const body = await readJson(request);
  const amount = round2(Number(body?.amount));
  if (!(amount > 0)) return badRequest('จำนวนเงินต้องมากกว่า 0');
  try {
    const doc = isUuid(id) ? await prisma.purchaseDocument.findFirst({ where: { id, companyId: session.companyId } }) : null;
    if (!doc) return notFound('ไม่พบเอกสารนี้');
    if (doc.status === 'cancelled') return badRequest('เอกสารนี้ถูกยกเลิกแล้ว');
    const outstanding = round2(Number(doc.grandTotal) - Number(doc.paidAmount));
    if (amount > outstanding) return badRequest(`จ่ายเกินยอดค้าง — ค้างอยู่ ${outstanding.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท`);
    const paidAt = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.paidAt ?? '')) ? new Date(`${body.paidAt}T12:00:00+07:00`) : new Date();

    const updated = await prisma.$transaction(async (tx) => {
      await tx.purchasePayment.create({
        data: {
          companyId: doc.companyId,
          documentId: doc.id,
          amount,
          method: PURCHASE_PAY_METHODS[body?.method] ? body.method : 'transfer',
          reference: String(body?.reference ?? '').trim().slice(0, 120) || null,
          note: String(body?.note ?? '').trim().slice(0, 1000) || null,
          paidAt,
          recordedById: session.sub,
        },
      });
      return recompute(tx, doc);
    });
    await writeAudit({ session, action: 'purchase.payment', entityType: 'purchase_document', entityId: doc.id, after: { amount }, companyId: doc.companyId, request });
    return created({ doc: updated });
  } catch (err) {
    return routeError('[api/purchases/:id/payments POST]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'payable.pay');
  if (response) return response;
  const { id } = await params;
  const paymentId = new URL(request.url).searchParams.get('paymentId');
  if (!isUuid(id) || !isUuid(paymentId)) return badRequest('ไม่ได้ระบุรายการจ่าย');
  try {
    const doc = await prisma.purchaseDocument.findFirst({ where: { id, companyId: session.companyId } });
    if (!doc) return notFound('ไม่พบเอกสารนี้');
    const updated = await prisma.$transaction(async (tx) => {
      const removed = await tx.purchasePayment.deleteMany({ where: { id: paymentId, documentId: doc.id } });
      if (!removed.count) throw Object.assign(new Error('x'), { userMessage: 'ไม่พบรายการจ่ายนี้' });
      return recompute(tx, doc);
    });
    await writeAudit({ session, action: 'purchase.payment.delete', entityType: 'purchase_document', entityId: doc.id, before: { paymentId }, companyId: doc.companyId, request });
    return ok({ doc: updated });
  } catch (err) {
    if (err?.userMessage) return badRequest(err.userMessage);
    return routeError('[api/purchases/:id/payments DELETE]', err);
  }
}
