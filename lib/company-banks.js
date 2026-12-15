/**
 * บัญชีรับโอนของบริษัท (หลายบัญชี) — เลือกได้ทีละเอกสารว่าให้ลูกค้าโอนเข้าบัญชีไหน
 *
 * เก็บบนเอกสารเป็น snapshot ใน issuerSnapshot (bankName · bankAccountName · bankAccountNo ·
 * bankBranch · bankAccountId) — ตัวพิมพ์เอกสารทุกตัว (DocumentView · JPG · PDF) อ่านจากตรงนี้อยู่แล้ว
 * จึงไม่ต้องแก้ตัวพิมพ์ และเอกสารที่ออกไปแล้วไม่เปลี่ยนตามเมื่อแก้บัญชีทีหลัง
 *
 * bankAccountId = 'none' หมายถึงเลือก "ไม่แสดงบัญชีบนเอกสาร"
 *
 * บัญชีหลัก (isDefault) ถูกคัดลอกไปที่ Company.bankName/... ด้วย — ทุกที่ที่สร้างหัวเอกสาร
 * แบบเดิม (POS · แปลงเอกสาร · buildIssuerSnapshot) จึงได้บัญชีหลักโดยไม่ต้องแก้
 */

import { prisma } from './db.js';

export const NO_BANK = 'none';

/**
 * บัญชีของบริษัท — บริษัทที่ตั้งบัญชีไว้แบบเดิม (ช่องเดียวในหน้าข้อมูลบริษัท) และยังไม่มีในตาราง
 * จะถูกย้ายมาเป็นบัญชีหลักให้อัตโนมัติครั้งแรกที่เรียก
 */
export async function listBankAccounts(companyId, { activeOnly = false, db = prisma } = {}) {
  let rows = await db.companyBankAccount.findMany({
    where: { companyId, ...(activeOnly ? { isActive: true } : {}) },
    orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  if (rows.length === 0 && !activeOnly) {
    const c = await db.company.findUnique({
      where: { id: companyId },
      select: { bankName: true, bankAccountName: true, bankAccountNo: true },
    });
    if (c?.bankAccountNo) {
      const created = await db.companyBankAccount.create({
        data: {
          companyId,
          bankName: c.bankName || 'ธนาคาร',
          accountName: c.bankAccountName || '-',
          accountNo: c.bankAccountNo,
          isDefault: true,
        },
      });
      rows = [created];
    }
  }
  return rows;
}

/** ให้บัญชีนี้เป็นบัญชีหลัก — ปลดตัวอื่น และคัดลอกไปที่ข้อมูลบริษัท (ค่าเริ่มต้นของทุกเอกสาร) */
export async function setDefaultBank(tx, account) {
  await tx.companyBankAccount.updateMany({
    where: { companyId: account.companyId, id: { not: account.id } },
    data: { isDefault: false },
  });
  await tx.companyBankAccount.update({ where: { id: account.id }, data: { isDefault: true, isActive: true } });
  await tx.company.update({
    where: { id: account.companyId },
    data: { bankName: account.bankName, bankAccountName: account.accountName, bankAccountNo: account.accountNo },
  });
}

/** ช่องบัญชีที่จะเขียนลง issuerSnapshot ของเอกสาร */
export function bankSnapshot(account) {
  if (!account) {
    return { bankAccountId: NO_BANK, bankName: null, bankAccountName: null, bankAccountNo: null, bankBranch: null };
  }
  return {
    bankAccountId: account.id,
    bankName: account.bankName,
    bankAccountName: account.accountName,
    bankAccountNo: account.accountNo,
    bankBranch: account.branch ?? null,
  };
}

/**
 * บัญชีที่ผู้ใช้เลือกบนเอกสาร → ช่องสำหรับ issuerSnapshot
 *
 * @returns {Promise<object|undefined|{error: string}>} undefined = ไม่ได้เลือก (ใช้บัญชีหลักตามเดิม)
 */
export async function resolveBankChoice(companyId, bankAccountId, db = prisma) {
  if (bankAccountId === undefined || bankAccountId === null || bankAccountId === '') return undefined;
  if (bankAccountId === NO_BANK) return bankSnapshot(null);
  const account = await db.companyBankAccount.findFirst({ where: { id: String(bankAccountId), companyId } }).catch(() => null);
  if (!account) return { error: 'ไม่พบบัญชีที่เลือก หรือไม่ใช่บัญชีของบริษัทนี้' };
  return bankSnapshot(account);
}
