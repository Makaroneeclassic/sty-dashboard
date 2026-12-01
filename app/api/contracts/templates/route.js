/**
 * PUT    /api/contracts/templates { companyId, kind, title, body } — แก้แบบสัญญาของบริษัท
 * DELETE /api/contracts/templates?companyId=&kind=               — กลับไปใช้ข้อความตั้งต้น
 *
 * มีผลกับฉบับที่ออกหลังจากนี้เท่านั้น — ฉบับที่ออกไปแล้วตรึงข้อความไว้ในแถวของมัน
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { CONTRACT_KINDS } from '@/lib/contract-kinds';
import { ok, badRequest, forbidden, readJson, routeError } from '@/lib/json';

export async function PUT(request) {
  const { session, response } = await authorize(request, 'contract.manage');
  if (response) return response;
  const body = (await readJson(request)) ?? {};
  if (!CONTRACT_KINDS[body.kind]) return badRequest('ชนิดสัญญาไม่ถูกต้อง');
  const companyId = body.companyId ?? session.companyId;
  if (!ownsCompany(session, companyId, 'contract.manage')) return forbidden();
  const title = String(body.title ?? '').trim().slice(0, 255);
  const text = String(body.body ?? '').trim();
  if (!title) return badRequest('กรุณากรอกชื่อสัญญา');
  if (text.length < 20) return badRequest('ข้อความสัญญาสั้นเกินไป');
  if (text.length > 50_000) return badRequest('ข้อความสัญญายาวเกินไป');

  try {
    const row = await prisma.contractTemplate.upsert({
      where: { companyId_kind: { companyId, kind: body.kind } },
      update: { title, body: text, updatedById: session.sub },
      create: { companyId, kind: body.kind, title, body: text, updatedById: session.sub },
    });
    await writeAudit({
      session,
      action: 'contract.template.update',
      entityType: 'contract_template',
      entityId: row.id,
      after: { kind: body.kind, title },
      companyId,
      request,
    });
    return ok({ template: row });
  } catch (err) {
    return routeError('[api/contracts/templates PUT]', err);
  }
}

export async function DELETE(request) {
  const { session, response } = await authorize(request, 'contract.manage');
  if (response) return response;
  const sp = new URL(request.url).searchParams;
  const kind = sp.get('kind');
  const companyId = sp.get('companyId') ?? session.companyId;
  if (!CONTRACT_KINDS[kind]) return badRequest('ชนิดสัญญาไม่ถูกต้อง');
  if (!ownsCompany(session, companyId, 'contract.manage')) return forbidden();

  try {
    await prisma.contractTemplate.deleteMany({ where: { companyId, kind } });
    await writeAudit({ session, action: 'contract.template.reset', entityType: 'contract_template', entityId: kind, companyId, request });
    return ok({ reset: true });
  } catch (err) {
    return routeError('[api/contracts/templates DELETE]', err);
  }
}
