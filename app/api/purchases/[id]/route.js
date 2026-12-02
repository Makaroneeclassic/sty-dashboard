/**
 * GET   /api/purchases/:id — เอกสารรับสินค้า + รายการ + การจ่ายเงิน
 * PATCH /api/purchases/:id — { action: 'cancel', reason } ยกเลิกใบรับ (สต็อกออกคืน)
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
