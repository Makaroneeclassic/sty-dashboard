/**
 * GET  /api/partners?q=&type=&page= — ลูกค้า / ผู้จำหน่าย
 * POST /api/partners                — เพิ่มคู่ค้าใหม่ (ออกรหัส CM-/SP- ต่อจาก ProMaxx ให้เอง)
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { PARTNER_TYPES, PAGE_SIZE, partnerSearchWhere, nextPartnerCode } from '@/lib/shop';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, conflict, readJson, routeError } from '@/lib/json';
import { partnerInput } from './input';

export async function GET(request) {
  const { session, response } = await authorize(request, 'partner.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const type = searchParams.get('type');
  const where = {
    ...companyScope(session, 'partner.view'),
    isActive: true,
    ...(PARTNER_TYPES[type] ? { type: { in: [type, 'both'] } } : {}),
    ...partnerSearchWhere(searchParams.get('q')),
  };

  try {
    const [partners, total] = await Promise.all([
      prisma.partner.findMany({ where, orderBy: { code: 'asc' }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
      prisma.partner.count({ where }),
    ]);
    return ok({ partners, total, page, pageSize: PAGE_SIZE });
  } catch (err) {
    return routeError('[api/partners GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'partner.manage');
  if (response) return response;

  const body = await readJson(request);
  const type = PARTNER_TYPES[body?.type] ? body.type : 'customer';
  const { data, error } = partnerInput(body, { requireName: true });
  if (error) return badRequest(error);

  const companyId = session.companyId;
  try {
    let code = String(body?.code ?? '').trim().slice(0, 50);
    if (!code) {
      const prefix = `${PARTNER_TYPES[type].prefix}-`;
      const rows = await prisma.partner.findMany({
        where: { companyId, code: { startsWith: prefix } },
        select: { code: true },
      });
      code = nextPartnerCode(rows.map((r) => r.code), type);
    }

    const partner = await prisma.partner.create({
      data: {
        companyId,
        type,
        code,
        ...data,
        addresses: body?.address?.addressLine
          ? {
              create: {
                kind: 'billing',
                isDefault: true,
                addressLine: String(body.address.addressLine).trim(),
                province: String(body.address.province ?? '').trim().slice(0, 100) || null,
                postalCode: String(body.address.postalCode ?? '').trim().slice(0, 10) || null,
                taxBranch: data.taxBranch ?? null,
              },
            }
          : undefined,
      },
    });

    await writeAudit({
      session,
      action: 'partner.create',
      entityType: 'partner',
      entityId: partner.id,
      after: { code: partner.code, name: partner.name, type },
      companyId,
      request,
    });
    return created({ partner });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('รหัสคู่ค้านี้มีอยู่แล้ว');
    return routeError('[api/partners POST]', err);
  }
}
