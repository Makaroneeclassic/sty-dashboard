/**
 * GET /api/approval-policies?company=&module= — กติกาสายอนุมัติของบริษัท
 * PUT /api/approval-policies — เขียนทับกติกาทั้งชุดของโมดูลนั้น
 *
 * เขียนทับทั้งชุดแทนการแก้ทีละแถว เพราะกติกาเป็น "ตารางขั้นบันได" ที่ต้องอ่านรวมกัน
 * ทั้งชุดจึงจะเข้าใจ การแก้ทีละแถวทำให้เกิดสถานะกลางที่ช่วงวงเงินซ้อนหรือขาดหาย
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { APPROVAL_MODULES, APPROVER_ROLES } from '@/lib/approval';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, forbidden, isUuid, readJson, routeError } from '@/lib/json';

const VALID_ROLES = new Set(APPROVER_ROLES.map((r) => r.key));

export async function GET(request) {
  const { session, response } = await authorize(request, 'settings.manage');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const companyId = pickCompany(session, searchParams.get('company'));

  try {
    const policies = await prisma.approvalPolicy.findMany({
      where: { companyId, ...(searchParams.get('module') ? { module: searchParams.get('module') } : {}) },
      orderBy: [{ module: 'asc' }, { minAmount: 'asc' }],
    });

    return ok({ policies, modules: APPROVAL_MODULES, roles: APPROVER_ROLES, companyId });
  } catch (err) {
    return routeError('[api/approval-policies GET]', err);
  }
}

export async function PUT(request) {
  const { session, response } = await authorize(request, 'settings.manage');
  if (response) return response;

  const body = await readJson(request);
  const module = body?.module;
  if (!APPROVAL_MODULES[module]) return badRequest('ไม่รู้จักโมดูลนี้');

  const companyId = pickCompany(session, body?.companyId);
  if (!companyId) return forbidden();

  const rows = Array.isArray(body?.policies) ? body.policies : [];

  // ตรวจให้ครบก่อนแตะฐานข้อมูล — กติกาครึ่ง ๆ กลาง ๆ อันตรายกว่าไม่มีกติกาเลย
  const cleaned = [];
  const seen = new Set();
  for (const row of rows) {
    const minAmount = Number(row?.minAmount);
    if (!Number.isFinite(minAmount) || minAmount < 0) return badRequest('วงเงินต้องเป็นตัวเลขไม่ติดลบ');
    if (seen.has(minAmount)) return badRequest(`มีกติกาวงเงิน ${minAmount.toLocaleString('th-TH')} ซ้ำกันสองบรรทัด`);
    seen.add(minAmount);

    const roles = (Array.isArray(row?.roles) ? row.roles : []).filter((r) => VALID_ROLES.has(r));
    if (roles.length === 0) return badRequest('แต่ละกติกาต้องมีผู้อนุมัติอย่างน้อยหนึ่งขั้น');
    if (roles.length > 3) return badRequest('สายอนุมัติยาวเกิน 3 ขั้น จะทำให้ใบค้างนานเกินไป');

    cleaned.push({ minAmount, roles });
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.approvalPolicy.deleteMany({ where: { companyId, module } });
      for (const row of cleaned) {
        await tx.approvalPolicy.create({
          data: { companyId, module, minAmount: row.minAmount, roles: row.roles, isActive: true },
        });
      }
    });

    await writeAudit({
      session,
      action: 'approval.policy.update',
      entityType: 'approval_policy',
      after: { module, rules: cleaned },
      companyId,
      request,
    });

    const policies = await prisma.approvalPolicy.findMany({
      where: { companyId, module },
      orderBy: { minAmount: 'asc' },
    });

    return ok({ policies });
  } catch (err) {
    return routeError('[api/approval-policies PUT]', err);
  }
}

/** เจ้าของ/ผู้บริหารตั้งให้บริษัทอื่นได้ คนอื่นตั้งได้เฉพาะบริษัทตัวเอง */
function pickCompany(session, requested) {
  const crossCompany = session.role === 'owner' || session.role === 'management';
  if (crossCompany && requested && isUuid(requested)) return requested;
  return session.companyId;
}
