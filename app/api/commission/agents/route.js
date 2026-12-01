/**
 * GET  /api/commission/agents — รายชื่อเซลที่มองเห็นได้
 * POST /api/commission/agents — เพิ่มเซล (พนักงาน หรือคนนอก)
 *
 * พนักงานหนึ่งคนเป็นเซลได้หนึ่งแถว (employeeId unique) — ค่าคอมทุกสายธุรกิจรวมเข้า
 * สลิปเดียวกัน การมีสองแถวต่อคนจะทำให้เรทของคนเดียวกันขัดกันเอง
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { scopeOf } from '@/lib/rbac';
import { writeAudit } from '@/lib/audit';
import { agentScope, parsePercent } from '@/lib/commission';
import { ok, created, badRequest, forbidden, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'commission.view');
  if (response) return response;
  try {
    const agents = await prisma.salesAgent.findMany({
      where: agentScope(session, scopeOf(session, 'commission.view')),
      include: { employee: { select: { employeeCode: true, firstName: true, lastName: true, nickname: true } } },
      orderBy: [{ isActive: 'desc' }, { type: 'asc' }, { name: 'asc' }],
    });
    return ok({ agents });
  } catch (err) {
    return routeError('[api/commission/agents GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'commission.manage');
  if (response) return response;
  const body = await readJson(request);

  const type = body?.type === 'external' ? 'external' : 'internal';
  const ratePercent = parsePercent(body?.ratePercent, 'เรทค่าคอม');
  if (typeof ratePercent === 'string') return badRequest(ratePercent);
  const withholdingPercent = type === 'external' ? parsePercent(body?.withholdingPercent, 'หัก ณ ที่จ่าย') : null;
  if (typeof withholdingPercent === 'string') return badRequest(withholdingPercent);
  const closedRatePercent = type === 'external' ? parsePercent(body?.closedRatePercent, 'เรทงานปิดราคามาเอง') : null;
  if (typeof closedRatePercent === 'string') return badRequest(closedRatePercent);

  try {
    let data;
    if (type === 'internal') {
      const employee = body?.employeeId
        ? await prisma.employee.findUnique({
            where: { id: body.employeeId },
            select: { id: true, companyId: true, firstName: true, lastName: true, nickname: true, deletedAt: true },
          })
        : null;
      if (!employee || employee.deletedAt) return badRequest('กรุณาเลือกพนักงาน');
      if (!ownsCompany(session, employee.companyId, 'commission.manage')) return forbidden();
      const existing = await prisma.salesAgent.findUnique({ where: { employeeId: employee.id } });
      if (existing) return badRequest('พนักงานคนนี้เป็นเซลอยู่แล้ว — แก้เรทที่แถวเดิมได้เลย');
      const name = `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim() + (employee.nickname ? ` (${employee.nickname})` : '');
      data = { companyId: employee.companyId, type, employeeId: employee.id, name: name.slice(0, 150) };
    } else {
      const name = String(body?.name ?? '').trim();
      if (!name) return badRequest('กรุณากรอกชื่อเซล');
      const companyId = body?.companyId && ownsCompany(session, body.companyId, 'commission.manage') ? body.companyId : session.companyId;
      data = {
        companyId,
        type,
        name: name.slice(0, 150),
        phone: String(body?.phone ?? '').trim().slice(0, 50) || null,
        taxId: String(body?.taxId ?? '').replace(/\D/g, '').slice(0, 20) || null,
        withholdingPercent,
        closedRatePercent,
      };
    }

    const agent = await prisma.salesAgent.create({
      data: { ...data, ratePercent, note: String(body?.note ?? '').trim() || null },
    });

    await writeAudit({
      session,
      action: 'commission.agent.create',
      entityType: 'sales_agent',
      entityId: agent.id,
      after: { name: agent.name, type, ratePercent },
      companyId: agent.companyId,
      request,
    });
    return created({ agent });
  } catch (err) {
    return routeError('[api/commission/agents POST]', err);
  }
}
