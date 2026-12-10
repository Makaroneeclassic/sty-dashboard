/**
 * GET    /api/sales/:id/payments      — งวดที่รับมาแล้วทั้งหมด
 * POST   /api/sales/:id/payments      — บันทึกรับเงินหนึ่งงวด (แนบสลิปได้)
 * DELETE /api/sales/:id/payments?paymentId=… — ลบงวดที่บันทึกผิด
 *
 * ยอด paidAmount และสถานะบนเอกสารถูกคิดใหม่จากผลรวมของงวดทุกครั้ง — ไม่ใช่บวก
 * เพิ่มทีละครั้ง ตัวเลขจึงกลับมาถูกเองเสมอแม้จะเคยลบงวดที่บันทึกผิดออกไป
 *
 * **ออกใบเสร็จให้อัตโนมัติเมื่อรับครบ** — ใบเสนอราคาที่เก็บเงินครบแล้วต้องมีใบเสร็จ
 * ทันทีโดยไม่ต้องรอให้ใครนึกได้ ถ้าใบนั้นถูกแปลงไปแล้วก็ข้าม (ไม่ออกซ้ำ)
 */

import { prisma } from '@/lib/db';
import { authorize, can, crossCompany } from '@/lib/session';
import { paymentSummary, validatePayment, PAYMENT_KINDS } from '@/lib/sales-timeline';
import { convertQuotation } from '@/lib/sales-convert';
import { SALES_ISSUE_VIA_POS, posFromQuotation, posBillable } from '@/lib/pos';
import { writeAudit } from '@/lib/audit';
import { badRequest, created, forbidden, notFound, ok, readJson, routeError } from '@/lib/json';

async function loadDocument(id) {
  return prisma.salesDocument.findUnique({
    where: { id },
    include: {
      company: true,
      items: { orderBy: { sortOrder: 'asc' } },
      payments: { orderBy: { paidAt: 'asc' } },
      convertedTo: { select: { id: true, docNumber: true } },
    },
  });
}

/**
 * แตะใบของบริษัทอื่นได้ไหม
 *
 * ตัดสินจาก **ขอบเขตของสิทธิ์** ไม่ใช่ตำแหน่ง — คนที่ถูกตั้งสิทธิ์ "ดูเอกสารขาย
 * ทุกบริษัท" ไว้ที่แท็บบัญชีและสิทธิ์ ต้องเปิดใบของบริษัทในเครือได้จริง
 */
function canSee(session, doc) {
  if (crossCompany(session, 'sales.view')) return true;
  return doc.companyId === session.companyId;
}

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'sales.view');
  if (response) return response;

  const { id } = await params;
  try {
    const doc = await loadDocument(id);
    if (!doc || doc.deletedAt) return notFound('ไม่พบเอกสารนี้');
    if (!canSee(session, doc)) return forbidden();

    return ok({ payments: doc.payments, summary: paymentSummary(doc.netPayable, doc.payments) });
  } catch (err) {
    return routeError('[api/sales/:id/payments GET]', err);
  }
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'sales.issue');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  try {
    const doc = await loadDocument(id);
    if (!doc || doc.deletedAt) return notFound('ไม่พบเอกสารนี้');
    if (!canSee(session, doc)) return forbidden();
    if (doc.status === 'cancelled') return badRequest('เอกสารนี้ถูกยกเลิกแล้ว');

    const summary = paymentSummary(doc.netPayable, doc.payments);
    const problem = validatePayment(body ?? {}, { outstanding: summary.outstanding });
    if (problem) return badRequest(problem);

    const amount = Number(body.amount);
    const paidAt = body.paidAt ? new Date(body.paidAt) : new Date();
    const kind = PAYMENT_KINDS[body.kind] ? body.kind : 'other';

    const result = await prisma.$transaction(async (tx) => {
      const payment = await tx.salesPayment.create({
        data: {
          companyId: doc.companyId,
          documentId: doc.id,
          kind,
          amount,
          percent: body.percent != null && body.percent !== '' ? Number(body.percent) : null,
          method: body.method?.trim() || null,
          reference: body.reference?.trim() || null,
          slipKey: body.slipKey?.trim() || null,
          slipName: body.slipName?.trim() || null,
          paidAt,
          note: body.note?.trim() || null,
          recordedById: session.sub,
        },
      });

      // คิดยอดใหม่จากผลรวมทั้งหมด ไม่ใช่บวกเพิ่มจากของเดิม
      const after = paymentSummary(doc.netPayable, [...doc.payments, payment]);

      await tx.salesDocument.update({
        where: { id: doc.id },
        data: {
          paidAmount: after.paid,
          paidAt: after.fullyPaid ? paidAt : null,
          paymentMethod: payment.method,
          paymentRef: payment.reference,
          // ใบเสนอราคาที่ยังไม่ได้แปลง ให้คงสถานะเดิมไว้ (accepted/sent) เพราะการแปลง
          // ด้านล่างจะเปลี่ยนเป็น converted อยู่แล้ว — ส่วนใบเสร็จเปลี่ยนตามยอดที่รับ
          ...(doc.docType === 'quotation'
            ? {}
            : { status: after.fullyPaid ? 'paid' : 'partial' }),
        },
      });

      // ---- ออกใบเสร็จให้อัตโนมัติเมื่อรับครบ ----
      let issued = null;
      // ร้านที่ออกบิลที่ POS: รับเงินครบแล้วไม่ออกใบเสร็จเอง (จะไม่ตัดสต็อก) — บอกให้ไปเปิดบิลใน POS แทน
      const shouldIssue =
        !SALES_ISSUE_VIA_POS &&
        after.fullyPaid &&
        doc.docType === 'quotation' &&
        doc.convertedTo.length === 0 &&
        body.autoIssue !== false;

      if (shouldIssue) {
        issued = await convertQuotation(tx, doc, { userId: session.sub, paidAmount: after.paid });
      }

      // ใบเสนอราคา / ใบแจ้งหนี้ที่ยังไม่ตัดสต็อก รับเงินครบแล้ว → ไปออกใบเสร็จที่ POS (ตัดสต็อกตอนนั้น)
      const nextStep =
        posBillable(doc) && doc.convertedTo.length === 0 && after.fullyPaid ? posFromQuotation(doc.id) : null;
      return { payment, summary: after, issued, nextStep };
    });

    await writeAudit({
      session,
      action: 'sales.payment.record',
      entityType: 'sales_document',
      entityId: doc.id,
      after: {
        docNumber: doc.docNumber,
        amount,
        kind,
        paidTotal: result.summary.paid,
        issued: result.issued?.docNumber ?? null,
      },
      companyId: doc.companyId,
      request,
    });

    return created(result);
  } catch (err) {
    return routeError('[api/sales/:id/payments POST]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'sales.issue');
  if (response) return response;

  const { id } = await params;
  const paymentId = new URL(request.url).searchParams.get('paymentId');
  if (!paymentId) return badRequest('ไม่พบรายการที่จะลบ');

  try {
    const doc = await loadDocument(id);
    if (!doc || doc.deletedAt) return notFound('ไม่พบเอกสารนี้');
    if (!canSee(session, doc)) return forbidden();

    const payment = doc.payments.find((p) => p.id === paymentId);
    if (!payment) return notFound('ไม่พบรายการรับเงินนี้');

    // ใบที่ออกใบเสร็จไปแล้วห้ามถอยยอด — ใบเสร็จที่ออกไปอยู่ในมือลูกค้าและระบบภาษีแล้ว
    if (doc.convertedTo.length > 0) {
      return badRequest('เอกสารนี้ออกใบเสร็จไปแล้ว — แก้ยอดต้องทำผ่านการยกเลิกใบเสร็จ');
    }

    const remaining = doc.payments.filter((p) => p.id !== paymentId);
    const after = paymentSummary(doc.netPayable, remaining);

    await prisma.$transaction([
      prisma.salesPayment.delete({ where: { id: paymentId } }),
      prisma.salesDocument.update({
        where: { id: doc.id },
        data: {
          paidAmount: after.paid,
          paidAt: after.fullyPaid ? doc.paidAt : null,
          /**
           * ใบที่ยกเลิกไปแล้วต้องคงสถานะ "ยกเลิก" ไว้
           *
           * เดิมคำนวณสถานะจากยอดที่เหลืออย่างเดียว ผลคือลบรายการรับเงินออกจาก
           * ใบที่ยกเลิกแล้ว ใบนั้นจะเด้งกลับเป็น "ส่งให้ลูกค้าแล้ว" เองเงียบ ๆ
           * — การถอนยอดเงินไม่ใช่การถอนการยกเลิก
           */
          ...(doc.docType === 'quotation' || doc.status === 'cancelled'
            ? {}
            : { status: after.fullyPaid ? 'paid' : after.paid > 0 ? 'partial' : 'sent' }),
        },
      }),
    ]);

    await writeAudit({
      session,
      action: 'sales.payment.delete',
      entityType: 'sales_document',
      entityId: doc.id,
      before: { amount: Number(payment.amount), kind: payment.kind },
      after: { paidTotal: after.paid },
      companyId: doc.companyId,
      request,
    });

    return ok({ summary: after });
  } catch (err) {
    return routeError('[api/sales/:id/payments DELETE]', err);
  }
}
