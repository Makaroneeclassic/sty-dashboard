/**
 * GET  /api/catering/customers — รายชื่อลูกค้าหม้อโปรด (ค้นหาด้วย ?q=)
 * POST /api/catering/customers — เพิ่มลูกค้าใหม่
 *
 * โครงเดียวกับลูกค้ารถตู้ (/api/van/customers) ต่างกันที่ตารางเบื้องหลังมาจาก
 * ระบบเดิมของหม้อโปรด ซึ่งบังคับให้มี customerCode และ phone — สองค่านี้ระบบ
 * เติมให้เองเมื่อผู้ใช้ไม่ได้กรอก คนรับออเดอร์ทางโทรศัพท์จึงไม่ต้องคิดรหัสเอง
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import {
  customerFieldsOf,
  validateCustomer,
  nextCustomerCode,
} from '@/lib/catering-customer';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, conflict, readJson, routeError } from '@/lib/json';
import { cateringCompanyId } from '@/lib/catering-company';

export async function GET(request) {
  const { session, response } = await authorize(request, 'catering.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const query = searchParams.get('q')?.trim();
  const take = Math.min(500, Math.max(10, Number(searchParams.get('take')) || 300));

  try {
    const customers = await prisma.ctrCustomer.findMany({
      where: {
        ...await viewScope(session, 'catering.view'),
        deletedAt: null,
        ...(query
          ? {
              OR: [
                { fullName: { contains: query, mode: 'insensitive' } },
                { displayName: { contains: query, mode: 'insensitive' } },
                { phone: { contains: query } },
                { customerCode: { contains: query, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: [{ lastOrderAt: 'desc' }, { fullName: 'asc' }],
      take,
    });

    return ok({ customers });
  } catch (err) {
    return routeError('[api/catering/customers GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const body = await readJson(request);
  const fields = customerFieldsOf(body);
  const problem = validateCustomer(fields);
  if (problem) return badRequest(problem);

  try {
    // เบอร์ซ้ำ = น่าจะเป็นคนเดิม บอกให้ไปแก้รายเดิมแทนการมีสองแถวที่ประวัติแยกกัน
    const companyId = await cateringCompanyId(session);
    if (fields.phone) {
      const twin = await prisma.ctrCustomer.findFirst({
        where: { companyId, deletedAt: null, phone: fields.phone },
        select: { id: true, fullName: true },
      });
      if (twin) {
        return conflict(`เบอร์นี้เป็นของ "${twin.fullName}" อยู่แล้ว — แก้ไขข้อมูลของรายเดิมแทน`);
      }
    }

    const customer = await prisma.ctrCustomer.create({
      data: {
        companyId,
        customerCode: nextCustomerCode(),
        ...fields,
        // คอลัมน์เบอร์โทรของระบบเดิมเป็น NOT NULL — ลูกค้าที่ยังไม่มีเบอร์เก็บเป็นขีดกลาง
        phone: fields.phone ?? '-',
      },
    });

    await writeAudit({
      session,
      action: 'catering.customer.create',
      entityType: 'ctr_customer',
      entityId: String(customer.id),
      after: { fullName: customer.fullName, phone: customer.phone },
      request,
    });

    return created({ customer });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('มีลูกค้ารายนี้อยู่แล้ว');
    return routeError('[api/catering/customers POST]', err);
  }
}
