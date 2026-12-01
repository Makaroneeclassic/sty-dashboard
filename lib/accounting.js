/**
 * ห้องผู้ตรวจบัญชี — ชั้นข้อมูลของหน้า /accounting และไฟล์ ZIP
 *
 * หน้าจอ (สรุป · ตรวจความครบ) กับไฟล์ที่ดาวน์โหลดไปอ่านจาก loadAccounting()
 * ชุดเดียวกัน — ตัวเลขบนจอกับในไฟล์ต้องตรงกันเสมอ ไม่งั้นผู้ตรวจจะถามว่าอันไหนถูก
 *
 * เกณฑ์วันที่ของแต่ละหมวด — วันที่บนตัวเอกสาร ไม่ใช่วันที่เงินออก:
 *   เอกสารขาย      วันที่ออกเอกสาร (issueDate)
 *   เบิกจ่าย        วันที่ในบิล (claimDate) — ใบที่อนุมัติแล้วหรือจ่ายแล้ว
 *   เงินทดรอง      วันที่ใช้จ่ายของแต่ละรายการ (spentDate) + ใบที่โอนเงินในช่วง
 *   ใบขอซื้อ        วันที่ขอ (createdAt) — ใบที่อนุมัติ/สั่งซื้อ/รับของแล้ว
 *   เงินเดือน       วันที่จ่ายเงินเดือน (payDate) · ยังไม่มีวันจ่ายใช้รอบ "YYYY-MM"
 *   สเตทเม้นธนาคาร  เดือนของสเตทเม้น "YYYY-MM" ที่อยู่ในช่วง
 *
 * เดิมเบิกจ่ายนับตามวันจ่ายเงิน ผลคือบิล/ใบกำกับภาษีของเดือนกันยายนที่การเงินโอน
 * ต้นเดือนตุลาคมไม่อยู่ในชุดเดือนกันยายนเลย ทั้งที่ภาษีซื้อต้องยื่นตามเดือนในใบกำกับ
 * เงินเดือนก็เช่นกัน — รอบที่ตั้งชื่อเป็นเดือนถัดไปแต่จ่ายจริงในเดือนนี้ (ภ.ง.ด.1
 * ยื่นตามเดือนที่จ่าย) จึงใช้วันจ่ายเป็นหลัก
 */

import { prisma } from './db.js';
import { companyScope, crossCompany } from './session.js';
import { can } from './rbac.js';
import { applyCompanyView } from './company-filter.js';
import { EXPENSE_CATEGORY, EXPENSE_STATUS_LABEL, EVIDENCE_TYPES } from './expense.js';
import { ADVANCE_STATUS } from './advance.js';
import { PURCHASE_STATUS_LABEL, PURCHASE_SPENT_STATUSES, purchaseSpentDate } from './purchase.js';
import { SALES_DOC_TYPES, SALES_STATUS_LABEL } from './tax.js';
import { ACCOUNTING_CATEGORIES, BILLING_DOC_TYPES } from './accounting-shared.js';
import { accrualRevenue, customerDeposits } from './revenue.js';
import { costCenterLabel } from './cost-center.js';
import { WHT_CATEGORIES, WHT_DIRECTION, WHT_FORMS, WHT_SOURCES } from './wht-certificate.js';

const num = (v) => Number(v ?? 0);
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const sum = (rows, pick) => round2(rows.reduce((s, r) => s + num(pick(r)), 0));
const nameOf = (p) => (p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || p.nickname || '' : '');

/** ขอบเขตวันที่ของช่วง — คอลัมน์ @db.Date เทียบเป็น UTC เที่ยงคืน · timestamp เทียบตามเวลาไทย */
function bounds(range) {
  return {
    date: { gte: new Date(`${range.from}T00:00:00.000Z`), lte: new Date(`${range.to}T00:00:00.000Z`) },
    ts: {
      gte: new Date(`${range.from}T00:00:00.000+07:00`),
      lt: new Date(new Date(`${range.to}T00:00:00.000+07:00`).getTime() + 86_400_000),
    },
  };
}

/**
 * where ของหมวด ตามสิทธิ์ของโมดูลนั้น + บริษัทที่เลือกบนแถบบนสุด · ไม่มีสิทธิ์ = null
 *
 * ห้องผู้ตรวจบัญชีระดับ "ทุกบริษัท" (accounting.view = all) ขยายทุกหมวดในห้องนี้ให้เห็น
 * ทั้งเครือ — ตั้งสิทธิ์รายบุคคลตัวเดียวก็เห็นบัญชีของทุกบริษัท ไม่ต้องไล่ยกสิทธิ์ใบเบิก
 * ใบขาย ฯลฯ เป็นทุกบริษัททีละตัว (ซึ่งจะพ่วงการเห็นข้ามบริษัทในหน้าอื่นทั้งระบบไปด้วย)
 * หมวดยังต้องมีสิทธิ์ดูของหมวดนั้นอยู่ — เงินเดือนยังต้องมี payroll.view
 */
export async function scopeFor(session, permission) {
  if (!can(session, permission)) return null;
  if (crossCompany(session, 'accounting.view')) return applyCompanyView(session, 'accounting.view', {});
  return applyCompanyView(session, permission, companyScope(session, permission));
}

/** หมวดที่ผู้ใช้คนนี้เข้าถึงได้จริง */
export function allowedCategories(session) {
  return ACCOUNTING_CATEGORIES.filter((c) => can(session, c.permission));
}

/**
 * ดึงข้อมูลทุกหมวดที่ขอ (และมีสิทธิ์) ของช่วงนี้
 * @param {string[]} categories คีย์หมวด — หมวดที่ไม่ได้ขอคืน null
 */
export async function loadAccounting(session, range, categories) {
  const want = (k) => categories.includes(k);
  const b = bounds(range);
  const scope = {
    sales: await scopeFor(session, 'sales.view'),
    expenses: await scopeFor(session, 'expense.view'),
    advances: await scopeFor(session, 'advance.view'),
    purchase: await scopeFor(session, 'purchase.view'),
    payroll: await scopeFor(session, 'payroll.view'),
    statements: await scopeFor(session, 'accounting.view'),
    wht: await scopeFor(session, 'wht.view'),
  };
  const company = { select: { code: true, name: true } };
  const person = { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } };

  const [sales, expenses, advances, purchase, payroll, statements, wht] = await Promise.all([
    want('sales') && scope.sales
      ? prisma.salesDocument.findMany({
          where: {
            ...scope.sales,
            deletedAt: null,
            docType: { in: BILLING_DOC_TYPES },
            status: { not: 'draft' },
            issueDate: b.date,
          },
          select: {
            id: true,
            companyId: true,
            docNumber: true,
            docType: true,
            status: true,
            issueDate: true,
            customerName: true,
            customerTaxId: true,
            vatMode: true,
            vatBase: true,
            vatAmount: true,
            grandTotal: true,
            withholdingAmount: true,
            netPayable: true,
            paidAmount: true,
            paidAt: true,
            company,
            payments: {
              select: { kind: true, amount: true, paidAt: true, slipKey: true, slipName: true },
              orderBy: { paidAt: 'asc' },
            },
            whtCertificates: { select: { fileKey: true, fileName: true }, orderBy: { createdAt: 'asc' } },
            // ใบ 50 ทวิ อาจแนบไว้ที่ใบต้นทาง/ปลายทางของชุดเดียวกัน (ใบแจ้งหนี้ → ใบเสร็จ)
            convertedFrom: { select: { whtCertificates: { select: { id: true } } } },
            convertedTo: { select: { whtCertificates: { select: { id: true } } } },
          },
          orderBy: [{ issueDate: 'asc' }, { docNumber: 'asc' }],
          take: 10000,
        })
      : null,

    // สำเนาบัตรผู้รับเงินมาจากใบเบิกชุดเดียวกัน — ขอหมวดใดหมวดหนึ่งก็ต้องดึง
    (want('expenses') || want('payee_ids')) && scope.expenses
      ? prisma.expenseClaim.findMany({
          where: { ...scope.expenses, status: { in: ['approved', 'paid'] }, claimDate: b.date },
          select: {
            id: true,
            claimNo: true,
            claimDate: true,
            paidAt: true,
            title: true,
            category: true,
            amount: true,
            whtAmount: true,
            evidenceType: true,
            receiptKey: true,
            receiptName: true,
            payeeIsIndividual: true,
            payeeCitizenId: true,
            payeeIdCardKey: true,
            sourceAdvanceId: true,
            status: true,
            businessLine: true,
            company,
            employee: person,
            receipts: { select: { fileKey: true, fileName: true }, orderBy: { sortOrder: 'asc' } },
          },
          orderBy: [{ claimDate: 'asc' }, { claimNo: 'asc' }],
          take: 10000,
        })
      : null,

    (want('advances') || want('payee_ids')) && scope.advances
      ? prisma.cashAdvance.findMany({
          // ใบเดียวกันอาจอยู่สองเดือน: เดือนที่โอนเงิน และเดือนที่มีบิลการใช้จ่าย
          where: {
            ...scope.advances,
            paidAt: { not: null },
            status: { notIn: ['rejected', 'cancelled'] },
            OR: [{ paidAt: b.ts }, { items: { some: { spentDate: b.date } } }],
          },
          select: {
            id: true,
            requestNo: true,
            paidAt: true,
            status: true,
            requestedAmount: true,
            spentAmount: true,
            differenceAmount: true,
            paidSlipKey: true,
            settlementSlipKey: true,
            completedAt: true,
            businessLine: true,
            company,
            requester: person,
            items: {
              select: {
                id: true,
                title: true,
                category: true,
                evidenceType: true,
                amount: true,
                spentDate: true,
                vendorName: true,
                taxInvoiceNo: true,
                whtAmount: true,
                receiptKey: true,
                receiptName: true,
                payeeIdCardKey: true,
                receipts: { select: { fileKey: true, fileName: true }, orderBy: { sortOrder: 'asc' } },
              },
              orderBy: { spentDate: 'asc' },
            },
          },
          orderBy: [{ paidAt: 'asc' }, { requestNo: 'asc' }],
          take: 5000,
        })
      : null,

    want('purchase') && scope.purchase
      ? prisma.purchaseRequest.findMany({
          // ตามวันที่ขอ — ใบที่ขอเดือนนี้แต่โอนเงินเดือนหน้ายังเป็นเอกสารของเดือนนี้
          where: {
            ...scope.purchase,
            status: { in: ['approved', ...PURCHASE_SPENT_STATUSES] },
            createdAt: b.ts,
          },
          select: {
            id: true,
            prNumber: true,
            createdAt: true,
            approvedAt: true,
            orderedAt: true,
            paymentRef: true,
            receivedAt: true,
            title: true,
            status: true,
            vatAmount: true,
            totalAmount: true,
            attachmentKey: true,
            paymentSlipKey: true,
            paymentSlipName: true,
            receiptKey: true,
            receiptName: true,
            businessLine: true,
            company,
            requester: person,
          },
          orderBy: [{ createdAt: 'asc' }],
          take: 5000,
        })
      : null,

    want('payroll') && scope.payroll
      ? prisma.payrollPeriod.findMany({
          where: {
            ...scope.payroll,
            OR: [
              { payDate: b.date },
              { payDate: null, period: { gte: range.fromMonth, lte: range.toMonth } },
            ],
          },
          select: {
            id: true,
            period: true,
            status: true,
            payDate: true,
            payMethod: true,
            employeeCount: true,
            company,
            paymentSlips: { select: { fileKey: true, fileName: true }, orderBy: { sortOrder: 'asc' } },
            payslips: {
              select: {
                grossPay: true,
                socialSecurity: true,
                withholdingTax: true,
                deductionTotal: true,
                netPay: true,
              },
            },
          },
          orderBy: [{ period: 'asc' }],
        })
      : null,

    want('statements') && scope.statements
      ? prisma.bankStatement.findMany({
          where: { ...scope.statements, deletedAt: null, month: { gte: range.fromMonth, lte: range.toMonth } },
          select: { month: true, bankName: true, accountNo: true, fileKey: true, fileName: true, company },
          orderBy: [{ month: 'asc' }, { createdAt: 'asc' }],
        })
      : null,

    // 50 ทวิ นับตามวันที่ออกหนังสือรับรอง (วันที่บนฟอร์ม) — ใบที่ยกเลิกรวมด้วย ผู้ตรวจต้องเห็นเลขที่ครบ
    want('wht') && scope.wht
      ? prisma.whtCertificate.findMany({
          where: { ...scope.wht, issueDate: b.date },
          include: { company },
          orderBy: [{ direction: 'asc' }, { bookNo: 'asc' }, { runNo: 'asc' }, { createdAt: 'asc' }],
        })
      : null,
  ]);

  /**
   * เงินทดรอง: เก็บเฉพาะรายการที่ใช้จ่ายในช่วงนี้ไว้ที่ items (ทะเบียน ใบเสร็จ ยอดใช้จริง)
   * ยอดโอนนับเฉพาะใบที่โอนในช่วงนี้ — ใบที่โอนเดือนก่อนแต่มีบิลเดือนนี้จะไม่ถูกนับโอนซ้ำ
   * ตัว PDF ของใบยังแสดงทุกรายการ (โหลดจากฐานข้อมูลใหม่ตอนเรนเดอร์)
   */
  if (advances) {
    const inRange = (d) => d && d >= b.date.gte && d <= b.date.lte;
    for (const a of advances) {
      a.paidInRange = a.paidAt >= b.ts.gte && a.paidAt < b.ts.lt;
      // เลขรายการเดิมตามใบ — ชื่อไฟล์ "รายการ N" ต้องตรงกับลำดับใน PDF ของใบนั้น
      a.items = a.items.map((i, n) => ({ ...i, no: n + 1 })).filter((i) => inRange(i.spentDate));
    }
  }

  return { range, categories, sales, expenses, advances, purchase, payroll, statements, wht };
}

// -----------------------------------------------------------------------------
// สรุปบัญชี
// -----------------------------------------------------------------------------

/** ตัวเลขสรุปของทุกหมวดที่โหลดมา — ไม่ query เพิ่ม */
export function summarise(data) {
  const out = {};

  if (data.sales) {
    const active = data.sales.filter((d) => d.status !== 'cancelled');
    const cancelled = data.sales.filter((d) => d.status === 'cancelled');
    const byType = BILLING_DOC_TYPES.map((type) => {
      const rows = active.filter((d) => d.docType === type);
      return {
        type,
        label: SALES_DOC_TYPES[type]?.labelTh ?? type,
        count: rows.length,
        vatBase: sum(rows, (d) => d.vatBase),
        vatAmount: sum(rows, (d) => d.vatAmount),
        grandTotal: sum(rows, (d) => d.grandTotal),
        withholding: sum(rows, (d) => d.withholdingAmount),
        paid: sum(rows, (d) => d.paidAmount),
      };
    }).filter((r) => r.count > 0);

    // ใบลดหนี้หักออกจากยอดขาย — ภาษีขายสุทธิคือ VAT ของใบกำกับลบ VAT ของใบลดหนี้
    const sign = (d) => (d.docType === 'credit_note' ? -1 : 1);
    out.sales = {
      count: active.length,
      byType,
      netSales: round2(active.reduce((s, d) => s + sign(d) * num(d.vatBase), 0)),
      outputVat: round2(active.reduce((s, d) => s + sign(d) * num(d.vatAmount), 0)),
      grandTotal: round2(active.reduce((s, d) => s + sign(d) * num(d.grandTotal), 0)),
      withholding: sum(active, (d) => d.withholdingAmount),
      collected: sum(active, (d) => d.paidAmount),
      outstanding: round2(
        active
          .filter((d) => d.docType !== 'credit_note')
          .reduce((s, d) => s + Math.max(num(d.grandTotal) - num(d.paidAmount), 0), 0)
      ),
      cancelled: { count: cancelled.length, total: sum(cancelled, (d) => d.grandTotal) },
    };
  }

  if (data.expenses) {
    // ใบชดเชยส่วนเกินเงินทดรองเป็นแค่ใบสั่งจ่ายเงินคืน ยอดถูกนับในเงินทดรองแล้ว — แยกไว้ไม่ให้นับซ้ำ
    const own = data.expenses.filter((e) => !e.sourceAdvanceId);
    const reimburse = data.expenses.filter((e) => e.sourceAdvanceId);
    const byCategory = Object.entries(EXPENSE_CATEGORY)
      .map(([key, c]) => {
        const rows = own.filter((e) => e.category === key);
        return { key, label: c.label, count: rows.length, amount: sum(rows, (e) => e.amount) };
      })
      .filter((r) => r.count > 0);
    out.expenses = {
      count: own.length,
      amount: sum(own, (e) => e.amount),
      wht: sum(own, (e) => e.whtAmount),
      taxInvoiceCount: own.filter((e) => e.evidenceType === 'tax_invoice').length,
      byCategory,
      reimbursement: { count: reimburse.length, amount: sum(reimburse, (e) => e.amount) },
    };
  }

  if (data.advances) {
    const open = data.advances.filter((a) => a.status !== 'completed');
    const transferred = data.advances.filter((a) => a.paidInRange !== false);
    out.advances = {
      count: transferred.length,
      paid: sum(transferred, (a) => a.requestedAmount),
      spent: sum(data.advances.flatMap((a) => a.items), (i) => i.amount),
      wht: sum(data.advances.flatMap((a) => a.items), (i) => i.whtAmount),
      openCount: open.length,
      openAmount: sum(open, (a) => a.requestedAmount),
    };
  }

  if (data.purchase) {
    const spent = data.purchase.filter((p) => PURCHASE_SPENT_STATUSES.includes(p.status));
    const waiting = data.purchase.filter((p) => p.status === 'approved');
    out.purchase = {
      // จ่ายเงินแล้ว (สั่งซื้อ/รับของ) = ค่าใช้จ่ายของช่วง · อนุมัติแล้วรอจ่าย = ภาระ ไม่ใช่ค่าใช้จ่าย
      count: spent.length,
      total: sum(spent, (p) => p.totalAmount),
      vat: sum(spent, (p) => p.vatAmount),
      received: spent.filter((p) => p.status === 'received').length,
      waiting: { count: waiting.length, total: sum(waiting, (p) => p.totalAmount) },
    };
  }

  if (data.payroll) {
    const periods = data.payroll.map((p) => ({
      id: p.id,
      period: p.period,
      company: p.company?.code,
      status: p.status,
      employees: p.payslips.length,
      gross: sum(p.payslips, (s) => s.grossPay),
      sso: sum(p.payslips, (s) => s.socialSecurity),
      tax: sum(p.payslips, (s) => s.withholdingTax),
      deduction: sum(p.payslips, (s) => s.deductionTotal),
      net: sum(p.payslips, (s) => s.netPay),
      slips: p.paymentSlips.length,
    }));
    out.payroll = {
      periods,
      gross: sum(periods, (p) => p.gross),
      sso: sum(periods, (p) => p.sso),
      tax: sum(periods, (p) => p.tax),
      net: sum(periods, (p) => p.net),
    };
  }

  if (data.wht) {
    // ยอดสำหรับยื่น ภ.ง.ด.3/53 — เฉพาะใบที่บริษัทเป็นผู้หักและยังไม่ยกเลิก
    const live = data.wht.filter((c) => c.direction === 'issued' && c.status !== 'void');
    const byForm = (f) => live.filter((c) => c.formType === f);
    out.wht = {
      count: live.length,
      voided: data.wht.filter((c) => c.status === 'void').length,
      drafts: data.wht.filter((c) => c.direction === 'customer_draft' && c.status !== 'void').length,
      pnd3: { count: byForm('pnd3').length, amount: sum(byForm('pnd3'), (c) => c.totalAmount), tax: sum(byForm('pnd3'), (c) => c.totalTax) },
      pnd53: { count: byForm('pnd53').length, amount: sum(byForm('pnd53'), (c) => c.totalAmount), tax: sum(byForm('pnd53'), (c) => c.totalTax) },
      tax: sum(live, (c) => c.totalTax),
    };
  }

  return out;
}

// -----------------------------------------------------------------------------
// ตรวจความครบถ้วนของเอกสาร
// -----------------------------------------------------------------------------

/**
 * สิ่งที่ผู้ตรวจจะถามแน่ ๆ — หาให้ก่อนที่เขาจะต้องไล่เอง
 * คืนรายการ { key, tone, title, items: [{ label, href }] } เฉพาะข้อที่เจอ
 */
export function findIssues(data, { limit = 50 } = {}) {
  const issues = [];
  const add = (key, tone, title, items) => {
    if (items.length) issues.push({ key, tone, title, count: items.length, items: items.slice(0, limit) });
  };

  if (data.expenses) {
    add(
      'expense-no-receipt',
      'danger',
      'ใบเบิกที่ไม่มีใบเสร็จแนบ',
      data.expenses
        .filter((e) => !e.receiptKey && e.receipts.length === 0 && EVIDENCE_TYPES[e.evidenceType ?? 'cash_receipt']?.requiresFile !== false)
        .map((e) => ({ label: `${e.claimNo} · ${e.title} · ${fmt(e.amount)}`, href: `/finance/${e.id}` }))
    );
    add(
      'expense-unpaid',
      'info',
      'ใบเบิกที่อนุมัติแล้วแต่ยังไม่จ่ายเงิน (ค้างจ่าย)',
      data.expenses
        .filter((e) => e.status === 'approved')
        .map((e) => ({ label: `${e.claimNo} · ${e.title} · ${fmt(e.amount)}`, href: `/finance/${e.id}` }))
    );
    add(
      'expense-individual-no-id',
      'warn',
      'จ่ายบุคคลธรรมดาแต่ไม่มีเลขบัตร/สำเนาบัตร (ใช้ทำ ภ.ง.ด.3)',
      data.expenses
        .filter((e) => e.payeeIsIndividual && (!e.payeeCitizenId || !e.payeeIdCardKey))
        .map((e) => ({ label: `${e.claimNo} · ${e.title}`, href: `/finance/${e.id}` }))
    );
  }

  if (data.advances) {
    add(
      'advance-item-no-receipt',
      'danger',
      'รายการใช้เงินทดรองที่ไม่มีใบเสร็จ',
      data.advances.flatMap((a) =>
        a.items
          .filter((i) => !i.receiptKey && i.receipts.length === 0 && EVIDENCE_TYPES[i.evidenceType ?? 'cash_receipt']?.requiresFile !== false)
          .map((i) => ({ label: `${a.requestNo} · ${i.title} · ${fmt(i.amount)}`, href: `/cash-advance/${a.id}` }))
      )
    );
    add(
      'advance-open',
      'warn',
      'เงินทดรองที่ยังไม่เคลียร์',
      data.advances
        .filter((a) => a.status !== 'completed')
        .map((a) => ({
          label: `${a.requestNo} · ${nameOf(a.requester)} · ${fmt(a.requestedAmount)} · ${ADVANCE_STATUS[a.status]?.label ?? a.status}`,
          href: `/cash-advance/${a.id}`,
        }))
    );
  }

  if (data.sales) {
    add(
      'sales-payment-no-slip',
      'warn',
      'รับชำระแล้วแต่ไม่มีหลักฐานการโอน',
      data.sales.flatMap((d) =>
        d.payments
          .filter((p) => !p.slipKey)
          .map((p) => ({ label: `${d.docNumber} · ${d.customerName} · ${fmt(p.amount)}`, href: `/sales/${d.id}` }))
      )
    );
    add(
      'sales-wht-no-cert',
      'warn',
      'ลูกค้าหัก ณ ที่จ่ายแต่ยังไม่ได้แนบใบ 50 ทวิ (ใช้เครดิตภาษีตอนยื่น ภ.ง.ด.50/51)',
      data.sales
        .filter((d) => d.status !== 'cancelled' && num(d.withholdingAmount) > 0 && !hasWhtCert(d))
        .map((d) => ({ label: `${d.docNumber} · ${d.customerName} · หัก ${fmt(d.withholdingAmount)}`, href: `/sales/${d.id}` }))
    );
    add(
      'sales-tax-no-taxid',
      'warn',
      'ใบกำกับภาษีที่ไม่มีเลขผู้เสียภาษีของลูกค้า',
      data.sales
        .filter(
          (d) =>
            ['tax_invoice', 'receipt_tax_invoice'].includes(d.docType) &&
            d.status !== 'cancelled' &&
            !d.customerTaxId
        )
        .map((d) => ({ label: `${d.docNumber} · ${d.customerName}`, href: `/sales/${d.id}` }))
    );
    add(
      'sales-number-gap',
      'info',
      'เลขที่เอกสารขาดช่วง (อาจเป็นใบที่ถูกลบหรือยังเป็นฉบับร่าง)',
      numberGaps(data.sales).map((g) => ({ label: g }))
    );
    add(
      'sales-cancelled',
      'info',
      'เอกสารที่ยกเลิกในช่วงนี้ (ต้องเก็บต้นฉบับไว้ครบชุด)',
      data.sales
        .filter((d) => d.status === 'cancelled')
        .map((d) => ({ label: `${d.docNumber} · ${d.customerName} · ${fmt(d.grandTotal)}`, href: `/sales/${d.id}` }))
    );
  }

  if (data.payroll) {
    add(
      'payroll-open',
      'warn',
      'รอบเงินเดือนที่ยังไม่ปิด (ตัวเลขยังเปลี่ยนได้)',
      data.payroll
        .filter((p) => p.status === 'open')
        .map((p) => ({ label: `${p.company?.code ?? ''} รอบ ${p.period}`, href: `/payroll?period=${p.period}` }))
    );
    add(
      'payroll-no-slip',
      'warn',
      'รอบที่จ่ายแล้วแต่ไม่มีสลิปโอนเงินเดือน',
      data.payroll
        // โอนผ่านแอปธนาคาร/เงินสด เลือกไว้ว่าไม่มีสลิปโดยตั้งใจ — ไม่นับเป็นรายการต้องตรวจ
        .filter((p) => p.status === 'paid' && p.paymentSlips.length === 0 && !['cash', 'bank_app'].includes(p.payMethod))
        .map((p) => ({ label: `${p.company?.code ?? ''} รอบ ${p.period}`, href: `/payroll?period=${p.period}` }))
    );
  }

  {
    const untagged = [
      ...(data.expenses ?? [])
        .filter((e) => !e.businessLine)
        .map((e) => ({ label: `${e.claimNo} · ${e.title} · ${fmt(e.amount)}`, href: `/finance/${e.id}` })),
      ...(data.advances ?? [])
        .filter((a) => !a.businessLine)
        .map((a) => ({ label: `${a.requestNo} · ${nameOf(a.requester)} · ${fmt(a.requestedAmount)}`, href: `/cash-advance/${a.id}` })),
      ...(data.purchase ?? [])
        .filter((p) => !p.businessLine)
        .map((p) => ({ label: `${p.prNumber} · ${p.title} · ${fmt(p.totalAmount)}`, href: `/purchase/${p.id}` })),
    ];
    add('cost-untagged', 'warn', 'ค่าใช้จ่ายที่ยังไม่ระบุธุรกิจ (ต้นทุนรายธุรกิจจะต่ำกว่าความจริง)', untagged);
  }

  if (data.purchase) {
    add(
      'purchase-no-slip',
      'danger',
      'ใบขอซื้อที่สั่งซื้อแล้วแต่ไม่มีสลิปการโอนเงิน',
      data.purchase
        .filter((p) => ['ordered', 'received'].includes(p.status) && !p.paymentSlipKey)
        .map((p) => ({ label: `${p.prNumber} · ${p.title} · ${fmt(p.totalAmount)}`, href: `/purchase/${p.id}` }))
    );
    add(
      'purchase-no-receipt',
      'danger',
      'ใบขอซื้อที่รับของแล้วแต่ไม่มีใบเสร็จรับเงิน',
      data.purchase
        .filter((p) => p.status === 'received' && !p.receiptKey)
        .map((p) => ({ label: `${p.prNumber} · ${p.title} · ${fmt(p.totalAmount)}`, href: `/purchase/${p.id}` }))
    );
    add(
      'purchase-no-quote',
      'info',
      'ใบขอซื้อที่ไม่มีใบเสนอราคาจากผู้ขายแนบ',
      data.purchase
        .filter((p) => !p.attachmentKey)
        .map((p) => ({ label: `${p.prNumber} · ${p.title} · ${fmt(p.totalAmount)}`, href: `/purchase/${p.id}` }))
    );
  }

  if (data.statements) {
    // เฉพาะเดือนที่จบไปแล้ว — เดือนปัจจุบันธนาคารยังออกสเตทเม้นให้ไม่ได้
    const current = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
    const have = new Set(data.statements.map((st) => st.month));
    const months = [];
    for (let m = data.range.fromMonth; m <= data.range.toMonth && m < current; m = nextMonthOf(m)) {
      if (!have.has(m)) months.push(m);
    }
    add(
      'statement-missing',
      'info',
      'เดือนที่ยังไม่ได้อัปโหลดสเตทเม้นธนาคาร',
      months.map((m) => ({ label: `${m.slice(5)}/${Number(m.slice(0, 4)) + 543}` }))
    );
  }

  return issues;
}

/**
 * เลขที่ที่หายไประหว่างใบแรกถึงใบสุดท้ายของแต่ละชุดเลข (บริษัท + คำนำหน้า)
 * เช่น RE2569-0003, RE2569-0005 -> ขาด RE2569-0004
 */
function numberGaps(docs) {
  const series = new Map();
  for (const d of docs) {
    const m = /^(.*?)(\d+)$/.exec(d.docNumber ?? '');
    if (!m) continue;
    const key = `${d.companyId}|${m[1]}`;
    if (!series.has(key)) series.set(key, { prefix: m[1], width: m[2].length, nums: new Set() });
    series.get(key).nums.add(Number(m[2]));
  }
  const gaps = [];
  for (const s of series.values()) {
    const nums = [...s.nums].sort((a, b) => a - b);
    for (let i = 1; i < nums.length; i += 1) {
      for (let n = nums[i - 1] + 1; n < nums[i] && gaps.length < 200; n += 1) {
        gaps.push(`${s.prefix}${String(n).padStart(s.width, '0')}`);
      }
    }
  }
  return gaps;
}

/** ใบนี้ (หรือใบต้นทาง/ปลายทางในชุดเดียวกัน) มีใบ 50 ทวิ แนบแล้ว */
function hasWhtCert(d) {
  return (
    (d.whtCertificates?.length ?? 0) > 0 ||
    (d.convertedFrom?.whtCertificates?.length ?? 0) > 0 ||
    (d.convertedTo ?? []).some((t) => t.whtCertificates.length > 0)
  );
}

const fmt = (v) => `${num(v).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท`;

// -----------------------------------------------------------------------------
// ทะเบียน (CSV) และไฟล์แนบ (ZIP)
// -----------------------------------------------------------------------------

const thDate = (v) => {
  if (!v) return '';
  const d = new Date(new Date(v).getTime() + 7 * 3600_000);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear() + 543}`;
};

/** ทะเบียนของแต่ละหมวด { name, columns, rows } — ใช้ทั้งในไฟล์ ZIP */
export function registers(data) {
  const out = [];

  if (data.sales) {
    out.push({
      category: 'sales',
      name: 'ทะเบียนเอกสารขาย-รายงานภาษีขาย.csv',
      rows: data.sales,
      columns: [
        { label: 'วันที่', map: (d) => thDate(d.issueDate) },
        { label: 'เลขที่', map: (d) => d.docNumber },
        { label: 'ชนิด', map: (d) => SALES_DOC_TYPES[d.docType]?.labelTh ?? d.docType },
        { label: 'บริษัท', map: (d) => d.company?.code },
        { label: 'ลูกค้า', map: (d) => d.customerName },
        { label: 'เลขผู้เสียภาษีลูกค้า', map: (d) => (d.customerTaxId ? `="${d.customerTaxId}"` : '') },
        { label: 'มูลค่าก่อนภาษี', map: (d) => num(d.vatBase) },
        { label: 'ภาษีขาย', map: (d) => num(d.vatAmount) },
        { label: 'ยอดรวม', map: (d) => num(d.grandTotal) },
        { label: 'หัก ณ ที่จ่าย', map: (d) => num(d.withholdingAmount) },
        { label: 'ใบ 50 ทวิ', map: (d) => (num(d.withholdingAmount) > 0 ? (hasWhtCert(d) ? 'มี' : 'ไม่มี') : '') },
        { label: 'รับชำระแล้ว', map: (d) => num(d.paidAmount) },
        { label: 'สถานะ', map: (d) => SALES_STATUS_LABEL[d.status] ?? d.status },
      ],
    });
  }

  if (data.expenses) {
    out.push({
      category: 'expenses',
      name: 'ทะเบียนเบิกจ่าย.csv',
      rows: data.expenses,
      columns: [
        { label: 'วันที่ในบิล', map: (e) => thDate(e.claimDate) },
        { label: 'เลขที่', map: (e) => e.claimNo },
        { label: 'วันที่จ่าย', map: (e) => thDate(e.paidAt) },
        { label: 'บริษัท', map: (e) => e.company?.code },
        { label: 'ผู้เบิก', map: (e) => nameOf(e.employee) },
        { label: 'รายการ', map: (e) => e.title },
        { label: 'หมวด', map: (e) => EXPENSE_CATEGORY[e.category]?.label ?? e.category },
        { label: 'ธุรกิจ (ศูนย์ต้นทุน)', map: (e) => costCenterLabel(e.businessLine) },
        { label: 'หลักฐาน', map: (e) => e.evidenceType },
        { label: 'จำนวนเงิน', map: (e) => num(e.amount) },
        { label: 'หัก ณ ที่จ่าย', map: (e) => num(e.whtAmount) },
        { label: 'จำนวนไฟล์แนบ', map: (e) => e.receipts.length || (e.receiptKey ? 1 : 0) },
        { label: 'ชดเชยเงินทดรอง', map: (e) => (e.sourceAdvanceId ? 'ใช่' : '') },
        { label: 'สถานะ', map: (e) => EXPENSE_STATUS_LABEL[e.status] ?? e.status },
      ],
    });
  }

  if (data.advances) {
    out.push({
      category: 'advances',
      name: 'ทะเบียนเงินทดรองจ่าย.csv',
      rows: data.advances.flatMap((a) =>
        (a.items.length ? a.items : [null]).map((item) => ({ a, item }))
      ),
      columns: [
        { label: 'เลขที่', map: (r) => r.a.requestNo },
        { label: 'วันที่โอน', map: (r) => thDate(r.a.paidAt) },
        { label: 'บริษัท', map: (r) => r.a.company?.code },
        { label: 'ผู้เบิก', map: (r) => nameOf(r.a.requester) },
        { label: 'ธุรกิจ (ศูนย์ต้นทุน)', map: (r) => costCenterLabel(r.a.businessLine) },
        { label: 'ยอดที่โอน', map: (r) => num(r.a.requestedAmount) },
        { label: 'ยอดใช้จริงรวม', map: (r) => num(r.a.spentAmount) },
        { label: 'สถานะ', map: (r) => ADVANCE_STATUS[r.a.status]?.label ?? r.a.status },
        { label: 'วันที่ใช้จ่าย', map: (r) => thDate(r.item?.spentDate) },
        { label: 'รายการ', map: (r) => r.item?.title ?? '' },
        { label: 'ผู้ขาย', map: (r) => r.item?.vendorName ?? '' },
        { label: 'เลขที่ใบกำกับ', map: (r) => r.item?.taxInvoiceNo ?? '' },
        { label: 'จำนวนเงิน', map: (r) => (r.item ? num(r.item.amount) : '') },
        { label: 'หัก ณ ที่จ่าย', map: (r) => (r.item ? num(r.item.whtAmount) : '') },
      ],
    });
  }

  if (data.purchase) {
    out.push({
      category: 'purchase',
      name: 'ทะเบียนใบขอซื้อ.csv',
      rows: data.purchase,
      columns: [
        { label: 'วันที่ขอ', map: (p) => thDate(p.createdAt) },
        { label: 'เลขที่', map: (p) => p.prNumber },
        { label: 'บริษัท', map: (p) => p.company?.code },
        { label: 'ผู้ขอ', map: (p) => nameOf(p.requester) },
        { label: 'รายการ', map: (p) => p.title },
        { label: 'ธุรกิจ (ศูนย์ต้นทุน)', map: (p) => costCenterLabel(p.businessLine) },
        { label: 'VAT', map: (p) => num(p.vatAmount) },
        { label: 'มูลค่ารวม', map: (p) => num(p.totalAmount) },
        { label: 'วันที่อนุมัติ', map: (p) => thDate(p.approvedAt) },
        { label: 'วันที่สั่งซื้อ/โอนเงิน', map: (p) => thDate(PURCHASE_SPENT_STATUSES.includes(p.status) ? purchaseSpentDate(p) : null) },
        { label: 'เลขอ้างอิงการโอน', map: (p) => p.paymentRef ?? '' },
        { label: 'มีสลิปโอน', map: (p) => (p.paymentSlipKey ? 'มี' : PURCHASE_SPENT_STATUSES.includes(p.status) ? 'ไม่มี' : '') },
        { label: 'วันที่รับของ', map: (p) => thDate(p.receivedAt) },
        { label: 'มีใบเสร็จ', map: (p) => (p.receiptKey ? 'มี' : p.status === 'received' ? 'ไม่มี' : '') },
        { label: 'สถานะ', map: (p) => PURCHASE_STATUS_LABEL[p.status] ?? p.status },
      ],
    });
  }

  if (data.payroll) {
    const periods = summarise({ payroll: data.payroll }).payroll.periods;
    out.push({
      category: 'payroll',
      name: 'สรุปเงินเดือนรายรอบ.csv',
      rows: periods,
      columns: [
        { label: 'รอบ', map: (p) => p.period },
        { label: 'บริษัท', map: (p) => p.company },
        { label: 'สถานะ', map: (p) => p.status },
        { label: 'จำนวนคน', map: (p) => p.employees },
        { label: 'เงินได้รวม', map: (p) => p.gross },
        { label: 'ประกันสังคม (ลูกจ้าง)', map: (p) => p.sso },
        { label: 'ประกันสังคม (นายจ้างสมทบเท่ากัน)', map: (p) => p.sso },
        { label: 'ภาษีหัก ณ ที่จ่าย (ภ.ง.ด.1)', map: (p) => p.tax },
        { label: 'รายการหักรวม', map: (p) => p.deduction },
        { label: 'จ่ายสุทธิ', map: (p) => p.net },
        { label: 'จำนวนสลิปโอน', map: (p) => p.slips },
      ],
    });
  }

  if (data.wht) {
    out.push({
      category: 'wht',
      name: 'ทะเบียน-50ทวิ.csv',
      rows: data.wht,
      columns: [
        { label: 'เล่มที่', map: (c) => c.bookNo ?? '' },
        { label: 'เลขที่', map: (c) => c.runNo ?? '' },
        { label: 'วันที่ออก', map: (c) => thDate(c.issueDate) },
        { label: 'บริษัท', map: (c) => c.company?.code },
        { label: 'ประเภท', map: (c) => WHT_DIRECTION[c.direction] ?? c.direction },
        { label: 'ผู้หัก', map: (c) => c.payerName },
        { label: 'เลขผู้เสียภาษีผู้หัก', map: (c) => (c.payerTaxId ? `="${c.payerTaxId}"` : '') },
        { label: 'ผู้ถูกหัก', map: (c) => c.payeeName },
        { label: 'เลขผู้เสียภาษีผู้ถูกหัก', map: (c) => (c.payeeTaxId ? `="${c.payeeTaxId}"` : '') },
        { label: 'ที่อยู่ผู้ถูกหัก', map: (c) => c.payeeAddress ?? '' },
        { label: 'แบบ', map: (c) => WHT_FORMS[c.formType]?.label ?? c.formType },
        { label: 'ลำดับที่ในแบบ', map: (c) => c.formSeq ?? '' },
        {
          label: 'ประเภทเงินได้',
          map: (c) => (c.lines ?? []).map((l) => `${WHT_CATEGORIES[l.category]?.label ?? l.category}${l.note ? ` (${l.note})` : ''}`).join(' | '),
        },
        { label: 'จำนวนเงินที่จ่าย', map: (c) => num(c.totalAmount) },
        { label: 'ภาษีที่หัก', map: (c) => num(c.totalTax) },
        { label: 'ที่มา', map: (c) => WHT_SOURCES[c.sourceType] ?? c.sourceType },
        { label: 'สถานะ', map: (c) => (c.status === 'void' ? `ยกเลิก: ${c.voidReason ?? ''}` : 'ใช้งาน') },
      ],
    });
  }

  return out;
}

/**
 * ไฟล์แนบทั้งหมด { path, key } — path คือที่อยู่ในไฟล์ ZIP
 * ตั้งชื่อนำด้วยเลขที่เอกสาร ผู้ตรวจจับคู่ไฟล์กับแถวในทะเบียนได้ด้วยการเรียงชื่อ
 */
export function attachments(data) {
  const folder = Object.fromEntries(ACCOUNTING_CATEGORIES.map((c) => [c.key, c.folder]));
  const want = (k) => data.categories.includes(k);
  const co = companyPrefix(data);
  const files = [];
  const push = (cat, row, base, key, original, n) => {
    if (!key) return;
    const ext = extOf(original) || extOf(key) || '';
    const suffix = n != null ? `-${n}` : '';
    files.push({ path: `${folder[cat]}/${safe(co(row) + base)}${suffix}${ext}`, key, category: cat });
  };

  if (data.sales && want('sales')) {
    for (const d of data.sales) {
      d.payments.forEach((p, i) => push('sales', d, `${d.docNumber}-หลักฐานรับชำระ`, p.slipKey, p.slipName, i + 1));
      const certs = d.whtCertificates ?? [];
      certs.forEach((c, i) => push('sales', d, `${d.docNumber}-50ทวิ`, c.fileKey, c.fileName, certs.length > 1 ? i + 1 : null));
    }
  }

  if (data.expenses) {
    for (const e of data.expenses) {
      if (want('expenses')) {
        const list = e.receipts.length ? e.receipts : e.receiptKey ? [{ fileKey: e.receiptKey, fileName: e.receiptName }] : [];
        list.forEach((r, i) => push('expenses', e, `${e.claimNo}-ใบเสร็จ`, r.fileKey, r.fileName, list.length > 1 ? i + 1 : null));
      }
      if (want('payee_ids')) push('payee_ids', e, `${e.claimNo}-สำเนาบัตร`, e.payeeIdCardKey, null);
    }
  }

  if (data.advances) {
    for (const a of data.advances) {
      if (want('advances')) {
        if (a.paidInRange !== false) push('advances', a, `${a.requestNo}-สลิปโอนเงินทดรอง`, a.paidSlipKey, null);
        push('advances', a, `${a.requestNo}-สลิปคืนเงิน`, a.settlementSlipKey, null);
        a.items.forEach((item, idx) => {
          const list = item.receipts.length
            ? item.receipts
            : item.receiptKey
              ? [{ fileKey: item.receiptKey, fileName: item.receiptName }]
              : [];
          list.forEach((r, i) =>
            push('advances', a, `${a.requestNo}-รายการ${item.no ?? idx + 1}-ใบเสร็จ`, r.fileKey, r.fileName, list.length > 1 ? i + 1 : null)
          );
        });
      }
      if (want('payee_ids')) {
        a.items.forEach((item, idx) => push('payee_ids', a, `${a.requestNo}-รายการ${item.no ?? idx + 1}-สำเนาบัตร`, item.payeeIdCardKey, null));
      }
    }
  }

  if (data.purchase && want('purchase')) {
    for (const p of data.purchase) {
      push('purchase', p, `${p.prNumber}-ใบเสนอราคาผู้ขาย`, p.attachmentKey, null);
      push('purchase', p, `${p.prNumber}-สลิปโอนเงิน`, p.paymentSlipKey, p.paymentSlipName);
      push('purchase', p, `${p.prNumber}-ใบเสร็จรับเงิน`, p.receiptKey, p.receiptName);
    }
  }

  // เงินเดือนกับสเตทเม้นมีรหัสบริษัทในชื่ออยู่แล้วเสมอ (หนึ่งรอบ/หนึ่งบัญชีต่อบริษัท)
  if (data.payroll && want('payroll')) {
    for (const p of data.payroll) {
      p.paymentSlips.forEach((s, i) =>
        push('payroll', null, `${p.company?.code ?? ''}-${p.period}-สลิปโอนเงินเดือน`, s.fileKey, s.fileName, i + 1)
      );
    }
  }

  if (data.statements && want('statements')) {
    for (const st of data.statements) {
      const label = [st.company?.code, st.month, st.bankName, st.accountNo].filter(Boolean).join('-');
      push('statements', null, `${label}-${String(st.fileName ?? 'สเตทเม้น').replace(/\.[^.]+$/, '')}`, st.fileKey, st.fileName);
    }
  }

  return dedupePaths(files);
}

/**
 * ตัวเอกสาร (PDF ที่ระบบสร้าง) ของแต่ละรายการ — ใบแจ้งหนี้/ใบกำกับภาษีที่ออก · ใบเบิก ·
 * ใบเงินทดรอง · ใบขอซื้อ · สรุปเงินเดือน — ชื่อขึ้นต้นด้วยเลขที่เดียวกับไฟล์แนบของใบนั้น
 * จึงเรียงติดกันในโฟลเดอร์ ตัว PDF เรนเดอร์ตอนสตรีม ZIP (ดู lib/accounting-docs.js)
 * ที่นี่คืนแค่รายการ ให้หน้าจอนับจำนวนได้โดยไม่ต้องสร้างไฟล์จริง
 */
export function documentEntries(data) {
  const folder = Object.fromEntries(ACCOUNTING_CATEGORIES.map((c) => [c.key, c.folder]));
  const want = (k) => data.categories.includes(k);
  const co = companyPrefix(data);
  const out = [];
  const add = (category, row, base, kind, id) =>
    out.push({ path: `${folder[category]}/${safe(co(row) + base)}.pdf`, category, doc: { kind, id } });

  if (data.sales && want('sales')) for (const d of data.sales) add('sales', d, d.docNumber, 'sales', d.id);
  if (data.expenses && want('expenses')) for (const e of data.expenses) add('expenses', e, `${e.claimNo}-ใบเบิก`, 'expense', e.id);
  if (data.advances && want('advances')) {
    for (const a of data.advances) add('advances', a, `${a.requestNo}-ใบเบิกเงินทดรอง`, 'advance', a.id);
  }
  if (data.purchase && want('purchase')) for (const p of data.purchase) add('purchase', p, `${p.prNumber}-ใบขอซื้อ`, 'purchase', p.id);
  if (data.payroll && want('payroll')) {
    for (const p of data.payroll) add('payroll', null, `${p.company?.code ?? ''}-${p.period}-สรุปเงินเดือน`, 'payroll', p.id);
  }
  if (data.wht && want('wht')) {
    for (const c of data.wht) {
      const base =
        c.direction === 'issued'
          ? `50ทวิ-${c.bookNo}-${String(c.runNo).padStart(4, '0')}-${c.payeeName}`
          : `ร่าง50ทวิให้ลูกค้า-${c.payerName}`;
      add('wht', c, `${base}${c.status === 'void' ? '-ยกเลิก' : ''}`, 'wht', c.id);
    }
  }
  return dedupePaths(out);
}

/**
 * ชุดที่มีหลายบริษัท (ผู้ตรวจที่เห็นทั้งเครือ) — เลขที่เอกสารซ้ำกันข้ามบริษัทได้
 * (INV-2569-0001 มีทั้งสองบริษัท) จึงนำหน้าชื่อไฟล์ด้วยรหัสบริษัท ชุดบริษัทเดียวคงชื่อเดิม
 */
function companyPrefix(data) {
  const codes = new Set();
  for (const k of ['sales', 'expenses', 'advances', 'purchase', 'wht']) {
    for (const row of data[k] ?? []) codes.add(row.company?.code ?? '');
  }
  if (codes.size <= 1) return () => '';
  return (row) => (row?.company?.code ? `${row.company.code}-` : '');
}

/** ชื่อซ้ำ (เช่นสองบริษัทใช้เลขที่ชุดเดียวกัน) — ต่อท้ายลำดับ ไม่ให้ไฟล์ทับกันใน ZIP */
function dedupePaths(files) {
  const seen = new Map();
  for (const f of files) {
    const count = seen.get(f.path) ?? 0;
    seen.set(f.path, count + 1);
    if (count > 0) f.path = f.path.replace(/(\.[^./]+)?$/, `~${count + 1}$1`);
  }
  return files;
}

function nextMonthOf(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

function extOf(name) {
  const m = /\.[a-z0-9]{1,5}$/i.exec(String(name ?? ''));
  return m ? m[0].toLowerCase() : '';
}

/** ตัดอักขระที่ใช้เป็นชื่อไฟล์ไม่ได้ (วินโดวส์เข้มที่สุด) */
function safe(name) {
  return String(name).replace(/[\\/:*?"<>|\r\n]+/g, '-').trim().slice(0, 120);
}

/**
 * รายได้ตามเกณฑ์คงค้างของช่วง + เงินรับล่วงหน้าคงเหลือ ณ สิ้นช่วง
 *
 * แยกจากทะเบียนภาษีขาย (ซึ่งนับตามวันที่ออกเอกสาร ตามกฎหมาย VAT) — สองตัวเลขนี้
 * ต่างกันได้โดยชอบ ผู้ตรวจต้องเห็นทั้งคู่และรู้ว่าต่างกันเพราะอะไร
 */
export async function accrualSummary(session, range) {
  const scope = await scopeFor(session, 'sales.view');
  if (!scope) return null;
  const from = new Date(`${range.from}T00:00:00.000+07:00`);
  const until = new Date(from.getTime() + (Date.parse(range.to) - Date.parse(range.from)) + 86_400_000);
  const asOf = new Date(Math.min(until.getTime() - 1, Date.now()));
  const [rows, deposits] = await Promise.all([accrualRevenue(scope, { from, until }), customerDeposits(scope, asOf)]);
  return {
    revenue: round2(rows.reduce((s, r) => s + r.amount, 0)),
    count: rows.length,
    deposits,
  };
}
