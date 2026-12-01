/**
 * เซลฟรีแลนซ์ลงทะเบียนเองผ่านลิงก์เชิญ + สัญญาสองฝ่าย
 *
 *   1. ผู้ดูแลสร้างลิงก์เชิญ (หมดอายุ · ใช้ได้กี่ครั้ง) → ส่งให้ผู้สมัคร
 *   2. ผู้สมัครเปิดลิงก์ กรอกข้อมูล (ติดต่อ เลขภาษี บัญชีรับเงิน) อ่านสัญญา แล้วเซ็น
 *      → ได้เซลภายนอก "ยังไม่เปิดใช้งาน" + สัญญาที่ผู้สมัครเซ็นแล้ว
 *   3. กรรมการลงนามฝั่งบริษัท (lib/contracts.countersignContract) → เซลเปิดใช้งาน
 *
 * ลิงก์เก็บแค่ sha256 เหมือนลิงก์อื่นในระบบ
 */

import { prisma } from './db.js';
import { generateOpaqueToken, sha256 } from './auth.js';
import { companySignature, countersignContract, templateFor } from './contracts.js';
import { DEFAULT_EXTERNAL_WHT } from './commission.js';

export const INVITE_MAX_DAYS = 90;

export function inviteUrl(request, token) {
  const base = (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, '');
  return `${base}/join/${token}`;
}

export async function createInvite({ companyId, days = 14, maxUses = 1, note, autoCountersign = true, userId }) {
  const token = generateOpaqueToken(24);
  const invite = await prisma.salesAgentInvite.create({
    data: {
      companyId,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + Math.min(INVITE_MAX_DAYS, Math.max(1, days)) * 86_400_000),
      maxUses: Math.min(500, Math.max(1, maxUses)),
      note: note ? String(note).slice(0, 255) : null,
      autoCountersign: Boolean(autoCountersign),
      createdById: userId,
    },
  });
  return { invite, token };
}

/** ลิงก์ที่ยังใช้ได้ — ผิด/หมดอายุ/ยกเลิก/ใช้ครบแล้ว = null */
export async function inviteByToken(token) {
  if (!token || String(token).length < 16) return null;
  const invite = await prisma.salesAgentInvite.findUnique({ where: { tokenHash: sha256(String(token)) } });
  if (!invite || invite.revokedAt || invite.expiresAt < new Date() || invite.usedCount >= invite.maxUses) return null;
  return invite;
}

const text = (v, max) => String(v ?? '').trim().slice(0, max);

/** ตรวจข้อมูลผู้สมัคร — สตริง = ข้อความผิดพลาด */
export function validateApplicant(body) {
  const name = text(body?.name, 150);
  if (name.length < 2) return 'กรุณากรอกชื่อ-นามสกุล';
  const phone = text(body?.phone, 50);
  if (phone.replace(/\D/g, '').length < 9) return 'กรุณากรอกเบอร์โทรให้ถูกต้อง';
  const taxId = String(body?.taxId ?? '').replace(/\D/g, '');
  if (taxId.length !== 13) return 'เลขบัตรประชาชน/เลขผู้เสียภาษีต้องมี 13 หลัก';
  const address = text(body?.address, 1000);
  if (address.length < 10) return 'กรุณากรอกที่อยู่ (ใช้ออกหนังสือรับรองการหักภาษี ณ ที่จ่าย)';
  const bankName = text(body?.bankName, 100);
  const bankAccountNo = String(body?.bankAccountNo ?? '').replace(/[^\d-]/g, '').slice(0, 30);
  const bankAccountName = text(body?.bankAccountName, 150);
  if (!bankName || bankAccountNo.replace(/\D/g, '').length < 8 || !bankAccountName) return 'กรุณากรอกบัญชีรับค่าคอมมิชชั่นให้ครบ';
  const email = text(body?.email, 255);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'อีเมลไม่ถูกต้อง';
  return { name, phone, taxId, address, bankName, bankAccountNo, bankAccountName, email: email || null, lineId: text(body?.lineId, 100) || null };
}

/** ค่าที่เติมลงสัญญาเซลฟรีแลนซ์ — เรทตามมาตรฐานของบริษัท ณ วันลงทะเบียน */
export function freelanceVars(company, applicant) {
  return {
    companyName: company?.legalName || company?.name || '',
    companyPhone: company?.phone ?? '',
    agentName: applicant?.name ?? '',
    agentTaxId: applicant?.taxId ?? '',
    agentAddress: applicant?.address ?? '',
    agentPhone: applicant?.phone ?? '',
    referralRate: Number(company?.commissionExternalPercent ?? 10),
    closedRate: Number(company?.commissionExternalClosedPercent ?? 15),
    whtRate: DEFAULT_EXTERNAL_WHT,
    bankName: applicant?.bankName ?? '',
    bankAccountNo: applicant?.bankAccountNo ?? '',
    bankAccountName: applicant?.bankAccountName ?? '',
  };
}

export const COMPANY_FOR_CONTRACT = {
  name: true,
  legalName: true,
  phone: true,
  commissionExternalPercent: true,
  commissionExternalClosedPercent: true,
};

/**
 * ผู้สมัครเซ็นสัญญา → เซลภายนอก (ยังไม่เปิดใช้งาน) + สัญญาที่ผู้สมัครเซ็นแล้ว
 * นับการใช้ลิงก์ในทรานแซกชันเดียวกัน — ลิงก์ใช้ครั้งเดียวกดพร้อมกันสองเครื่องได้คนเดียว
 */
export async function registerFreelance(invite, applicant, { signature, signerNote, ip, userAgent }) {
  const [company, template, autoSig] = await Promise.all([
    prisma.company.findUnique({ where: { id: invite.companyId }, select: COMPANY_FOR_CONTRACT }),
    templateFor(invite.companyId, 'sales_freelance'),
    // ลิงก์ที่ตั้งให้ลงนามอัตโนมัติ + บริษัทมีลายเซ็นในระบบ = บริษัทลงนามให้ทันที
    invite.autoCountersign ? companySignature(invite.companyId) : null,
  ]);

  const dup = await prisma.salesAgent.findFirst({
    where: { type: 'external', taxId: applicant.taxId, companyId: invite.companyId },
    select: { id: true },
  });
  if (dup) return { error: 'เลขบัตรประชาชนนี้ลงทะเบียนเป็นเซลกับบริษัทไว้แล้ว — ติดต่อบริษัทหากต้องการแก้ไขข้อมูล' };

  return prisma.$transaction(async (tx) => {
    const used = await tx.salesAgentInvite.updateMany({
      where: { id: invite.id, revokedAt: null, usedCount: { lt: invite.maxUses }, expiresAt: { gt: new Date() } },
      data: { usedCount: { increment: 1 } },
    });
    if (used.count !== 1) return { error: 'ลิงก์นี้ถูกใช้ครบแล้วหรือหมดอายุ' };

    const agent = await tx.salesAgent.create({
      data: {
        companyId: invite.companyId,
        type: 'external',
        name: applicant.name,
        phone: applicant.phone,
        taxId: applicant.taxId,
        email: applicant.email,
        lineId: applicant.lineId,
        address: applicant.address,
        bankName: applicant.bankName,
        bankAccountNo: applicant.bankAccountNo,
        bankAccountName: applicant.bankAccountName,
        registeredVia: 'invite',
        inviteId: invite.id,
        // ใช้งานได้เมื่อกรรมการลงนามแล้ว
        isActive: false,
      },
    });
    const contract = await tx.jobContract.create({
      data: {
        companyId: invite.companyId,
        kind: 'sales_freelance',
        jobType: 'sales_agent',
        jobId: agent.id,
        title: template.title,
        body: template.body,
        vars: freelanceVars(company, applicant),
        status: 'signed',
        signerRole: 'agent',
        signerName: applicant.name,
        signerPhone: applicant.phone,
        signature,
        signerNote: signerNote || null,
        signedAt: new Date(),
        signedVia: 'link',
        signedIp: ip ?? null,
        signedUserAgent: userAgent ? String(userAgent).slice(0, 255) : null,
        createdById: invite.createdById,
      },
    });

    if (autoSig) {
      const res = await countersignContract(contract, { ...autoSig, userId: invite.createdById }, tx);
      if (res.error) throw new Error(res.error);
      return { agent: { ...agent, isActive: true }, contract: res.contract, activated: true };
    }
    return { agent, contract, activated: false };
  });
}
