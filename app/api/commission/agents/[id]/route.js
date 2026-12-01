/**
 * PATCH  /api/commission/agents/:id — แก้เรท/ข้อมูลเซล หรือเปิด-ปิดการใช้งาน
 * DELETE /api/commission/agents/:id — ลบเซลที่ยังไม่เคยผูกเอกสาร (ที่เคยขายแล้วให้ปิดใช้งานแทน)
 *
 * เปลี่ยนเรทมีผลกับใบที่ผูกเซลหลังจากนี้เท่านั้น — ใบเดิมตรึง % ไว้ตั้งแต่ตอนผูก
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { parsePercent } from '@/lib/commission';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

async function load(session, id) {
  const agent = await prisma.salesAgent.findUnique({ where: { id } });
  if (!agent) return { error: notFound('ไม่พบเซลนี้') };
  if (!ownsCompany(session, agent.companyId, 'commission.manage')) return { error: forbidden() };
  return { agent };
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'commission.manage');
  if (response) return response;
  const { id } = await params;
  const body = await readJson(request);

  try {
    const { agent, error } = await load(session, id);
    if (error) return error;

    const data = {};
    if ('ratePercent' in (body ?? {})) {
      const v = parsePercent(body.ratePercent, 'เรทค่าคอม');
      if (typeof v === 'string') return badRequest(v);
      data.ratePercent = v;
    }
    if ('closedRatePercent' in (body ?? {}) && agent.type === 'external') {
      const v = parsePercent(body.closedRatePercent, 'เรทงานปิดราคามาเอง');
      if (typeof v === 'string') return badRequest(v);
      data.closedRatePercent = v;
    }
    if ('withholdingPercent' in (body ?? {}) && agent.type === 'external') {
      const v = parsePercent(body.withholdingPercent, 'หัก ณ ที่จ่าย');
      if (typeof v === 'string') return badRequest(v);
      data.withholdingPercent = v;
    }
    if ('isActive' in (body ?? {})) data.isActive = Boolean(body.isActive);
    if ('note' in (body ?? {})) data.note = String(body.note ?? '').trim() || null;
    // ชื่อของพนักงานตามประวัติพนักงาน — แก้ได้เฉพาะเซลภายนอก
    if (agent.type === 'external') {
      if ('name' in (body ?? {})) {
        const name = String(body.name ?? '').trim();
        if (!name) return badRequest('กรุณากรอกชื่อเซล');
        data.name = name.slice(0, 150);
      }
      if ('phone' in (body ?? {})) data.phone = String(body.phone ?? '').trim().slice(0, 50) || null;
      if ('taxId' in (body ?? {})) data.taxId = String(body.taxId ?? '').replace(/\D/g, '').slice(0, 20) || null;
    }

    const updated = await prisma.salesAgent.update({ where: { id }, data });
    await writeAudit({
      session,
      action: 'commission.agent.update',
      entityType: 'sales_agent',
      entityId: id,
      before: { ratePercent: agent.ratePercent == null ? null : Number(agent.ratePercent), isActive: agent.isActive },
      after: { ...data },
      companyId: agent.companyId,
      request,
    });
    return ok({ agent: updated });
  } catch (err) {
    return routeError('[api/commission/agents/:id PATCH]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'commission.manage');
  if (response) return response;
  const { id } = await params;

  try {
    const { agent, error } = await load(session, id);
    if (error) return error;

    const [docs, paid] = await Promise.all([
      prisma.salesDocument.count({ where: { salesAgentId: id, deletedAt: null } }),
      prisma.salesCommission.count({ where: { agentId: id } }),
    ]);
    if (docs > 0 || paid > 0) {
      return badRequest('เซลคนนี้มีเอกสารขายหรือประวัติค่าคอมแล้ว — ปิดการใช้งานแทนการลบ ประวัติจะได้ไม่หาย');
    }

    await prisma.salesAgent.delete({ where: { id } });
    await writeAudit({
      session,
      action: 'commission.agent.delete',
      entityType: 'sales_agent',
      entityId: id,
      before: { name: agent.name, type: agent.type },
      companyId: agent.companyId,
      request,
    });
    return ok({ deleted: true });
  } catch (err) {
    return routeError('[api/commission/agents/:id DELETE]', err);
  }
}
