/**
 * POST   /api/commission/payouts — บันทึกจ่ายค่าคอมเซลภายนอก { agentId, documentIds[], paidAt, paidRef }
 * DELETE /api/commission/payouts?id=… — ยกเลิกการบันทึกจ่าย (ค่าคอมกลับไปค้างจ่าย)
 *
 * ค่าคอมของพนักงานไม่ผ่านทางนี้ — ตัดเข้าสลิปตอนคำนวณรอบเงินเดือน (app/api/payroll)
 * ยอดคิดใหม่ที่เซิร์ฟเวอร์ทุกครั้ง ไม่เชื่อตัวเลขจากหน้าจอ
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { pendingCommissions } from '@/lib/commission';
import { ok, created, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'commission.manage');
  if (response) return response;
  const body = await readJson(request);
  const ids = Array.isArray(body?.documentIds) ? body.documentIds.map(String) : [];
  if (!body?.agentId || ids.length === 0) return badRequest('กรุณาเลือกรายการที่จ่าย');

  const paidAt = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.paidAt ?? ''))
    ? new Date(`${body.paidAt}T12:00:00.000+07:00`)
    : new Date();

  try {
    const agent = await prisma.salesAgent.findUnique({ where: { id: body.agentId } });
    if (!agent) return notFound('ไม่พบเซลนี้');
    if (!ownsCompany(session, agent.companyId, 'commission.manage')) return forbidden();
    if (agent.type !== 'external') {
      return badRequest('ค่าคอมของพนักงานเข้าสลิปเงินเดือนอัตโนมัติ — กดคำนวณรอบเงินเดือนแทน');
    }

    const pending = (await pendingCommissions({ agentWhere: { id: agent.id } })).filter((c) => ids.includes(c.document.id));
    if (pending.length === 0) return badRequest('รายการที่เลือกถูกบันทึกจ่ายไปแล้ว หรือยังไม่ถึงกำหนด');

    const paidRef = String(body?.paidRef ?? '').trim().slice(0, 120) || null;
    await prisma.salesCommission.createMany({
      data: pending.map((c) => ({
        companyId: c.document.companyId,
        agentId: agent.id,
        documentId: c.document.id,
        chainRootId: c.chainRootId,
        baseAmount: c.baseAmount,
        ratePercent: c.ratePercent,
        amount: c.amount,
        commissionMode: c.mode,
        withholdingAmount: c.withholdingAmount,
        earnedAt: c.earnedAt,
        paidAt,
        paidRef,
        createdById: session.sub,
      })),
      skipDuplicates: true,
    });

    const total = pending.reduce((s, c) => s + c.amount, 0);
    const wht = pending.reduce((s, c) => s + c.withholdingAmount, 0);
    await writeAudit({
      session,
      action: 'commission.payout',
      entityType: 'sales_agent',
      entityId: agent.id,
      after: { docs: pending.map((c) => c.document.docNumber), amount: total, withholding: wht, paidRef },
      companyId: agent.companyId,
      request,
    });
    return created({ count: pending.length, amount: total, withholding: wht });
  } catch (err) {
    return routeError('[api/commission/payouts POST]', err);
  }
}

export async function DELETE(request) {
  const { session, response } = await authorize(request, 'commission.manage');
  if (response) return response;
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return badRequest('ไม่พบรายการ');

  try {
    const row = await prisma.salesCommission.findUnique({
      where: { id },
      include: { document: { select: { docNumber: true } } },
    });
    if (!row) return notFound('ไม่พบรายการ');
    if (!ownsCompany(session, row.companyId, 'commission.manage')) return forbidden();
    if (row.payslipId) return badRequest('รายการนี้อยู่ในสลิปเงินเดือน — แก้ด้วยการคำนวณรอบเงินเดือนใหม่');

    await prisma.salesCommission.delete({ where: { id } });
    await writeAudit({
      session,
      action: 'commission.payout.undo',
      entityType: 'sales_agent',
      entityId: row.agentId,
      before: { docNumber: row.document.docNumber, amount: Number(row.amount), paidRef: row.paidRef },
      companyId: row.companyId,
      request,
    });
    return ok({ deleted: true });
  } catch (err) {
    return routeError('[api/commission/payouts DELETE]', err);
  }
}
