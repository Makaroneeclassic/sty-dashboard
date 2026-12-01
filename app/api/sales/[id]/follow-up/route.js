/**
 * GET  /api/sales/:id/follow-up — ประวัติการติดตามหนี้ของเอกสารใบนี้
 * POST /api/sales/:id/follow-up — บันทึกการติดตามหนึ่งครั้ง
 *
 * ใช้สิทธิ์เดียวกับการรับชำระเงิน (sales.edit) — คนที่บันทึกเงินเข้าได้คือคนเดียว
 * กับที่ตามหนี้ ไม่ต้องแยกสิทธิ์ใหม่ให้จำเพิ่ม
 *
 * ยอดค้าง ณ เวลาที่ติดตามถูกคัดลอกเก็บไว้ในแถว เพื่อให้ประวัติอ่านย้อนได้ว่าตอน
 * ทวงรอบนั้นค้างอยู่เท่าไร — ถ้าอ่านจากยอดปัจจุบันทุกครั้ง ประวัติทั้งเส้นจะกลาย
 * เป็นยอดเดียวกันหมดหลังลูกค้าจ่าย
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

export const FOLLOW_UP_CHANNELS = {
  call: 'โทรศัพท์',
  line: 'LINE',
  email: 'อีเมล',
  visit: 'เข้าพบ',
  other: 'ช่องทางอื่น',
};

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'sales.view');
  if (response) return response;

  const { id } = await params;

  try {
    const doc = await prisma.salesDocument.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });
    if (!doc) return notFound('ไม่พบเอกสารนี้');
    if (!ownsCompany(session, doc.companyId, 'sales.view')) return forbidden();

    const followUps = await prisma.salesFollowUp.findMany({
      where: { documentId: id },
      include: { createdBy: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
    });

    return ok({ followUps, channels: FOLLOW_UP_CHANNELS });
  } catch (err) {
    return routeError('[api/sales/:id/follow-up GET]', err);
  }
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'sales.edit');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  if (!body?.note?.trim()) {
    return badRequest('กรุณาบันทึกว่าติดตามแล้วได้ความว่าอย่างไร');
  }

  try {
    const doc = await prisma.salesDocument.findUnique({
      where: { id },
      select: { id: true, companyId: true, docNumber: true, grandTotal: true, paidAmount: true, customerName: true },
    });
    if (!doc) return notFound('ไม่พบเอกสารนี้');
    if (!ownsCompany(session, doc.companyId, 'sales.view')) return forbidden();

    const outstanding = Number(doc.grandTotal) - Number(doc.paidAmount);

    const promisedAt = body.promisedAt ? new Date(`${body.promisedAt}T00:00:00.000Z`) : null;
    if (promisedAt && Number.isNaN(promisedAt.getTime())) return badRequest('วันที่นัดชำระไม่ถูกต้อง');

    const followUp = await prisma.salesFollowUp.create({
      data: {
        companyId: doc.companyId,
        documentId: doc.id,
        channel: FOLLOW_UP_CHANNELS[body.channel] ? body.channel : 'call',
        note: body.note.trim(),
        promisedAt,
        outstandingAtTime: outstanding,
        createdById: session.sub,
      },
      include: { createdBy: { select: { fullName: true } } },
    });

    await writeAudit({
      session,
      action: 'sales.followUp',
      entityType: 'sales_document',
      entityId: doc.id,
      after: {
        docNumber: doc.docNumber,
        channel: followUp.channel,
        promisedAt: body.promisedAt ?? null,
        outstanding,
      },
      companyId: doc.companyId,
      request,
    });

    return created({ followUp });
  } catch (err) {
    return routeError('[api/sales/:id/follow-up POST]', err);
  }
}
