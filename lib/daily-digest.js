/**
 * สรุปสิ่งที่ต้องตามวันนี้ — งานประจำวันที่ระบบทำแทนคน
 *
 * ระบบรู้ทุกอย่างในนี้อยู่แล้ว แต่เดิมต้องรอให้คนเปิดหน้าไปเห็นเอง:
 * เงินทดรองที่เลยกำหนดเคลียร์ · ใบเสนอราคาที่ใกล้หมดอายุ · ลูกหนี้ที่เลยกำหนดชำระ ·
 * วัตถุดิบที่ใกล้หมดอายุ · รถที่ถึงระยะเข้าศูนย์ · ใบที่ค้างอนุมัติมานาน ·
 * ใบขอซื้อที่ใกล้หรือเลยกำหนดจ่ายเงินแต่ยังไม่ได้จ่าย ·
 * เจ้าหนี้ (ใบรับสินค้าซื้อเชื่อ) ที่ถึงรอบชำระ — ล่วงหน้า 7 / 5 / 3 วัน วันครบกำหนด และเลยกำหนด
 *
 * หลักที่ยึด:
 *   1. **เงียบเมื่อไม่มีอะไร** — วันที่ทุกอย่างเรียบร้อยจะไม่ส่งข้อความเลย
 *      การแจ้งเตือนที่มาทุกวันไม่ว่าจะมีเรื่องหรือไม่ คือการแจ้งเตือนที่คนเลิกอ่าน
 *   2. **นับจริงเสมอ** — ทุกตัวเลขมาจากฐานข้อมูล ณ เวลาที่รัน ไม่มีค่าที่คำนวณ
 *      ไว้ล่วงหน้าแล้วอาจค้าง
 *   3. **แยกตามบริษัท** — แต่ละบริษัทได้เฉพาะเรื่องของตัวเอง ส่งเข้ากลุ่ม LINE
 *      ที่ผูกไว้กับเหตุการณ์ daily_digest ของบริษัทนั้น
 */

import { prisma } from './db';
import { notify } from './notify';
import { dailyDigestFlex } from './flex';
import { PURCHASE_DUE_WARN_DAYS, PURCHASE_UNPAID_STATUSES } from './purchase';

/** ใบที่ค้างอนุมัตินานกว่านี้ถือว่า "ค้าง" ควรทัก */
export const STALE_APPROVAL_DAYS = 3;
/** เตือนล่วงหน้าก่อนใบเสนอราคาหมดอายุ */
export const QUOTATION_WARN_DAYS = 3;
/** เตือนล่วงหน้าก่อนวัตถุดิบหมดอายุ (ถ้าวัตถุดิบไม่ได้ตั้งค่าไว้เอง) */
export const MATERIAL_WARN_DAYS = 5;
/** เหลือระยะน้อยกว่านี้ถือว่าใกล้ถึงกำหนดเข้าศูนย์ */
export const SERVICE_WARN_KM = 1000;
/** เตือนเจ้าหนี้ล่วงหน้ากี่วัน — เตือนเฉพาะวันที่ตรงพอดี ไม่ใช่ทุกวันในช่วง จะได้ไม่ซ้ำจนคนเลิกอ่าน */
export const PAYABLE_REMIND_DAYS = [7, 5, 3, 0];

const daysAgo = (n, from = new Date()) => new Date(from.getTime() - n * 86_400_000);
const daysAhead = (n, from = new Date()) => new Date(from.getTime() + n * 86_400_000);
const startOfDay = (d) => new Date(new Date(d).toISOString().slice(0, 10) + 'T00:00:00.000Z');

/**
 * รวบรวมสิ่งที่ต้องตามของบริษัทเดียว
 *
 * @param {string} companyId
 * @param {{now?: Date}} options
 * @returns {Promise<{sections: Array, total: number}>}
 */
export async function collectDigest(companyId, { now = new Date() } = {}) {
  const today = startOfDay(now);

  const [advances, quotations, receivables, lots, cars, approvals, purchaseDue, payables] = await Promise.all([
    // ---- เงินทดรองที่เลยกำหนดเคลียร์ ----
    prisma.cashAdvance.findMany({
      where: { companyId, status: 'advance_paid', clearingDueAt: { lt: today } },
      select: {
        requestNo: true,
        requestedAmount: true,
        clearingDueAt: true,
        requester: { select: { firstName: true, lastName: true, nickname: true } },
      },
      orderBy: { clearingDueAt: 'asc' },
      take: 20,
    }),

    // ---- ใบเสนอราคาที่ใกล้หมดอายุหรือเลยแล้ว (ยังไม่ตอบรับ) ----
    prisma.salesDocument.findMany({
      where: {
        companyId,
        docType: 'quotation',
        deletedAt: null,
        status: { in: ['sent', 'draft'] },
        validUntil: { not: null, lte: daysAhead(QUOTATION_WARN_DAYS, today) },
      },
      select: { docNumber: true, customerName: true, grandTotal: true, validUntil: true },
      orderBy: { validUntil: 'asc' },
      take: 20,
    }),

    // ---- ลูกหนี้ที่เลยกำหนดชำระ ----
    prisma.salesDocument.findMany({
      where: {
        companyId,
        deletedAt: null,
        docType: { in: ['invoice', 'tax_invoice'] },
        status: { in: ['sent', 'partial'] },
        dueDate: { not: null, lt: today },
      },
      select: { docNumber: true, customerName: true, grandTotal: true, paidAmount: true, dueDate: true },
      orderBy: { dueDate: 'asc' },
      take: 20,
    }),

    // ---- วัตถุดิบที่ใกล้หมดอายุ ----
    prisma.ctrInventoryLot.findMany({
      where: {
        companyId,
        status: 'active',
        deletedAt: null,
        remainingQuantity: { gt: 0 },
        expiryDate: { not: null, lte: daysAhead(MATERIAL_WARN_DAYS, today) },
      },
      select: {
        lotNumber: true,
        expiryDate: true,
        remainingQuantity: true,
        material: { select: { name: true, baseUnit: true, expiryAlertDays: true } },
      },
      orderBy: { expiryDate: 'asc' },
      take: 20,
    }),

    // ---- รถที่ถึงระยะเข้าศูนย์ ----
    prisma.vanCar.findMany({
      where: { companyId, isActive: true },
      select: {
        carName: true,
        currentMileage: true,
        serviceIntervalKm: true,
        maintenance: {
          where: { isCancelled: false },
          select: { mileageAtService: true, date: true },
          orderBy: { mileageAtService: 'desc' },
          take: 1,
        },
      },
    }),

    // ---- ใบที่ค้างอนุมัติเกินกำหนด ----
    Promise.all([
      prisma.leaveRequest.count({
        where: { companyId, status: 'pending', createdAt: { lt: daysAgo(STALE_APPROVAL_DAYS, now) } },
      }),
      prisma.expenseClaim.count({
        where: { companyId, status: 'pending', createdAt: { lt: daysAgo(STALE_APPROVAL_DAYS, now) } },
      }),
      prisma.purchaseRequest.count({
        where: { companyId, status: 'pending', deletedAt: null, createdAt: { lt: daysAgo(STALE_APPROVAL_DAYS, now) } },
      }),
      prisma.overtimeRequest.count({
        where: { companyId, status: 'pending', createdAt: { lt: daysAgo(STALE_APPROVAL_DAYS, now) } },
      }),
    ]),

    // ---- ใบขอซื้อที่ใกล้/เลยกำหนดจ่ายเงิน และยังไม่ได้จ่าย (ยังไม่ถึงขั้นสั่งซื้อพร้อมสลิป) ----
    prisma.purchaseRequest.findMany({
      where: {
        companyId,
        deletedAt: null,
        status: { in: PURCHASE_UNPAID_STATUSES },
        paymentDueDate: { lte: daysAhead(PURCHASE_DUE_WARN_DAYS, today) },
      },
      select: { prNumber: true, title: true, status: true, paymentDueDate: true, totalAmount: true, suggestedSupplier: true },
      orderBy: { paymentDueDate: 'asc' },
      take: 20,
    }),

    // ---- เจ้าหนี้ถึงรอบชำระ: ครบกำหนดอีก 7/5/3 วันพอดี วันนี้ หรือเลยกำหนดแล้ว (ยังค้างจ่าย) ----
    prisma.purchaseDocument.findMany({
      where: {
        companyId,
        status: { in: ['received', 'partial'] },
        OR: [
          { dueDate: { in: PAYABLE_REMIND_DAYS.map((n) => daysAhead(n, today)) } },
          { dueDate: { lt: today } },
        ],
      },
      select: { docNumber: true, supplierName: true, dueDate: true, grandTotal: true, paidAmount: true, payToAccount: true },
      orderBy: { dueDate: 'asc' },
      take: 30,
    }),
  ]);

  const overdueDays = (date) => Math.max(0, Math.round((today - startOfDay(date)) / 86_400_000));

  const sections = [];

  if (advances.length) {
    sections.push({
      key: 'advance',
      title: 'เงินทดรองที่เลยกำหนดเคลียร์',
      tone: 'danger',
      items: advances.map((a) => ({
        label: `${a.requestNo} · ${a.requester?.nickname || `${a.requester?.firstName ?? ''} ${a.requester?.lastName ?? ''}`.trim()}`,
        detail: `เลยมา ${overdueDays(a.clearingDueAt)} วัน`,
        amount: Number(a.requestedAmount),
      })),
    });
  }

  if (quotations.length) {
    sections.push({
      key: 'quotation',
      title: 'ใบเสนอราคาที่ใกล้หมดอายุ',
      tone: 'warn',
      items: quotations.map((q) => {
        const left = Math.round((startOfDay(q.validUntil) - today) / 86_400_000);
        return {
          label: `${q.docNumber} · ${q.customerName}`,
          detail: left < 0 ? `เลยวันยืนราคามา ${Math.abs(left)} วัน` : left === 0 ? 'หมดอายุวันนี้' : `เหลือ ${left} วัน`,
          amount: Number(q.grandTotal),
        };
      }),
    });
  }

  if (receivables.length) {
    sections.push({
      key: 'receivable',
      title: 'ลูกหนี้ที่เลยกำหนดชำระ',
      tone: 'danger',
      items: receivables.map((r) => ({
        label: `${r.docNumber} · ${r.customerName}`,
        detail: `เลยมา ${overdueDays(r.dueDate)} วัน`,
        amount: Number(r.grandTotal) - Number(r.paidAmount),
      })),
    });
  }

  if (lots.length) {
    sections.push({
      key: 'material',
      title: 'วัตถุดิบใกล้หมดอายุ',
      tone: 'warn',
      items: lots.map((l) => {
        const left = Math.round((startOfDay(l.expiryDate) - today) / 86_400_000);
        return {
          label: `${l.material?.name ?? l.lotNumber}`,
          detail:
            left < 0
              ? `หมดอายุแล้ว ${Math.abs(left)} วัน`
              : `เหลือ ${left} วัน · คงเหลือ ${Number(l.remainingQuantity)} ${l.material?.baseUnit ?? ''}`.trim(),
        };
      }),
    });
  }

  const dueCars = cars
    .map((car) => {
      const last = car.maintenance[0]?.mileageAtService ?? 0;
      const nextAt = last + (car.serviceIntervalKm || 10_000);
      const left = nextAt - (car.currentMileage ?? 0);
      return { car, nextAt, left };
    })
    .filter((c) => c.left <= SERVICE_WARN_KM);

  if (dueCars.length) {
    sections.push({
      key: 'maintenance',
      title: 'รถที่ถึงระยะเข้าศูนย์',
      tone: 'warn',
      items: dueCars.map(({ car, nextAt, left }) => ({
        label: car.carName,
        detail:
          left <= 0
            ? `เลยระยะมา ${Math.abs(left).toLocaleString('th-TH')} กม.`
            : `อีก ${left.toLocaleString('th-TH')} กม. (ครบที่ ${nextAt.toLocaleString('th-TH')})`,
      })),
    });
  }

  if (purchaseDue.length) {
    sections.push({
      key: 'purchase_due',
      title: 'ใบขอซื้อที่ถึงกำหนดจ่ายเงิน',
      tone: purchaseDue.some((p) => startOfDay(p.paymentDueDate) <= today) ? 'danger' : 'warn',
      items: purchaseDue.map((p) => {
        const left = Math.round((startOfDay(p.paymentDueDate) - today) / 86_400_000);
        const when = left < 0 ? `เลยกำหนด ${Math.abs(left)} วัน` : left === 0 ? 'ครบกำหนดวันนี้' : `อีก ${left} วัน`;
        return {
          label: `${p.prNumber} · ${p.suggestedSupplier || p.title}`,
          detail: `${when}${p.status === 'pending' ? ' · ยังไม่อนุมัติ' : ''}`,
          amount: Number(p.totalAmount),
        };
      }),
    });
  }

  const owedPayables = payables.filter((p) => Number(p.grandTotal) - Number(p.paidAmount) > 0);
  if (owedPayables.length) {
    sections.push({
      key: 'payable',
      title: 'เจ้าหนี้ถึงรอบชำระ',
      tone: owedPayables.some((p) => startOfDay(p.dueDate) <= today) ? 'danger' : 'warn',
      items: owedPayables.map((p) => {
        const left = Math.round((startOfDay(p.dueDate) - today) / 86_400_000);
        const when = left < 0 ? `เลยกำหนด ${Math.abs(left)} วัน` : left === 0 ? 'ครบกำหนดวันนี้' : `อีก ${left} วัน`;
        return {
          label: `${p.docNumber} · ${p.supplierName}`,
          detail: p.payToAccount ? `${when} · โอนเข้า ${p.payToAccount}` : when,
          amount: Number(p.grandTotal) - Number(p.paidAmount),
        };
      }),
    });
  }

  const [leave, expense, purchase, overtime] = approvals;
  const stale = leave + expense + purchase + overtime;
  if (stale > 0) {
    sections.push({
      key: 'approval',
      title: `ค้างอนุมัติเกิน ${STALE_APPROVAL_DAYS} วัน`,
      tone: 'warn',
      items: [
        leave ? { label: 'ใบลา', detail: `${leave} ใบ` } : null,
        expense ? { label: 'เบิกจ่าย', detail: `${expense} ใบ` } : null,
        purchase ? { label: 'ใบขอซื้อ', detail: `${purchase} ใบ` } : null,
        overtime ? { label: 'ใบ OT', detail: `${overtime} ใบ` } : null,
      ].filter(Boolean),
    });
  }

  return {
    sections,
    total: sections.reduce((sum, s) => sum + s.items.length, 0),
  };
}

/**
 * รันสรุปประจำวันให้ทุกบริษัทที่เปิดใช้งาน
 *
 * @param {{dryRun?: boolean, companyId?: string, now?: Date}} options
 */
export async function runDailyDigest({ dryRun = false, companyId = null, now = new Date() } = {}) {
  const companies = await prisma.company.findMany({
    where: { isActive: true, ...(companyId ? { id: companyId } : {}) },
    select: { id: true, code: true, name: true },
    orderBy: { code: 'asc' },
  });

  const results = [];

  for (const company of companies) {
    const digest = await collectDigest(company.id, { now });

    // เงียบเมื่อไม่มีอะไรต้องตาม — ดูเหตุผลที่หัวไฟล์
    if (digest.total === 0) {
      results.push({ company: company.code, total: 0, sent: false });
      continue;
    }

    if (!dryRun) {
      await notify(
        'daily_digest',
        company.id,
        dailyDigestFlex({ companyName: company.name, sections: digest.sections, total: digest.total })
      );
    }

    results.push({
      company: company.code,
      total: digest.total,
      sent: !dryRun,
      sections: digest.sections.map((s) => ({ key: s.key, count: s.items.length })),
    });
  }

  return { companies: results, ranAt: now.toISOString() };
}
