/**
 * PATCH  /api/companies/:id/bank-accounts/:accountId — แก้บัญชี · { isDefault: true } ตั้งเป็นบัญชีหลัก
 * DELETE /api/companies/:id/bank-accounts/:accountId — ลบบัญชี (บัญชีหลักลบไม่ได้ ต้องตั้งบัญชีอื่นเป็นหลักก่อน)
 *
 * เอกสารที่ออกไปแล้วเก็บบัญชีเป็น snapshot ไว้ในตัว — แก้หรือลบบัญชีที่นี่ไม่ทำให้เอกสารเก่าเปลี่ยน
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { setDefaultBank } from '@/lib/company-banks';
import { bankAccountInput, canEditCompany } from '@/lib/company-bank-input';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, forbidden, notFound, readJson, routeError, isUuid } from '@/lib/json';

async function load(session, id, accountId) {
  if (!isUuid(id) || !isUuid(accountId)) return null;
  if (!canEditCompany(session, id)) return 'forbidden';
  return prisma.companyBankAccount.findFirst({ where: { id: accountId, companyId: id } });
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'company.profile.edit');
  if (response) return response;
  const { id, accountId } = await params;
  const body = await readJson(request);
  try {
    const account = await load(session, id, accountId);
    if (account === 'forbidden') return forbidden();
    if (!account) return notFound('ไม่พบบัญชีนี้');
    const { data, error } = bankAccountInput(body, { partial: true });
    if (error) return badRequest(error);
    if (account.isDefault && data.isActive === false) return badRequest('บัญชีหลักปิดใช้ไม่ได้ — ตั้งบัญชีอื่นเป็นบัญชีหลักก่อน');

    const updated = await prisma.$transaction(async (tx) => {
      const row = Object.keys(data).length ? await tx.companyBankAccount.update({ where: { id: account.id }, data }) : account;
      // แก้บัญชีหลัก หรือสั่งให้เป็นบัญชีหลัก — คัดลอกไปที่ข้อมูลบริษัทด้วย
      if (body?.isDefault || row.isDefault) await setDefaultBank(tx, row);
      return tx.companyBankAccount.findUnique({ where: { id: account.id } });
    });
    await writeAudit({ session, action: 'company.bank.update', entityType: 'company', entityId: id, after: { accountNo: updated.accountNo, isDefault: updated.isDefault }, companyId: id, request });
    return ok({ account: updated });
  } catch (err) {
    return routeError('[api/companies/:id/bank-accounts/:accountId PATCH]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'company.profile.edit');
  if (response) return response;
  const { id, accountId } = await params;
  try {
    const account = await load(session, id, accountId);
    if (account === 'forbidden') return forbidden();
    if (!account) return notFound('ไม่พบบัญชีนี้');
    if (account.isDefault) return badRequest('บัญชีหลักลบไม่ได้ — ตั้งบัญชีอื่นเป็นบัญชีหลักก่อน');
    await prisma.companyBankAccount.delete({ where: { id: account.id } });
    await writeAudit({ session, action: 'company.bank.delete', entityType: 'company', entityId: id, before: { accountNo: account.accountNo, bankName: account.bankName }, companyId: id, request });
    return ok({ deleted: true });
  } catch (err) {
    return routeError('[api/companies/:id/bank-accounts/:accountId DELETE]', err);
  }
}
