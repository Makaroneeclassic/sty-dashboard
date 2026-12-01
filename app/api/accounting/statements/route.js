/**
 * /api/accounting/statements — สเตทเม้นธนาคารประจำเดือน
 *
 * GET  ?year=YYYY[&companyId=] — รายการของทั้งปี (ทุกเดือน) ในบริษัทที่เห็นได้
 * POST { action: 'target', companyId, filename, contentType } — ขอปลายทางอัปโหลด
 * POST { action: 'create', companyId, month, bankName?, accountNo?, note?, files: [...] }
 *
 * มีปลายทางขออัปโหลดของตัวเอง ไม่ใช้ /api/files/target เพราะตัวนั้นต้องมี document.upload
 * ซึ่งผู้ตรวจบัญชีไม่มี (และไม่ควรมี — จะพ่วงการอัปโหลดเอกสารทั่วไปของบริษัทไปด้วย)
 */

import { prisma } from '@/lib/db';
import { authorize, can, companyScope, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { createUploadTarget, MAX_DOCUMENT_MB } from '@/lib/storage';
import { badRequest, created, forbidden, isUuid, ok, readJson, routeError } from '@/lib/json';
import {
  MAX_STATEMENT_FILES,
  STATEMENT_CATEGORY,
  clip,
  fileUrl,
  isStatementKey,
  isStatementMonth,
} from '@/lib/bank-statement';

const UPLOAD = 'accounting.statement.upload';

export async function GET(request) {
  const { session, response } = await authorize(request, 'accounting.view');
  if (response) return response;

  const sp = new URL(request.url).searchParams;
  const year = /^\d{4}$/.test(sp.get('year') ?? '') ? sp.get('year') : String(new Date().getFullYear());
  const companyId = sp.get('companyId');

  const where = { ...companyScope(session, 'accounting.view'), deletedAt: null, month: { startsWith: `${year}-` } };
  if (isUuid(companyId ?? '')) {
    if (!ownsCompany(session, companyId, 'accounting.view')) return forbidden();
    where.companyId = companyId;
  }

  try {
    const rows = await prisma.bankStatement.findMany({
      where,
      orderBy: [{ month: 'asc' }, { createdAt: 'asc' }],
      include: { company: { select: { id: true, code: true, name: true } } },
    });
    const canUpload = can(session, UPLOAD);
    return ok({
      year,
      statements: rows.map((r) => ({
        ...r,
        url: fileUrl(r.fileKey),
        canDelete: canUpload && ownsCompany(session, r.companyId, UPLOAD),
      })),
    });
  } catch (err) {
    return routeError('[api/accounting/statements GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, UPLOAD);
  if (response) return response;

  const body = (await readJson(request)) ?? {};
  const companyId = isUuid(body.companyId ?? '') ? body.companyId : session.companyId;
  if (!ownsCompany(session, companyId, UPLOAD)) return forbidden('อัปโหลดสเตทเม้นของบริษัทนี้ไม่ได้');

  try {
    if (companyId !== session.companyId) {
      const found = await prisma.company.findFirst({ where: { id: companyId, isActive: true }, select: { id: true } });
      if (!found) return badRequest('ไม่พบบริษัท');
    }

    if (body.action === 'target') {
      if (!body.filename) return badRequest('ไม่พบชื่อไฟล์');
      const target = createUploadTarget({
        companyId,
        category: STATEMENT_CATEGORY,
        filename: String(body.filename),
        contentType: body.contentType,
      });
      return ok({ ...target, maxSizeMb: MAX_DOCUMENT_MB });
    }

    if (body.action !== 'create') return badRequest('ไม่รู้จักคำสั่งนี้');
    if (!isStatementMonth(body.month)) return badRequest('เดือนไม่ถูกต้อง');
    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length === 0) return badRequest('กรุณาแนบไฟล์สเตทเม้น');
    if (files.length > MAX_STATEMENT_FILES) return badRequest(`แนบได้ไม่เกิน ${MAX_STATEMENT_FILES} ไฟล์ต่อครั้ง`);
    if (files.some((f) => !isStatementKey(f?.fileKey, companyId))) return badRequest('ไฟล์ไม่ถูกต้อง');

    const base = {
      companyId,
      month: body.month,
      bankName: clip(body.bankName, 100),
      accountNo: clip(body.accountNo, 50),
      note: clip(body.note, 255),
      uploadedById: session.sub ?? null,
      uploadedByName: clip(session.name ?? session.email, 150),
    };
    const rows = await prisma.$transaction(
      files.map((f) =>
        prisma.bankStatement.create({
          data: {
            ...base,
            fileKey: f.fileKey,
            fileName: clip(f.fileName, 255),
            fileSize: Number.isFinite(Number(f.fileSize)) ? Math.round(Number(f.fileSize)) : null,
            mimeType: clip(f.mimeType, 100),
          },
        })
      )
    );

    await writeAudit({
      session,
      action: 'accounting.statement.upload',
      entityType: 'bank_statement',
      entityId: rows[0].id,
      companyId,
      after: { month: base.month, bankName: base.bankName, accountNo: base.accountNo, files: rows.map((r) => r.fileName) },
      request,
    });

    return created({ statements: rows.map((r) => ({ ...r, url: fileUrl(r.fileKey) })) });
  } catch (err) {
    return routeError('[api/accounting/statements POST]', err);
  }
}
