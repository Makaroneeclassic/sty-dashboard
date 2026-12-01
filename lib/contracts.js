/**
 * สัญญาของงาน (ฝั่งเซิร์ฟเวอร์) — ออกฉบับให้เซ็น · เซ็น · ผลต่อเนื่องหลังเซ็น
 *
 * ชนิดสัญญาและข้อความตั้งต้นอยู่ที่ lib/contract-kinds.js · แบบที่บริษัทแก้เองอยู่ใน
 * contract_templates · ฉบับที่ออกให้เซ็นตรึงข้อความไว้ใน job_contracts
 */

import { prisma } from './db.js';
import { generateOpaqueToken, sha256 } from './auth.js';
import { CONTRACT_KINDS } from './contract-kinds.js';
import { PROJECT_TYPES } from './film-pricing.js';
import { warrantyUntilOf } from './film-jobs.js';
import { inlineImage } from './storage.js';

/** ลิงก์ให้เซ็นมีอายุ 30 วัน — ลูกค้า/ช่างเปิดจากแชทได้สบาย แต่ไม่ค้างตลอดไป */
export const CONTRACT_LINK_DAYS = 30;
export const MAX_SIGNATURE_CHARS = 400_000;

/** แบบสัญญาที่ใช้อยู่ของบริษัท — ไม่มีแถว = ข้อความตั้งต้นในโค้ด */
export async function templateFor(companyId, kind) {
  const spec = CONTRACT_KINDS[kind];
  if (!spec) return null;
  const row = await prisma.contractTemplate.findUnique({ where: { companyId_kind: { companyId, kind } } });
  return { kind, title: row?.title ?? spec.title, body: row?.body ?? spec.body, custom: Boolean(row), updatedAt: row?.updatedAt ?? null };
}

const thDateTime = (v) =>
  v
    ? new Date(v).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' น.'
    : '';

/** ค่าที่เติมลงสัญญาของงานติดตั้งฟิล์ม */
export function filmJobVars(job, company) {
  const films = (job.films ?? [])
    .map((f) => `${f.productName} ${Number(f.sqft).toLocaleString('th-TH')} ตร.ฟ.${f.location ? ` (${f.location})` : ''}`)
    .join(', ');
  const extra = [job.removalOldFilm ? 'ลอกฟิล์มเก่า' : null, job.needsScaffold ? 'งานที่สูง/นั่งร้าน' : null].filter(Boolean).join(' และ ');
  return {
    companyName: company?.legalName || company?.name || '',
    companyPhone: company?.phone ?? '',
    jobNumber: job.jobNumber,
    customerName: job.customerName,
    customerPhone: job.customerPhone ?? '',
    site: [job.siteName, job.installAddress].filter(Boolean).join(' · ') || PROJECT_TYPES[job.projectType] || '',
    films,
    totalSqft: Number(job.totalSqft).toLocaleString('th-TH'),
    extraWork: extra || 'ไม่มี',
    scheduledAt: thDateTime(job.scheduledAt),
    scheduledEndAt: thDateTime(job.scheduledEndAt ?? job.scheduledAt),
    installerName: job.installerName ?? '',
    installerPhone: job.installerPhone ?? '',
    teamSize: job.teamSize ?? '',
    warrantyYears: job.warrantyYears,
    amount: Number(job.amount ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2 }),
  };
}

/** ลิงก์เต็มสำหรับเซ็น */
export function contractUrl(request, token) {
  const base = (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, '');
  return `${base}/c/${token}`;
}

/**
 * ออกสัญญาฉบับใหม่ให้งานติดตั้งฟิล์ม — ฉบับที่ยังรอเซ็นของชนิดเดียวกันถูกยกเลิก
 * (ข้อมูลใบงานเปลี่ยนแล้วกดออกใหม่ = ได้ฉบับที่ถูกต้อง ไม่มีสองฉบับให้เซ็นสับสน)
 * ฉบับที่เซ็นแล้วต้องยกเลิกเองก่อน — กันการทับหลักฐานที่มีลายเซ็นโดยไม่ตั้งใจ
 */
export async function issueFilmContract({ job, kind, userId }) {
  const spec = CONTRACT_KINDS[kind];
  if (!spec || spec.jobType !== 'film_job') return { error: 'ชนิดสัญญาไม่ถูกต้อง' };

  const signed = await prisma.jobContract.findFirst({ where: { jobType: 'film_job', jobId: job.id, kind, status: 'signed' } });
  if (signed) return { error: `${spec.short}ของงานนี้เซ็นแล้ว — ถ้าต้องออกใหม่ ให้ยกเลิกฉบับที่เซ็นก่อน` };
  if (kind === 'film_installer' && !job.installerName) return { error: 'กรุณาระบุชื่อช่างในใบงานก่อนออกสัญญา' };
  if (kind === 'film_handover' && job.status === 'cancelled') return { error: 'งานนี้ถูกยกเลิกแล้ว' };

  const [company, template] = await Promise.all([
    prisma.company.findUnique({ where: { id: job.companyId }, select: { name: true, legalName: true, phone: true } }),
    templateFor(job.companyId, kind),
  ]);
  const token = generateOpaqueToken(24);

  const contract = await prisma.$transaction(async (tx) => {
    await tx.jobContract.updateMany({
      where: { jobType: 'film_job', jobId: job.id, kind, status: 'pending' },
      data: { status: 'void', tokenHash: null },
    });
    return tx.jobContract.create({
      data: {
        companyId: job.companyId,
        kind,
        jobType: 'film_job',
        jobId: job.id,
        title: template.title,
        body: template.body,
        vars: filmJobVars(job, company),
        signerRole: spec.signerRole,
        signerName: spec.signerRole === 'installer' ? job.installerName : job.contactPerson || job.customerName,
        signerPhone: spec.signerRole === 'installer' ? job.installerPhone : job.customerPhone,
        tokenHash: sha256(token),
        tokenExpiresAt: new Date(Date.now() + CONTRACT_LINK_DAYS * 86_400_000),
        createdById: userId,
      },
    });
  });
  return { contract, token };
}

/** ลิงก์ใหม่ให้ฉบับที่รอเซ็น (ลิงก์เดิมใช้ไม่ได้ทันที) */
export async function refreshContractLink(contractId) {
  const token = generateOpaqueToken(24);
  const contract = await prisma.jobContract.update({
    where: { id: contractId },
    data: { tokenHash: sha256(token), tokenExpiresAt: new Date(Date.now() + CONTRACT_LINK_DAYS * 86_400_000) },
  });
  return { contract, token };
}

/** ตรวจชื่อ + ลายเซ็นที่ส่งมา — สตริง = ข้อความผิดพลาด */
export function validateSignature(body) {
  const name = String(body?.signerName ?? '').trim();
  if (name.length < 2) return 'กรุณากรอกชื่อ-นามสกุลผู้เซ็น';
  const signature = String(body?.signature ?? '');
  if (!signature.startsWith('data:image/')) return 'กรุณาเซ็นชื่อในกรอบก่อนกดยืนยัน';
  if (signature.length > MAX_SIGNATURE_CHARS) return 'ไฟล์ลายเซ็นใหญ่เกินไป';
  return { name: name.slice(0, 150), signature, note: String(body?.signerNote ?? '').trim().slice(0, 2000) || null };
}

/**
 * บันทึกการเซ็น + ผลต่อเนื่อง
 *
 * ใบส่งมอบงานที่ลูกค้าเซ็น = ลูกค้าตรวจรับงานแล้ว — งานที่ยังไม่ปิดถูกปิดให้ตามวันเซ็น
 * วันหมดประกันจึงตรงกับที่พิมพ์อยู่บนใบส่งมอบที่ลูกค้าถือ
 */
export async function signContract(contract, { name, signature, note, via, ip, userAgent, witnessedById = null }) {
  const signedAt = new Date();
  return prisma.$transaction(async (tx) => {
    const fresh = await tx.jobContract.findUnique({ where: { id: contract.id } });
    if (!fresh || fresh.status !== 'pending') return { error: 'สัญญาฉบับนี้เซ็นไปแล้วหรือถูกยกเลิก' };

    const updated = await tx.jobContract.update({
      where: { id: contract.id },
      data: {
        status: 'signed',
        signerName: name,
        signature,
        signerNote: note,
        signedAt,
        signedVia: via,
        signedIp: ip ?? null,
        signedUserAgent: userAgent ? String(userAgent).slice(0, 255) : null,
        witnessedById,
        // ลิงก์ยังเปิดดูฉบับที่เซ็นแล้วได้ (ลูกค้าเก็บไว้เป็นหลักฐาน) จนหมดอายุ
      },
    });

    let completedJob = false;
    if (contract.kind === 'film_handover') {
      const job = await tx.filmJob.findUnique({ where: { id: contract.jobId } });
      if (job && ['scheduled', 'in_progress'].includes(job.status)) {
        await tx.filmJob.update({
          where: { id: job.id },
          data: {
            status: 'completed',
            startedAt: job.startedAt ?? job.scheduledAt,
            completedAt: signedAt,
            warrantyUntil: new Date(warrantyUntilOf(signedAt, job.warrantyYears)),
            completionNote: job.completionNote ?? `ลูกค้าเซ็นใบส่งมอบงาน (${name})`,
          },
        });
        completedJob = true;
      }
    }
    return { contract: updated, completedJob };
  });
}

/** ฉบับที่ลิงก์นี้ชี้ไป — ลิงก์ผิด/หมดอายุ/ถูกยกเลิก = null (ไม่บอกว่ามีสัญญาอยู่จริงไหม) */
export async function contractByToken(token) {
  if (!token || String(token).length < 16) return null;
  const c = await prisma.jobContract.findUnique({ where: { tokenHash: sha256(String(token)) } });
  if (!c || c.status === 'void') return null;
  if (c.tokenExpiresAt && c.tokenExpiresAt < new Date()) return null;
  return c;
}

/**
 * กรรมการลงนามฝั่งบริษัท — ลงได้หลังอีกฝ่ายเซ็นแล้วเท่านั้น และลงได้ครั้งเดียว
 * สัญญาเซลฟรีแลนซ์: ลงนามครบสองฝ่าย = เปิดใช้งานเซลคนนั้น
 */
export async function countersignContract(contract, { name, title, signature, userId }, db = prisma) {
  const run = async (tx) => {
    const fresh = await tx.jobContract.findUnique({ where: { id: contract.id } });
    if (!fresh || fresh.status !== 'signed') return { error: 'ลงนามได้เฉพาะสัญญาที่อีกฝ่ายเซ็นแล้ว' };
    if (fresh.counterSignedAt) return { error: 'สัญญานี้กรรมการลงนามไปแล้ว' };

    const updated = await tx.jobContract.update({
      where: { id: contract.id },
      data: {
        counterSignerName: name,
        counterSignerTitle: title || null,
        counterSignature: signature,
        counterSignedAt: new Date(),
        counterSignedById: userId,
      },
    });
    let activated = false;
    if (fresh.kind === 'sales_freelance' && fresh.jobType === 'sales_agent') {
      const res = await tx.salesAgent.updateMany({ where: { id: fresh.jobId, isActive: false }, data: { isActive: true } });
      activated = res.count > 0;
    }
    return { contract: updated, activated };
  };
  // เรียกจากในทรานแซกชันอื่นได้ (ลงทะเบียนเซลแล้วลงนามอัตโนมัติในรอบเดียว)
  return db === prisma ? prisma.$transaction(run) : run(db);
}

/**
 * ลายเซ็นผู้มีอำนาจลงนามที่ตั้งไว้ในข้อมูลบริษัท (ตัวเดียวกับที่ใช้บนเอกสารขาย)
 * แปลงเป็น data URL เก็บลงสัญญา — สัญญาสมบูรณ์ในตัว ไม่พึ่งไฟล์ที่อาจถูกเปลี่ยนทีหลัง
 * ไม่มีลายเซ็นในระบบ = null
 */
export async function companySignature(companyId) {
  const c = await prisma.company.findUnique({
    where: { id: companyId },
    select: { signatureKey: true, authorizedSigner: true, signerPosition: true, name: true },
  });
  if (!c?.signatureKey) return null;
  const signature = await inlineImage(c.signatureKey);
  if (!signature) return null;
  return {
    name: c.authorizedSigner || `ผู้มีอำนาจลงนาม ${c.name}`,
    title: c.signerPosition || 'กรรมการผู้มีอำนาจลงนาม',
    signature,
  };
}
