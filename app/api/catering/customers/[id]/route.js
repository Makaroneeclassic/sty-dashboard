/**
 * GET    /api/catering/customers/:id — ข้อมูลลูกค้า + ออเดอร์ล่าสุด
 * PATCH  /api/catering/customers/:id — แก้ไขข้อมูล
 * DELETE /api/catering/customers/:id — ปิดการใช้งาน (soft delete)
 *
 * ลบแบบ soft เสมอ — ออเดอร์เก่าอ้างถึงลูกค้าแถวนี้อยู่ ลบจริงแล้วประวัติจะพัง
 * และรายงานยอดขายย้อนหลังจะหาชื่อลูกค้าไม่เจอ
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { customerFieldsOf, validateCustomer } from '@/lib/catering-customer';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, conflict, readJson, routeError } from '@/lib/json';

async function load(session, id) {
  return prisma.ctrCustomer.findFirst({
    where: { id, ...companyScope(session, 'catering.view'), deletedAt: null },
  });
}

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'catering.view');
  if (response) return response;

  const id = Number((await params).id);
  if (!Number.isInteger(id)) return notFound('ไม่พบลูกค้ารายนี้');

  try {
    const customer = await load(session, id);
    if (!customer) return notFound('ไม่พบลูกค้ารายนี้');

    const orders = await prisma.ctrOrder.findMany({
      where: { customerId: id, deletedAt: null },
      include: { currentStatus: { select: { nameTh: true, colorHex: true } } },
      orderBy: { eventDate: 'desc' },
      take: 20,
    });

    return ok({ customer, orders });
  } catch (err) {
    return routeError('[api/catering/customers/:id GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const id = Number((await params).id);
  if (!Number.isInteger(id)) return notFound('ไม่พบลูกค้ารายนี้');

  const body = await readJson(request);
  const fields = customerFieldsOf(body);
  const problem = validateCustomer(fields);
  if (problem) return badRequest(problem);

  try {
    const existing = await load(session, id);
    if (!existing) return notFound('ไม่พบลูกค้ารายนี้');

    if (fields.phone && fields.phone !== existing.phone) {
      const twin = await prisma.ctrCustomer.findFirst({
        where: {
          companyId: existing.companyId,
          deletedAt: null,
          phone: fields.phone,
          id: { not: id },
        },
        select: { fullName: true },
      });
      if (twin) return conflict(`เบอร์นี้เป็นของ "${twin.fullName}" อยู่แล้ว`);
    }

    const customer = await prisma.ctrCustomer.update({
      where: { id },
      data: { ...fields, phone: fields.phone ?? existing.phone },
    });

    await writeAudit({
      session,
      action: 'catering.customer.update',
      entityType: 'ctr_customer',
      entityId: String(id),
      before: { fullName: existing.fullName, phone: existing.phone },
      after: { fullName: customer.fullName, phone: customer.phone },
      request,
    });

    return ok({ customer });
  } catch (err) {
    return routeError('[api/catering/customers/:id PATCH]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const id = Number((await params).id);
  if (!Number.isInteger(id)) return notFound('ไม่พบลูกค้ารายนี้');

  try {
    const existing = await load(session, id);
    if (!existing) return notFound('ไม่พบลูกค้ารายนี้');

    // ลูกค้าที่ยังมีงานค้างอยู่ ลบไม่ได้ — ปิดงานให้จบก่อน ไม่งั้นออเดอร์จะกลายเป็นของคนที่ระบบบอกว่าไม่มีอยู่
    const openOrders = await prisma.ctrOrder.count({
      where: { customerId: id, deletedAt: null, cancelledAt: null, finalizedAt: null },
    });
    if (openOrders > 0) {
      return conflict(`ลูกค้ารายนี้ยังมีออเดอร์ที่ยังไม่ปิด ${openOrders} รายการ — ปิดงานให้เรียบร้อยก่อน`);
    }

    await prisma.ctrCustomer.update({ where: { id }, data: { deletedAt: new Date() } });

    await writeAudit({
      session,
      action: 'catering.customer.delete',
      entityType: 'ctr_customer',
      entityId: String(id),
      before: { fullName: existing.fullName, phone: existing.phone },
      request,
    });

    return ok({ success: true });
  } catch (err) {
    return routeError('[api/catering/customers/:id DELETE]', err);
  }
}
