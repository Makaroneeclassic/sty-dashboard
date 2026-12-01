/**
 * PATCH /api/commission/rates — เรทค่าคอมมาตรฐานของบริษัท { companyId, internal, external, internalTiers? }
 *   internalTiers = [{ from, percent }] ขั้นบันไดของพนักงาน · [] = เลิกใช้ขั้นบันได (กลับไปอัตราเดียว)
 *
 * ใช้กับเซลที่ไม่ได้กำหนดเรทเฉพาะตัว และมีผลกับใบที่ผูกเซลหลังจากนี้เท่านั้น
 */

import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { parsePercent } from '@/lib/commission';
import { normaliseTiers } from '@/lib/commission-tiers';
import { ok, badRequest, forbidden, readJson, routeError } from '@/lib/json';

export async function PATCH(request) {
  const { session, response } = await authorize(request, 'commission.manage');
  if (response) return response;
  const body = await readJson(request);
  const companyId = body?.companyId ?? session.companyId;
  if (!ownsCompany(session, companyId, 'commission.manage')) return forbidden();

  const internal = parsePercent(body?.internal, 'เรทเซลภายใน');
  const external = parsePercent(body?.external, 'เรทเซลภายนอก (ส่งงานให้บริษัทปิดเอง)');
  const externalClosed = parsePercent(body?.externalClosed, 'เรทเซลภายนอก (ปิดราคามาเอง)');
  if (typeof externalClosed === 'string') return badRequest(externalClosed);
  for (const v of [internal, external]) if (typeof v === 'string') return badRequest(v);
  if (internal == null || external == null) return badRequest('กรุณากรอกเรทให้ครบ');

  let tiers;
  if (body && 'internalTiers' in body) {
    if (!Array.isArray(body.internalTiers)) return badRequest('รูปแบบขั้นบันไดไม่ถูกต้อง');
    if (body.internalTiers.length > 20) return badRequest('ตั้งได้ไม่เกิน 20 ขั้น');
    for (const t of body.internalTiers) {
      const from = Number(t?.from);
      const percent = Number(t?.percent);
      if (!Number.isInteger(from) || from < 1) return badRequest('เริ่มนับที่งานที่ต้องเป็นจำนวนเต็มตั้งแต่ 1');
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) return badRequest('% ของแต่ละขั้นต้องอยู่ระหว่าง 0–100');
    }
    const froms = body.internalTiers.map((t) => Number(t.from));
    if (new Set(froms).size !== froms.length) return badRequest('มีขั้นที่เริ่มงานลำดับเดียวกันซ้ำ');
    tiers = normaliseTiers(body.internalTiers);
  }

  try {
    const before = await prisma.company.findUnique({
      where: { id: companyId },
      select: { commissionInternalPercent: true, commissionExternalPercent: true, commissionExternalClosedPercent: true, commissionInternalTiers: true },
    });
    if (!before) return badRequest('ไม่พบบริษัท');
    const company = await prisma.company.update({
      where: { id: companyId },
      data: {
        commissionInternalPercent: internal,
        commissionExternalPercent: external,
        ...(externalClosed != null ? { commissionExternalClosedPercent: externalClosed } : {}),
        // ว่าง = เลิกใช้ขั้นบันได · ไม่ส่งมา = ไม่แตะ
        ...(tiers !== undefined ? { commissionInternalTiers: tiers.length ? tiers : Prisma.DbNull } : {}),
      },
      select: { id: true, commissionInternalPercent: true, commissionExternalPercent: true },
    });
    await writeAudit({
      session,
      action: 'commission.rates.update',
      entityType: 'company',
      entityId: companyId,
      before: {
        internal: Number(before.commissionInternalPercent),
        external: Number(before.commissionExternalPercent),
        externalClosed: Number(before.commissionExternalClosedPercent),
        tiers: before.commissionInternalTiers ?? null,
      },
      after: { internal, external, externalClosed, ...(tiers !== undefined ? { tiers } : {}) },
      companyId,
      request,
    });
    return ok({ company });
  } catch (err) {
    return routeError('[api/commission/rates PATCH]', err);
  }
}
