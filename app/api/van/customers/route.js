/**
 * GET  /api/van/customers — รายชื่อลูกค้ารถตู้
 * POST /api/van/customers — เพิ่มลูกค้าใหม่
 *
 * ชื่อลูกค้าเป็น unique ต่อบริษัท (ของเดิมทำไว้แบบนั้น) — การเพิ่มชื่อซ้ำจึงตอบ 409
 * พร้อมบอกว่าให้ไปแก้ข้อมูลของรายเดิมแทน ดีกว่าปล่อยให้มีลูกค้าชื่อเดียวกันสองแถว
 * แล้วประวัติการจองแยกกันคนละที่
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { customerFieldsOf } from '@/lib/van';
import { writeAudit } from '@/lib/audit';
import { badRequest, conflict, created, ok, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'van.view');
  if (response) return response;

  const query = new URL(request.url).searchParams.get('q')?.trim();

  try {
    const customers = await prisma.vanCustomer.findMany({
      where: {
        ...await viewScope(session, 'van.view'),
        ...(query
          ? {
              OR: [
                { name: { contains: query, mode: 'insensitive' } },
                { fullName: { contains: query, mode: 'insensitive' } },
                { phone: { contains: query } },
              ],
            }
          : {}),
      },
      orderBy: { name: 'asc' },
      take: 300,
    });

    return ok({ customers });
  } catch (err) {
    return routeError('[api/van/customers GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'van.manage');
  if (response) return response;

  const body = await readJson(request);
  const name = body?.name?.trim();
  if (!name) return badRequest('กรุณากรอกชื่อลูกค้า');

  try {
    const customer = await prisma.vanCustomer.create({
      data: { companyId: session.companyId, ...customerFieldsOf(body), name },
    });

    await writeAudit({
      session,
      action: 'van.customer.create',
      entityType: 'van_customer',
      entityId: String(customer.id),
      after: { name: customer.name },
      request,
    });

    return created({ customer });
  } catch (err) {
    if (err?.code === 'P2002') {
      return conflict(`มีลูกค้าชื่อ "${name}" อยู่แล้ว — แก้ไขข้อมูลของรายเดิมแทน`);
    }
    return routeError('[api/van/customers POST]', err);
  }
}

