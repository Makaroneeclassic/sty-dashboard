/**
 * GET  /api/companies/:id/bank-accounts — บัญชีรับโอนของบริษัท
 * POST /api/companies/:id/bank-accounts — เพิ่มบัญชี { bankName, accountName, accountNo, branch?, label?, isDefault? }
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { listBankAccounts, setDefaultBank } from '@/lib/company-banks';
import { bankAccountInput, canEditCompany } from '@/lib/company-bank-input';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, forbidden, notFound, readJson, routeError, isUuid } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'company.profile.view');
  if (response) return response;
  const { id } = await params;
  if (!isUuid(id)) return notFound('ไม่พบบริษัทนี้');
  if (!canEditCompany(session, id)) return forbidden();
  try {
    return ok({ accounts: await listBankAccounts(id) });
  } catch (err) {
    return routeError('[api/companies/:id/bank-accounts GET]', err);
  }
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'company.profile.edit');
  if (response) return response;
  const { id } = await params;
  if (!isUuid(id)) return notFound('ไม่พบบริษัทนี้');
  if (!canEditCompany(session, id)) return forbidden();
  const body = await readJson(request);
  const { data, error } = bankAccountInput(body);
  if (error) return badRequest(error);
  try {
    const existing = await listBankAccounts(id);
    const account = await prisma.$transaction(async (tx) => {
      const row = await tx.companyBankAccount.create({ data: { ...data, companyId: id, sortOrder: existing.length } });
      // บัญชีแรกของบริษัท หรือติ๊กให้เป็นบัญชีหลัก
      if (body?.isDefault || existing.length === 0) await setDefaultBank(tx, row);
      return tx.companyBankAccount.findUnique({ where: { id: row.id } });
    });
    await writeAudit({ session, action: 'company.bank.create', entityType: 'company', entityId: id, after: { accountNo: account.accountNo, bankName: account.bankName }, companyId: id, request });
    return created({ account });
  } catch (err) {
    return routeError('[api/companies/:id/bank-accounts POST]', err);
  }
}
