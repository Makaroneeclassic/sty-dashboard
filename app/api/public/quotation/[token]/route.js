/**
 * ปลายทางสาธารณะสำหรับลิงก์ที่ส่งให้ลูกค้า — **ไม่ต้องล็อกอิน**
 *
 * GET  /api/public/quotation/:token — อ่านใบเสนอราคา
 * POST /api/public/quotation/:token — ลูกค้ายืนยัน (พร้อมลายเซ็น) หรือปฏิเสธ
 *
 * ความปลอดภัย:
 *  - ค้นด้วย sha256 ของ token ที่อยู่ใน URL ฐานข้อมูลไม่เคยเก็บ token ตัวจริง
 *  - คืนเฉพาะฟิลด์ที่ต้องแสดงบนเอกสาร ไม่ส่ง internalNotes หรือ id ภายในออกไป
 *  - ยืนยันได้ครั้งเดียว กดซ้ำจะได้ 409 ไม่ใช่การเขียนทับลายเซ็นเดิม
 *  - ลายเซ็นจำกัดขนาดไว้ กันไม่ให้ยัด payload ใหญ่เข้ามาทางปลายทางที่ไม่ต้องยืนยันตัวตน
 */

import { prisma } from '@/lib/db';
import { sha256 } from '@/lib/auth';
import { clientIp } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { quotationAcceptedFlex } from '@/lib/flex';
import { ok, badRequest, notFound, conflict, readJson, serverError } from '@/lib/json';

/** ~1.5 MB — ลายเซ็นจาก canvas ปกติไม่ถึง 100 KB */
const MAX_SIGNATURE_CHARS = 1_500_000;

async function findByToken(token) {
  if (!token || token.length < 16) return null;
  const doc = await prisma.salesDocument.findUnique({
    where: { shareTokenHash: sha256(token) },
    include: { items: { orderBy: { sortOrder: 'asc' } } },
  });
  if (!doc || doc.deletedAt) return null;
  // ตอบกลับแล้วยังเปิดดูได้ — ลูกค้าควรกลับมาดูสิ่งที่ตัวเองเซ็นไว้ได้
  // (ระบบปิด shareEnabled หลังเซ็นเพื่อกันการเซ็นซ้ำ ไม่ใช่เพื่อกันการอ่าน)
  const decided = Boolean(doc.acceptedAt || doc.rejectedAt);
  if (!doc.shareEnabled && !decided) return null;
  if (doc.shareExpiresAt && doc.shareExpiresAt < new Date()) return null;
  return doc;
}

/** ฟิลด์ที่ปลอดภัยต่อการเปิดเผยต่อสาธารณะ */
function publicShape(doc) {
  return {
    docNumber: doc.docNumber,
    docType: doc.docType,
    status: doc.status,
    issueDate: doc.issueDate,
    validUntil: doc.validUntil,
    issuer: doc.issuerSnapshot ?? null,
    customerName: doc.customerName,
    customerAddress: doc.customerAddress,
    customerTaxId: doc.customerTaxId,
    contactPerson: doc.contactPerson,
    items: doc.items.map((i) => ({
      name: i.name,
      description: i.description,
      quantity: Number(i.quantity),
      unitLabel: i.unitLabel,
      unitPrice: Number(i.unitPrice),
      discountAmount: Number(i.discountAmount),
      lineTotal: Number(i.lineTotal),
    })),
    subtotal: Number(doc.subtotal),
    discountAmount: Number(doc.discountAmount),
    vatMode: doc.vatMode,
    vatRate: Number(doc.vatRate),
    vatAmount: Number(doc.vatAmount),
    grandTotal: Number(doc.grandTotal),
    withholdingAmount: Number(doc.withholdingAmount),
    netPayable: Number(doc.netPayable),
    depositPercent: doc.depositPercent == null ? null : Number(doc.depositPercent),
    depositAmount: Number(doc.depositAmount),
    notes: doc.notes,
    terms: doc.terms,
    acceptedAt: doc.acceptedAt,
    acceptedByName: doc.acceptedByName,
    acceptedSignature: doc.acceptedSignature,
    rejectedAt: doc.rejectedAt,
    rejectReason: doc.rejectReason,
  };
}

export async function GET(request, { params }) {
  const { token } = await params;
  try {
    const doc = await findByToken(token);
    if (!doc) return notFound('ลิงก์นี้ไม่ถูกต้อง หมดอายุ หรือถูกปิดไปแล้ว');

    // บันทึกว่าลูกค้าเปิดดูครั้งแรกเมื่อไร — ฝ่ายขายใช้ตามงานต่อ
    if (!doc.viewedAt) {
      prisma.salesDocument
        .update({ where: { id: doc.id }, data: { viewedAt: new Date() } })
        .catch(() => {});
    }

    return ok({ document: publicShape(doc) });
  } catch (err) {
    console.error('[api/public/quotation GET]', err);
    return serverError();
  }
}

export async function POST(request, { params }) {
  const { token } = await params;
  const body = await readJson(request);
  const decision = body?.decision === 'reject' ? 'reject' : 'accept';

  try {
    const doc = await findByToken(token);
    if (!doc) return notFound('ลิงก์นี้ไม่ถูกต้อง หมดอายุ หรือถูกปิดไปแล้ว');

    if (doc.acceptedAt || doc.rejectedAt) {
      return conflict('เอกสารนี้ได้รับการตอบกลับไปแล้ว');
    }
    if (doc.status === 'cancelled') return badRequest('เอกสารนี้ถูกยกเลิกแล้ว');
    // วันยืนราคาเป็นเรื่องของใบเสนอราคา — ใบแจ้งหนี้ใช้วันครบกำหนดชำระ ไม่ใช่เงื่อนไขเซ็นรับ
    if (doc.docType === 'quotation' && doc.validUntil && doc.validUntil < new Date()) {
      return badRequest('ใบเสนอราคานี้เลยวันยืนราคาแล้ว กรุณาติดต่อผู้ขายเพื่อขอใบใหม่');
    }

    /**
     * ใบแจ้งหนี้ไม่เปลี่ยนสถานะตอนลูกค้าเซ็น
     *
     * สถานะของใบแจ้งหนี้บอกเรื่องการชำระเงิน (ส่งแล้ว · ชำระบางส่วน · ชำระครบ)
     * ซึ่งการเซ็นรับวางบิลไม่ได้เปลี่ยนอะไรในนั้น ถ้าไปตั้งเป็น accepted/rejected
     * ยอดในการ์ดสรุปหน้าใบแจ้งหนี้และขั้นตอนรับชำระจะเพี้ยนทันที
     */
    const keepsStatus = doc.docType !== 'quotation';

    if (decision === 'reject') {
      const updated = await prisma.salesDocument.update({
        where: { id: doc.id },
        data: {
          ...(keepsStatus ? {} : { status: 'rejected' }),
          rejectedAt: new Date(),
          rejectReason: body?.note?.trim() || null,
          shareEnabled: false,
        },
      });
      return ok({ status: updated.status });
    }

    // ---- ยืนยัน ----
    const name = String(body?.name ?? '').trim();
    if (name.length < 2) return badRequest('กรุณากรอกชื่อ-นามสกุลผู้ยืนยัน');

    const signature = String(body?.signature ?? '');
    if (!signature.startsWith('data:image/')) return badRequest('กรุณาเซ็นชื่อในกรอบก่อนกดยืนยัน');
    if (signature.length > MAX_SIGNATURE_CHARS) return badRequest('ไฟล์ลายเซ็นใหญ่เกินไป');

    const updated = await prisma.salesDocument.update({
      where: { id: doc.id },
      data: {
        ...(keepsStatus ? {} : { status: 'accepted' }),
        acceptedAt: new Date(),
        acceptedByName: name,
        acceptedSignature: signature,
        acceptedNote: body?.note?.trim() || null,
        acceptedIp: clientIp(request),
        acceptedUserAgent: request.headers.get('user-agent')?.slice(0, 255) ?? null,
        // ปิดลิงก์หลังเซ็น เพื่อไม่ให้เซ็นซ้ำหรือถูกส่งต่อ
        shareEnabled: false,
      },
    });

    // บันทึกลง audit log โดยไม่มี session (ผู้กระทำคือลูกค้าภายนอก)
    await prisma.auditLog
      .create({
        data: {
          companyId: doc.companyId,
          actorEmail: doc.customerEmail ?? null,
          action: 'sales.customer_accept',
          entityType: 'sales_document',
          entityId: doc.id,
          after: { docNumber: doc.docNumber, acceptedByName: name },
          ip: clientIp(request),
          userAgent: request.headers.get('user-agent')?.slice(0, 255) ?? null,
        },
      })
      .catch(() => {});

    // ลูกค้าเซ็นผ่านลิงก์เมื่อไรก็ได้ รวมถึงนอกเวลาทำงาน — ถ้าไม่แจ้งเข้ากลุ่ม
    // กว่าจะมีคนเปิดหน้าเอกสารเจอก็อาจข้ามวันไปแล้ว ทั้งที่งานเริ่มเดินได้ตั้งแต่ตอนนั้น
    notify(
      'quotation_accepted',
      doc.companyId,
      quotationAcceptedFlex({
        docNumber: doc.docNumber,
        customerName: doc.customerName,
        amount: Number(updated.grandTotal ?? 0),
        acceptedByName: name,
        documentId: doc.id,
      }),
      { referenceType: 'sales_document', referenceId: doc.id }
    ).catch(() => {});

    return ok({ status: updated.status, acceptedAt: updated.acceptedAt });
  } catch (err) {
    console.error('[api/public/quotation POST]', err);
    return serverError();
  }
}
