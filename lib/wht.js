/**
 * 50 ทวิ ฝั่งเซิร์ฟเวอร์ — เติมข้อมูลจากที่มา · ออกเลข · บันทึก · เตรียมลายเซ็น/ตรา
 *
 * ที่มาที่รองรับ:
 *   commission     ค่าคอมเซลภายนอกที่บันทึกจ่ายแล้ว — ค่านายหน้า 40(2) (บุคคล ภ.ง.ด.3)
 *   expense        ใบเบิกที่หัก ณ ที่จ่าย — ค่าบริการ/ค่าจ้างทำของ (ข้อ 5)
 *   advance_item   รายการในเงินทดรองที่หัก ณ ที่จ่าย
 *   sales_document ร่างให้ลูกค้า (ลูกค้าหักภาษีเรา) — ไม่มีเลขของเรา ลูกค้าลงนามเอง
 *   manual         ออกเอง
 *
 * ทุกที่มาคืนข้อมูลตั้งต้นให้ฟอร์มบนหน้าจอแก้ได้ก่อนออก — ที่อยู่/เลขภาษีของผู้รับเงิน
 * มักไม่ได้อยู่ในระบบครบ ผู้ออกต้องตรวจเอง ระบบบันทึกตามที่ยืนยันแล้ว (snapshot)
 */

import { prisma } from './db.js';
import { buildIssuerSnapshot } from './tax.js';
import { inlineImage } from './storage.js';
import { splitWithholding } from './expense.js';
import { normaliseWhtLines, suggestForm, thaiShortDate, WHT_CONDITIONS, WHT_FORMS } from './wht-certificate.js';

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

/** ผู้จ่าย/ผู้รับที่เป็นบริษัทในระบบ — ชื่อนิติบุคคล + เลขภาษี + ที่อยู่หัวเอกสาร */
async function companyParty(companyId) {
  const c = await prisma.company.findUnique({ where: { id: companyId } });
  const snap = buildIssuerSnapshot(c);
  return { name: snap?.name ?? '', taxId: snap?.taxId ?? '', address: snap?.address ?? '' };
}

/** ข้อมูลตั้งต้นของฟอร์มจากที่มา — คืน { error } เมื่อที่มาใช้ไม่ได้ */
export async function whtPrefill({ source, id, ids, agentId }) {
  if (source === 'commission') {
    const rows = await prisma.salesCommission.findMany({
      where: { id: { in: (ids ?? []).map(String) }, agentId, paidAt: { not: null }, payslipId: null },
      include: { agent: true, document: { select: { docNumber: true } } },
      orderBy: { paidAt: 'asc' },
    });
    if (!rows.length) return { error: 'ไม่พบรายการค่าคอมที่บันทึกจ่ายแล้ว' };
    if (rows.some((r) => r.whtCertificateId)) return { error: 'บางรายการออก 50 ทวิ ไปแล้ว — ยกเลิกใบเดิมก่อนถ้าต้องออกใหม่' };
    const agent = rows[0].agent;
    const paidAt = rows[rows.length - 1].paidAt;
    return {
      direction: 'issued',
      companyId: agent.companyId,
      payer: await companyParty(agent.companyId),
      payee: { name: agent.name, taxId: agent.taxId ?? '', address: agent.address ?? '' },
      formType: 'pnd3',
      lines: [
        {
          category: '40(2)',
          note: '',
          payDate: thaiShortDate(paidAt),
          amount: r2(rows.reduce((s, r) => s + Number(r.amount), 0)),
          tax: r2(rows.reduce((s, r) => s + Number(r.withholdingAmount), 0)),
        },
      ],
      issueDate: new Date(new Date(paidAt).getTime() + 7 * 3600_000).toISOString().slice(0, 10),
      sourceType: 'commission',
      sourceIds: rows.map((r) => r.id),
      memo: `ค่าคอม ${rows.map((r) => r.document.docNumber).join(', ')}`,
    };
  }

  if (source === 'expense') {
    const e = await prisma.expenseClaim.findUnique({ where: { id: String(id) } });
    if (!e) return { error: 'ไม่พบใบเบิกนี้' };
    const w = splitWithholding(e);
    if (!(w.wht > 0)) return { error: 'ใบเบิกนี้ไม่ได้หักภาษี ณ ที่จ่าย' };
    return {
      direction: 'issued',
      companyId: e.companyId,
      payer: await companyParty(e.companyId),
      payee: { name: e.title, taxId: e.payeeCitizenId ?? '', address: '' },
      formType: suggestForm(e.payeeIsIndividual),
      lines: [{ category: '5', note: '', payDate: thaiShortDate(e.claimDate), amount: w.gross, tax: w.wht }],
      issueDate: today(),
      sourceType: 'expense',
      sourceIds: [e.id],
      memo: `ใบเบิก ${e.claimNo} · ${e.title}`,
    };
  }

  if (source === 'advance_item') {
    const it = await prisma.cashAdvanceItem.findUnique({ where: { id: String(id) }, include: { advance: { select: { companyId: true, requestNo: true } } } });
    if (!it) return { error: 'ไม่พบรายการนี้' };
    const w = splitWithholding(it);
    if (!(w.wht > 0)) return { error: 'รายการนี้ไม่ได้หักภาษี ณ ที่จ่าย' };
    return {
      direction: 'issued',
      companyId: it.advance.companyId,
      payer: await companyParty(it.advance.companyId),
      payee: { name: it.vendorName || it.title, taxId: it.payeeCitizenId ?? '', address: '' },
      formType: suggestForm(it.payeeIsIndividual),
      lines: [{ category: '5', note: '', payDate: thaiShortDate(it.spentDate), amount: w.gross, tax: w.wht }],
      issueDate: today(),
      sourceType: 'advance_item',
      sourceIds: [it.id],
      memo: `เงินทดรอง ${it.advance.requestNo ?? ''} · ${it.title}`,
    };
  }

  if (source === 'sales_document') {
    const d = await prisma.salesDocument.findUnique({ where: { id: String(id) } });
    if (!d || d.deletedAt) return { error: 'ไม่พบเอกสารนี้' };
    const base = r2(Number(d.grandTotal) - Number(d.vatAmount));
    const issuer = d.issuerSnapshot ?? (await companyParty(d.companyId));
    const juristic = /บริษัท|ห้างหุ้นส่วน|หจก|บจก|มูลนิธิ|สมาคม|จำกัด/.test(d.customerName ?? '');
    return {
      direction: 'customer_draft',
      companyId: d.companyId,
      payer: { name: d.customerName, taxId: d.customerTaxId ?? '', address: d.customerAddress ?? '' },
      payee: { name: issuer.name ?? '', taxId: issuer.taxId ?? '', address: issuer.address ?? '' },
      // ลูกค้าหักเรา (บริษัท) → ลูกค้ายื่น ภ.ง.ด.53
      formType: 'pnd53',
      lines: [
        {
          category: '5',
          note: '',
          payDate: thaiShortDate(d.paidAt ?? d.issueDate),
          amount: base,
          tax: Number(d.withholdingAmount) > 0 ? Number(d.withholdingAmount) : r2((base * Number(d.withholdingRate ?? 3)) / 100),
        },
      ],
      issueDate: today(),
      sourceType: 'sales_document',
      sourceIds: [d.id],
      memo: `ร่างให้ลูกค้า · ${d.docNumber}${juristic ? '' : ' (ลูกค้าเป็นบุคคลธรรมดา ปกติไม่ต้องหัก ณ ที่จ่าย)'}`,
    };
  }

  if (source === 'manual') {
    return {
      direction: 'issued',
      companyId: id,
      payer: await companyParty(id),
      payee: { name: '', taxId: '', address: '' },
      formType: 'pnd53',
      lines: [{ category: '5', note: '', payDate: thaiShortDate(today()), amount: '', tax: '' }],
      issueDate: today(),
      sourceType: 'manual',
      sourceIds: [],
      memo: '',
    };
  }
  return { error: 'ที่มาไม่ถูกต้อง' };
}

const text = (v, max) => String(v ?? '').trim().slice(0, max);
const digits13 = (v) => {
  const d = String(v ?? '').replace(/\D/g, '');
  return d ? d.slice(0, 13) : null;
};

/** ตรวจข้อมูลจากฟอร์ม — สตริง = ข้อความผิดพลาด */
export function validateWhtInput(body) {
  const payerName = text(body?.payer?.name, 255);
  const payeeName = text(body?.payee?.name, 255);
  if (!payerName) return 'กรุณากรอกชื่อผู้มีหน้าที่หักภาษี';
  if (!payeeName) return 'กรุณากรอกชื่อผู้ถูกหักภาษี';
  const payerTaxId = digits13(body?.payer?.taxId);
  const payeeTaxId = digits13(body?.payee?.taxId);
  if (payerTaxId && payerTaxId.length !== 13) return 'เลขประจำตัวผู้เสียภาษีของผู้หักต้องมี 13 หลัก';
  if (payeeTaxId && payeeTaxId.length !== 13) return 'เลขประจำตัวผู้เสียภาษีของผู้ถูกหักต้องมี 13 หลัก';
  if (!payeeTaxId) return 'กรุณากรอกเลขประจำตัวผู้เสียภาษี 13 หลักของผู้ถูกหัก (ใช้ยื่น ภ.ง.ด.)';
  if (!WHT_FORMS[body?.formType]) return 'กรุณาเลือกแบบ ภ.ง.ด.';
  if (!WHT_CONDITIONS[body?.payCondition ?? 'withhold']) return 'เงื่อนไขการจ่ายไม่ถูกต้อง';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body?.issueDate ?? ''))) return 'วันที่ออกหนังสือรับรองไม่ถูกต้อง';
  const lines = normaliseWhtLines(body?.lines);
  if (typeof lines === 'string') return lines;
  const formSeq = body?.formSeq === '' || body?.formSeq == null ? null : Number(body.formSeq);
  if (formSeq != null && (!Number.isInteger(formSeq) || formSeq < 1 || formSeq > 100000)) return 'ลำดับที่ในแบบไม่ถูกต้อง';
  return {
    payerName,
    payerTaxId,
    payerAddress: text(body?.payer?.address, 1000) || null,
    payeeName,
    payeeTaxId,
    payeeAddress: text(body?.payee?.address, 1000) || null,
    formType: body.formType,
    formSeq,
    ...lines,
    payCondition: body?.payCondition ?? 'withhold',
    payConditionNote: text(body?.payConditionNote, 100) || null,
    issueDate: new Date(`${body.issueDate}T00:00:00Z`),
  };
}

/**
 * บันทึก 50 ทวิ — ใบที่บริษัทเป็นผู้หักได้เล่มที่ = ปี พ.ศ. · เลขที่ = ลำดับถัดไปของปีนั้น
 * ออกเลขในทรานแซกชันเดียวกับที่บันทึก (unique companyId+bookNo+runNo กันเลขซ้ำ)
 */
export async function createWhtCertificate({ companyId, direction, data, sourceType, sourceIds, userId }) {
  return prisma.$transaction(async (tx) => {
    let bookNo = null;
    let runNo = null;
    if (direction === 'issued') {
      bookNo = String(data.issueDate.getUTCFullYear() + 543);
      const last = await tx.whtCertificate.findFirst({
        where: { companyId, bookNo },
        orderBy: { runNo: 'desc' },
        select: { runNo: true },
      });
      runNo = (last?.runNo ?? 0) + 1;
    }
    const cert = await tx.whtCertificate.create({
      data: {
        ...data,
        companyId,
        direction,
        bookNo,
        runNo,
        sourceType,
        sourceId: sourceIds?.[0] ?? null,
        sourceIds: sourceIds?.length ? sourceIds : undefined,
        createdById: userId,
      },
    });
    if (sourceType === 'commission' && sourceIds?.length) {
      const res = await tx.salesCommission.updateMany({
        where: { id: { in: sourceIds }, whtCertificateId: null },
        data: { whtCertificateId: cert.id },
      });
      if (res.count !== sourceIds.length) throw new Error('บางรายการค่าคอมออก 50 ทวิ ไปแล้ว');
    }
    return cert;
  });
}

/** ลายเซ็นผู้มีอำนาจ + ตราบริษัท (เฉพาะใบที่บริษัทเป็นผู้หัก) */
export async function whtAssets(cert) {
  if (cert.direction !== 'issued') return {};
  const c = await prisma.company.findUnique({ where: { id: cert.companyId }, select: { signatureKey: true, stampKey: true } });
  const [signature, stamp] = await Promise.all([inlineImage(c?.signatureKey), inlineImage(c?.stampKey)]);
  return { signature, stamp };
}
