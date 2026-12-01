/**
 * PATCH /api/cost-center — { type: 'expense' | 'advance' | 'purchase', id, businessLine }
 *
 * เปลี่ยน "ธุรกิจที่เป็นต้นทุน" ของใบเบิกจ่าย · เงินทดรองจ่าย · ใบขอซื้อ
 *
 * ปลายทางเดียวแทนการเพิ่ม action ในสามโมดูล — ทั้งสามโมดูลเดินสถานะด้วยตาราง action
 * ที่ผูกกับการเปลี่ยนสถานะ ส่วนเรื่องนี้ไม่เปลี่ยนสถานะและไม่แตะยอดเงิน เป็นแค่ป้ายบัญชี
 *
 * ใครแก้ได้:
 *   - ผู้อนุมัติ/ผู้จ่ายของโมดูลนั้น — ทุกสถานะ (ฝ่ายบัญชีต้องย้อนแก้ใบที่ติดป้ายผิดได้)
 *   - เจ้าของใบ — เฉพาะตอนที่ยังไม่มีใครอนุมัติ
 */

import { prisma } from '@/lib/db';
import { authorize, can, crossCompany } from '@/lib/session';
import { isCostCenter } from '@/lib/cost-center';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, forbidden, notFound, readJson, routeError, isUuid } from '@/lib/json';

const TYPES = {
  expense: {
    model: 'expenseClaim',
    owner: 'employeeId',
    managers: ['expense.approve'],
    viewPermission: 'expense.view',
    ownerEditable: ['draft', 'pending'],
    entityType: 'expense_claim',
  },
  advance: {
    model: 'cashAdvance',
    owner: 'requesterId',
    managers: ['advance.approve', 'advance.pay'],
    viewPermission: 'advance.view',
    ownerEditable: ['draft', 'pending_advance_approval'],
    entityType: 'cash_advance',
  },
  purchase: {
    model: 'purchaseRequest',
    owner: 'requesterId',
    managers: ['purchase.approve'],
    viewPermission: 'purchase.view',
    ownerEditable: ['draft', 'pending'],
    entityType: 'purchase_request',
  },
};

export async function PATCH(request) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const body = await readJson(request);
  const def = TYPES[body?.type];
  if (!def) return badRequest('ไม่รู้จักชนิดเอกสาร');
  if (!isUuid(body?.id ?? '')) return notFound('ไม่พบเอกสารนี้');
  if (!isCostCenter(body?.businessLine)) return badRequest('กรุณาเลือกธุรกิจ หรือค่าใช้จ่ายทั่วไปของออฟฟิศ');

  try {
    const row = await prisma[def.model].findUnique({
      where: { id: body.id },
      select: { id: true, companyId: true, status: true, businessLine: true, [def.owner]: true },
    });
    if (!row) return notFound('ไม่พบเอกสารนี้');

    const manager = def.managers.some((p) => can(session, p));
    const sameCompany = row.companyId === session.companyId || def.managers.some((p) => crossCompany(session, p));
    const isOwner = Boolean(session.employeeId) && session.employeeId === row[def.owner];

    const allowed =
      (manager && sameCompany) || (isOwner && def.ownerEditable.includes(row.status));
    if (!allowed) {
      return forbidden(
        isOwner
          ? 'ใบนี้ผ่านการอนุมัติแล้ว — ให้ผู้อนุมัติหรือฝ่ายการเงินเป็นคนแก้ธุรกิจที่เป็นต้นทุน'
          : 'ไม่มีสิทธิ์แก้ไขใบนี้'
      );
    }

    if (row.businessLine === body.businessLine) return ok({ businessLine: row.businessLine });

    await prisma[def.model].update({ where: { id: row.id }, data: { businessLine: body.businessLine } });

    await writeAudit({
      session,
      action: 'costCenter.set',
      entityType: def.entityType,
      entityId: row.id,
      before: { businessLine: row.businessLine },
      after: { businessLine: body.businessLine },
      companyId: row.companyId,
      request,
    });

    return ok({ businessLine: body.businessLine });
  } catch (err) {
    return routeError('[api/cost-center PATCH]', err);
  }
}
