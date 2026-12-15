/**
 * กล่อง "รออนุมัติ" — รวมทุกเรื่องที่ค้างให้คนนี้ตัดสินใจไว้ที่เดียว (เมนูใต้ปฏิทิน)
 *
 * แต่ละหมวดขึ้นเฉพาะเมื่อผู้ใช้มีสิทธิ์อนุมัติหมวดนั้น และเห็นเฉพาะบริษัทที่สิทธิ์ครอบ
 * (ขอบเขต 'all' = ทุกบริษัทในเครือ · อื่น ๆ = บริษัทตัวเอง) — กติกาเดียวกับหน้าของแต่ละหมวด
 * กดรายการแล้วไปอนุมัติที่หน้าของเรื่องนั้นตามเดิม หน้านี้ไม่ได้อนุมัติเอง
 */

import { prisma } from './db.js';
import { can, scopeOf } from './rbac.js';
import { AWAITING_APPROVAL_WHERE } from './sales-approval.js';

/** สถานะเงินทดรองที่รอคนอนุมัติ/การเงินทำอะไรสักอย่าง (ไม่ใช่รอพนักงาน) */
const ADVANCE_WAITING = {
  pending_advance_approval: 'รออนุมัติการเบิก',
  pending_payment: 'รอโอนเงินทดรอง',
  pending_clearing_approval: 'รอตรวจบิลเคลียร์',
  pending_excess_approval: 'รออนุมัติส่วนเกิน',
  pending_refund_verify: 'รอตรวจรับเงินคืน',
};

const who = (e) => (e ? `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim() + (e.nickname ? ` (${e.nickname})` : '') : '-');
const EMP = { select: { firstName: true, lastName: true, nickname: true } };

function scopeWhere(session, permission) {
  return scopeOf(session, permission) === 'all' ? {} : { companyId: session.companyId };
}

/**
 * หมวดทั้งหมดที่ผู้ใช้คนนี้มีสิทธิ์ — แต่ละหมวดบอกวิธีนับและวิธีดึงรายการ
 * @param {object} session
 */
function sources(session) {
  const out = [];
  if (can(session, 'sales.approve')) {
    const where = { ...AWAITING_APPROVAL_WHERE, deletedAt: null, ...scopeWhere(session, 'sales.approve') };
    out.push({
      key: 'sales',
      label: 'ใบเสนอราคา / ใบแจ้งหนี้ รออนุมัติ',
      href: '/sales/quotations?status=awaiting_approval',
      count: () => prisma.salesDocument.count({ where }),
      list: async (take) =>
        (await prisma.salesDocument.findMany({ where, orderBy: { createdAt: 'asc' }, take })).map((d) => ({
          id: d.id,
          title: `${d.docNumber} · ${d.customerName}`,
          sub: d.docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสนอราคา',
          amount: Number(d.grandTotal),
          at: d.createdAt,
          href: `/sales/${d.id}`,
        })),
    });
  }
  if (can(session, 'purchase.approve')) {
    const where = { status: 'pending', deletedAt: null, ...scopeWhere(session, 'purchase.approve') };
    out.push({
      key: 'purchase',
      label: 'ใบขอซื้อ (PR) รออนุมัติ',
      href: '/purchase?status=pending',
      count: () => prisma.purchaseRequest.count({ where }),
      list: async (take) =>
        (await prisma.purchaseRequest.findMany({ where, include: { requester: EMP }, orderBy: { submittedAt: 'asc' }, take })).map((r) => ({
          id: r.id,
          title: `${r.prNumber} · ${r.title}`,
          sub: who(r.requester),
          amount: Number(r.totalAmount),
          at: r.submittedAt ?? r.createdAt,
          href: `/purchase/${r.id}`,
        })),
    });
  }
  if (can(session, 'expense.approve')) {
    const where = { status: { in: ['pending', 'approved'] }, ...scopeWhere(session, 'expense.approve') };
    out.push({
      key: 'expense',
      label: 'ใบเบิกจ่าย รออนุมัติ / รอจ่าย',
      href: '/finance',
      count: () => prisma.expenseClaim.count({ where }),
      list: async (take) =>
        (await prisma.expenseClaim.findMany({ where, include: { employee: EMP }, orderBy: { createdAt: 'asc' }, take })).map((c) => ({
          id: c.id,
          title: c.title,
          sub: `${who(c.employee)} · ${c.status === 'approved' ? 'อนุมัติแล้ว รอจ่ายเงิน' : 'รออนุมัติ'}`,
          amount: Number(c.amount),
          at: c.createdAt,
          href: `/finance/${c.id}`,
        })),
    });
  }
  if (can(session, 'advance.approve') || can(session, 'advance.review')) {
    const perm = can(session, 'advance.approve') ? 'advance.approve' : 'advance.review';
    const where = { status: { in: Object.keys(ADVANCE_WAITING) }, ...scopeWhere(session, perm) };
    out.push({
      key: 'advance',
      label: 'เงินทดรองจ่าย รอดำเนินการ',
      href: '/cash-advance',
      count: () => prisma.cashAdvance.count({ where }),
      list: async (take) =>
        (await prisma.cashAdvance.findMany({ where, include: { requester: EMP }, orderBy: { createdAt: 'asc' }, take })).map((a) => ({
          id: a.id,
          title: `${a.requestNo} · ${String(a.purpose ?? '').slice(0, 60)}`,
          sub: `${who(a.requester)} · ${ADVANCE_WAITING[a.status]}`,
          amount: Number(a.requestedAmount),
          at: a.submittedAt ?? a.createdAt,
          href: `/cash-advance/${a.id}`,
        })),
    });
  }
  if (can(session, 'leave.approve')) {
    const where = { status: 'pending', ...scopeWhere(session, 'leave.approve') };
    out.push({
      key: 'leave',
      label: 'ใบลา รออนุมัติ',
      href: '/leave?status=pending',
      count: () => prisma.leaveRequest.count({ where }),
      list: async (take) =>
        (await prisma.leaveRequest.findMany({ where, include: { employee: EMP, leaveType: { select: { nameTh: true } } }, orderBy: { startDate: 'asc' }, take })).map((l) => ({
          id: l.id,
          title: `${who(l.employee)} · ${l.leaveType?.nameTh ?? 'ลา'}`,
          sub: `${fmtDate(l.startDate)}${+l.endDate !== +l.startDate ? ` – ${fmtDate(l.endDate)}` : ''}`,
          amount: null,
          at: l.createdAt,
          href: `/leave/${l.id}`,
        })),
    });
  }
  if (can(session, 'overtime.approve')) {
    const where = { status: 'pending', ...scopeWhere(session, 'overtime.approve') };
    out.push({
      key: 'overtime',
      label: 'OT / เบี้ยเลี้ยง รอยืนยัน',
      href: '/overtime',
      count: () => prisma.overtimeRequest.count({ where }),
      list: async (take) =>
        (await prisma.overtimeRequest.findMany({ where, include: { employee: EMP }, orderBy: { workDate: 'asc' }, take })).map((o) => ({
          id: o.id,
          title: `${who(o.employee)} · ${Number(o.hours)} ชม.`,
          sub: `วันที่ทำ ${fmtDate(o.workDate)}`,
          amount: Number(o.amount),
          at: o.createdAt,
          href: '/overtime',
        })),
    });
  }
  return out;
}

function fmtDate(d) {
  return d ? new Date(d).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';
}

/** จำนวนรวมสำหรับตัวเลขบนเมนู — หมวดไหนอ่านไม่ได้ (ตารางยังไม่มี) ข้ามไป */
export async function approvalCount(session) {
  const counts = await Promise.all(sources(session).map((s) => s.count().catch(() => 0)));
  return counts.reduce((a, b) => a + b, 0);
}

/** รายการทั้งหมดแยกตามหมวด — หมวดละไม่เกิน `take` รายการ เก่าสุดก่อน (ค้างนานสุดอยู่บน) */
export async function approvalInbox(session, { take = 30 } = {}) {
  return Promise.all(
    sources(session).map(async (s) => {
      const [count, items] = await Promise.all([s.count().catch(() => 0), s.list(take).catch(() => [])]);
      return { key: s.key, label: s.label, href: s.href, count, items };
    })
  );
}
