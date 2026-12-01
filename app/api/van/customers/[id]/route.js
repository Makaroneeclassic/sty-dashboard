/**
 * PATCH /api/van/customers/:id — แก้ไขข้อมูลลูกค้ารถตู้
 *
 * เปลี่ยนชื่อได้ แต่ต้องไม่ชนกับลูกค้ารายอื่นในบริษัทเดียวกัน (unique ของระบบเดิม)
 * — ตอบ 409 พร้อมบอกชื่อที่ชนแทนที่จะปล่อยให้เจอ error ดิบของฐานข้อมูล
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { customerFieldsOf } from '@/lib/van';
import { writeAudit } from '@/lib/audit';
import { badRequest, conflict, notFound, ok, readJson, routeError } from '@/lib/json';

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'van.manage');
  if (response) return response;

  const { id } = await params;
  const customerId = Number(id);
  if (!Number.isInteger(customerId)) return notFound('ไม่พบลูกค้ารายนี้');

  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const current = await prisma.vanCustomer.findFirst({
      where: { id: customerId, companyId: session.companyId },
    });
    if (!current) return notFound('ไม่พบลูกค้ารายนี้');

    const name = 'name' in body ? String(body.name ?? '').trim() : current.name;
    if (!name) return badRequest('กรุณากรอกชื่อลูกค้า');

    const customer = await prisma.vanCustomer.update({
      where: { id: customerId },
      data: {
        ...customerFieldsOf({ ...current, ...body }),
        name,
        ...(typeof body.isActive === 'boolean' ? { isActive: body.isActive } : {}),
      },
    });

    await writeAudit({
      session,
      action: 'van.customer.update',
      entityType: 'van_customer',
      entityId: String(customer.id),
      // ไม่บันทึกเบอร์โทรหรือที่อยู่ลง audit — เก็บแค่ว่าแตะช่องไหนบ้าง
      after: { fields: Object.keys(body) },
      request,
    });

    return ok({ customer });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('มีลูกค้าชื่อนี้อยู่แล้วในบริษัทนี้');
    return routeError('[api/van/customers/:id PATCH]', err);
  }
}
