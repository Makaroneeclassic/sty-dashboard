/**
 * POST   /api/commission/invites { companyId, days, maxUses, note } — สร้างลิงก์เชิญเซลฟรีแลนซ์
 * DELETE /api/commission/invites?id=…                             — ยกเลิกลิงก์ (ใช้ไม่ได้ทันที)
 *
 * คืนลิงก์เต็ม **ครั้งเดียว** ตอนสร้าง (ฐานข้อมูลเก็บแค่ hash) — ทำหายให้สร้างใหม่
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { createInvite, inviteUrl } from '@/lib/sales-invite';
import { ok, created, forbidden, notFound, badRequest, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'commission.manage');
  if (response) return response;
  const body = (await readJson(request)) ?? {};
  const companyId = body.companyId ?? session.companyId;
  if (!ownsCompany(session, companyId, 'commission.manage')) return forbidden();
  const days = Number(body.days ?? 14);
  const maxUses = Number(body.maxUses ?? 1);
  if (!Number.isInteger(days) || days < 1 || days > 90) return badRequest('อายุลิงก์ต้องเป็น 1–90 วัน');
  if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 500) return badRequest('จำนวนคนที่ใช้ลิงก์ได้ต้องเป็น 1–500');

  try {
    const { invite, token } = await createInvite({
      companyId,
      days,
      maxUses,
      note: body.note,
      autoCountersign: body.autoCountersign !== false,
      userId: session.sub,
    });
    await writeAudit({
      session,
      action: 'commission.invite.create',
      entityType: 'sales_agent_invite',
      entityId: invite.id,
      after: { days, maxUses, note: invite.note, autoCountersign: invite.autoCountersign },
      companyId,
      request,
    });
    const { tokenHash, ...safe } = invite;
    return created({ invite: safe, url: inviteUrl(request, token) });
  } catch (err) {
    return routeError('[api/commission/invites POST]', err);
  }
}

export async function DELETE(request) {
  const { session, response } = await authorize(request, 'commission.manage');
  if (response) return response;
  const id = new URL(request.url).searchParams.get('id');
  try {
    const invite = id ? await prisma.salesAgentInvite.findUnique({ where: { id } }) : null;
    if (!invite) return notFound('ไม่พบลิงก์นี้');
    if (!ownsCompany(session, invite.companyId, 'commission.manage')) return forbidden();
    await prisma.salesAgentInvite.update({ where: { id }, data: { revokedAt: new Date() } });
    await writeAudit({ session, action: 'commission.invite.revoke', entityType: 'sales_agent_invite', entityId: id, companyId: invite.companyId, request });
    return ok({ revoked: true });
  } catch (err) {
    return routeError('[api/commission/invites DELETE]', err);
  }
}
