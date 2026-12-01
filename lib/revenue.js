/**
 * การรับรู้รายได้ตามเกณฑ์คงค้าง (Accrual Basis)
 *
 * กฎหมายให้นับรายได้ในเดือนที่ "ให้บริการ/ส่งมอบงาน" ไม่ใช่เดือนที่ได้เงิน —
 * ลูกค้ามัดจำเดือนกันยายนสำหรับงานเดือนตุลาคม รายได้ทั้งก้อนเป็นของเดือนตุลาคม
 * ส่วนเงินที่รับไว้ก่อนเป็น "หนี้สิน" (เงินรับล่วงหน้าจากลูกค้า) จนกว่างานจะเกิด
 *
 * เดิมรายงานนับตามวันที่ชำระครบ (เกณฑ์เงินสด) — เจอจริง: TIV-2569-0082 รับเงิน ก.ย.
 * งานจริง ต.ค. ถูกนับเป็นรายได้เดือน ก.ย.
 *
 * ตัวเลขทุกตัวคำนวณสดจากข้อมูลต้นทาง ไม่มีตารางสรุปที่ต้องย้อนแก้ — เปลี่ยนเกณฑ์ที่นี่
 * แล้วรายงานย้อนหลังทุกเดือนเปลี่ยนตามทันที
 *
 * วันรับรู้รายได้ของเอกสารหนึ่งใบ (เรียงตามความน่าเชื่อถือ):
 *   1. serviceDate ที่ผู้ใช้กรอกเองบนเอกสาร
 *   2. วันงานที่ผูกไว้ (ทริปรถตู้ = วันรับรถ · หม้อโปรด = วันจัดงาน) ของใบนี้หรือใบต้นทางที่แปลงมา
 *   3. วันที่ออกเอกสาร — ใช้เมื่อไม่รู้วันงาน (ใบเสร็จที่ออกตอนส่งมอบงานตามปกติ)
 *
 * มูลค่าที่รับรู้ = ยอดก่อน VAT (grandTotal − vatAmount) — VAT เป็นภาษีที่เก็บแทนรัฐ
 * ไม่ใช่รายได้ของบริษัท · ใบลดหนี้ติดลบ
 */

import { prisma } from './db.js';

/** เอกสารที่เป็นการขาย — ใบเสนอราคาไม่อยู่ในนี้ (ดูกรณีพิเศษใน loadRevenueDocs) */
export const REVENUE_DOC_TYPES = ['invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice'];
const CREDIT_NOTE = 'credit_note';

/** หน้าต่างวันที่ออกเอกสารที่ต้องดึงมาพิจารณา — งานจองล่วงหน้า/ออกใบย้อนหลังได้ราวหนึ่งปี */
const LOOKAROUND_MS = 400 * 86_400_000;

const num = (v) => Number(v ?? 0);
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * วันงานของเอกสารจากตารางลิงก์ — Map(documentId -> Date)
 * งานหลายงานในใบเดียวใช้วันแรกสุด (ใบนี้เริ่มเป็นรายได้เมื่องานแรกเกิด)
 */
export async function jobDatesOf(documentIds, db = prisma) {
  const ids = [...new Set(documentIds.filter(Boolean))];
  if (!ids.length) return new Map();

  const links = await db.salesDocumentJobLink.findMany({
    where: { documentId: { in: ids } },
    select: { documentId: true, jobType: true, jobId: true },
  });
  const vanIds = links.filter((l) => l.jobType === 'van_booking').map((l) => Number(l.jobId)).filter(Number.isFinite);
  const ctrIds = links.filter((l) => l.jobType === 'catering_order').map((l) => Number(l.jobId)).filter(Number.isFinite);
  const filmIds = links.filter((l) => l.jobType === 'film_job').map((l) => l.jobId);

  const [bookings, orders, filmJobs] = await Promise.all([
    vanIds.length
      ? db.vanBooking.findMany({ where: { id: { in: vanIds } }, select: { id: true, pickupAt: true } })
      : [],
    ctrIds.length
      ? db.ctrOrder.findMany({ where: { id: { in: ctrIds } }, select: { id: true, eventDate: true } })
      : [],
    // งานติดฟิล์ม: วันที่ติดตั้งเสร็จจริง ถ้ายังไม่เสร็จใช้วันนัด · งานที่ยกเลิกไม่ใช่วันให้บริการ
    filmIds.length
      ? db.filmJob.findMany({
          where: { id: { in: filmIds }, status: { not: 'cancelled' } },
          select: { id: true, scheduledAt: true, completedAt: true },
        })
      : [],
  ]);
  const vanDate = new Map(bookings.map((b) => [String(b.id), b.pickupAt]));
  const ctrDate = new Map(orders.map((o) => [String(o.id), o.eventDate]));
  const filmDate = new Map(filmJobs.map((j) => [j.id, j.completedAt ?? j.scheduledAt]));
  const dateOf = { van_booking: vanDate, catering_order: ctrDate, film_job: filmDate };

  const out = new Map();
  for (const l of links) {
    const date = dateOf[l.jobType]?.get(l.jobId);
    if (!date) continue;
    const prev = out.get(l.documentId);
    if (!prev || new Date(date) < new Date(prev)) out.set(l.documentId, date);
  }
  return out;
}

/**
 * วันที่ให้บริการตามงานที่เปิดจากใบนี้ (ทริปรถตู้ = วันรับรถ · หม้อโปรด = วันจัดงาน)
 * เป็นวันที่แบบ "YYYY-MM-DD" ตามเวลาไทย หรือ null ถ้าใบนี้ (และใบต้นทาง) ไม่ได้ผูกงาน
 *
 * หน้าเอกสารใช้เป็นค่าตั้งต้นของช่อง "วันที่ให้บริการ" — ผู้ใช้ไม่ต้องกรอกซ้ำในเมื่อ
 * ทริปที่เปิดจากใบนี้ (หมายเหตุ "อ้างอิงINV-…") บอกวันอยู่แล้ว
 */
export function jobServiceDateOf(doc, jobDates) {
  const job = jobDates.get(doc.id) ?? (doc.convertedFromId ? jobDates.get(doc.convertedFromId) : null);
  if (!job) return null;
  return new Date(new Date(job).getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

/** วันรับรู้รายได้ + ที่มาของวันนั้น (ใช้แสดงบนหน้าเอกสาร) */
export function recognitionOf(doc, jobDates) {
  if (doc.serviceDate) return { date: new Date(doc.serviceDate), basis: 'service' };
  const job = jobDates.get(doc.id) ?? (doc.convertedFromId ? jobDates.get(doc.convertedFromId) : null);
  if (job) return { date: new Date(job), basis: 'job' };
  return { date: new Date(doc.issueDate), basis: 'issue' };
}

export const RECOGNITION_BASIS_LABEL = {
  service: 'วันที่ให้บริการที่ระบุไว้',
  job: 'วันทริป/งานที่เปิดจากใบนี้',
  issue: 'วันที่ออกเอกสาร',
};

/**
 * เอกสารที่อาจเป็นรายได้ของช่วง [from, until) — ยังไม่กรองด้วยวันรับรู้
 *
 * ใบที่ถูกแปลงต่อเป็นใบอื่นแล้วไม่นับ (นับที่ใบปลายทาง) — ไม่งั้นใบแจ้งหนี้กับใบเสร็จ
 * ของงานเดียวกันจะเป็นรายได้สองก้อน
 *
 * ใบเสนอราคาที่ลูกค้ายืนยันแล้ว ผูกกับงาน และยังไม่ถูกแปลง นับเป็นรายได้ด้วย —
 * งานเกิดขึ้นแล้วแม้จะยังไม่ได้ออกใบแจ้งหนี้ (เกณฑ์คงค้างไม่รอเอกสาร)
 */
async function loadRevenueDocs(scope, { from, until }, db = prisma) {
  const window = {
    gte: new Date(from.getTime() - LOOKAROUND_MS),
    lt: new Date(until.getTime() + LOOKAROUND_MS),
  };
  const rows = await db.salesDocument.findMany({
    where: {
      ...scope,
      deletedAt: null,
      OR: [
        { docType: { in: [...REVENUE_DOC_TYPES, CREDIT_NOTE] }, status: { notIn: ['draft', 'cancelled'] } },
        { docType: 'quotation', status: 'accepted' },
      ],
      AND: [{ OR: [{ issueDate: window }, { serviceDate: { gte: from, lt: until } }] }],
    },
    select: {
      id: true,
      companyId: true,
      docNumber: true,
      docType: true,
      status: true,
      customerName: true,
      businessLine: true,
      issueDate: true,
      serviceDate: true,
      convertedFromId: true,
      grandTotal: true,
      vatAmount: true,
      paidAmount: true,
      convertedTo: { where: { deletedAt: null, status: { not: 'cancelled' } }, select: { id: true } },
    },
  });

  const live = rows.filter((d) => d.convertedTo.length === 0);
  const jobDates = await jobDatesOf(live.flatMap((d) => [d.id, d.convertedFromId]), db);

  // ใบเสนอราคาที่ไม่ได้ผูกงานไม่รู้ว่างานเกิดหรือยัง — ไม่นับ (รอออกใบแจ้งหนี้/ใบเสร็จ)
  const docs = live.filter((d) => d.docType !== 'quotation' || jobDates.has(d.id));
  return { docs, jobDates };
}

/**
 * รายได้ตามเกณฑ์คงค้างของช่วง [from, until)
 * @returns {Promise<Array<{date: Date, amount: number, companyId: string, customerName: string,
 *   docId: string, docNumber: string, docType: string, businessLine: string|null, basis: string}>>}
 */
export async function accrualRevenue(scope, { from, until }, db = prisma) {
  const { docs, jobDates } = await loadRevenueDocs(scope, { from, until }, db);
  // งานที่ยังไม่ถึงวัน (แม้จะอยู่ในเดือนนี้) ยังไม่ใช่รายได้ — เงินที่รับไว้อยู่ในเงินรับล่วงหน้า
  const now = new Date();
  const out = [];
  for (const d of docs) {
    const { date, basis } = recognitionOf(d, jobDates);
    if (date < from || date >= until || date > now) continue;
    const net = round2(num(d.grandTotal) - num(d.vatAmount));
    out.push({
      date,
      amount: d.docType === CREDIT_NOTE ? -net : net,
      companyId: d.companyId,
      customerName: d.customerName,
      docId: d.id,
      docNumber: d.docNumber,
      docType: d.docType,
      businessLine: d.businessLine,
      basis,
    });
  }
  return out;
}

/**
 * การจองรถตู้ที่มีเอกสารขายผูกอยู่ — รายได้ของงานเหล่านี้นับจากเอกสารแล้ว
 * ทริปของการจองนี้ต้องไม่ถูกนับเป็นรายได้ซ้ำอีกก้อน
 *
 * เจอจริง: ก.ย. 2569 รายได้รถตู้ถูกนับสองรอบ — ทริปที่ปิดงาน 135,800 บวกใบแจ้งหนี้
 * ของทริปเดียวกัน 135,744 ภาพรวมจึงสูงเกินจริงราวแสนสาม
 */
export async function bookingsWithSalesDocs(_scope, db = prisma) {
  /**
   * ไม่กรองบริษัท — ทริปอาจเปิดในนามบริษัทหนึ่งแต่ออกใบในนามอีกบริษัท (เจอจริงกับรถตู้)
   * ถ้ากรองตามบริษัทที่ดูอยู่ ทริปของบริษัทนี้ที่ออกใบโดยบริษัทอื่นจะถูกนับซ้ำ
   * เลขการจองไม่ซ้ำกันทั้งระบบ จึงเช็คทั้งเครือได้โดยไม่ปนกัน
   */
  const links = await db.salesDocumentJobLink.findMany({
    where: {
      jobType: 'van_booking',
      document: { deletedAt: null, status: { not: 'cancelled' } },
    },
    select: { jobId: true },
  });
  return new Set(links.map((l) => Number(l.jobId)).filter(Number.isFinite));
}

/**
 * เงินรับล่วงหน้าจากลูกค้า (หนี้สิน) ณ วันที่ asOf
 *
 * = เงินที่รับมาแล้วภายใน asOf ของเอกสารที่ยังไม่ถึงวันรับรู้รายได้
 *
 * แหล่งเงินรับ: ตารางรับชำระ (sales_payments) เป็นหลัก ใบที่ชำระแล้วแต่ไม่มีแถวรับชำระ
 * (ออกใบเสร็จแบบจ่ายครบทันที) ใช้ paidAt/paidAmount ของใบแทน · ใบปลายทางที่แปลงมาจาก
 * ใบเสนอราคาไม่นับเงินซ้ำ เพราะเงินก้อนเดียวกันบันทึกไว้ที่ใบต้นทางแล้ว
 */
export async function customerDeposits(scope, asOf, db = prisma) {
  const docs = await db.salesDocument.findMany({
    where: {
      ...scope,
      deletedAt: null,
      status: { notIn: ['draft', 'cancelled'] },
      docType: { in: [...REVENUE_DOC_TYPES, 'quotation'] },
      issueDate: { lte: asOf },
      OR: [{ paidAmount: { gt: 0 } }, { payments: { some: {} } }],
    },
    select: {
      id: true,
      docNumber: true,
      docType: true,
      customerName: true,
      issueDate: true,
      serviceDate: true,
      convertedFromId: true,
      paidAt: true,
      paidAmount: true,
      payments: { where: { paidAt: { lte: asOf } }, select: { amount: true } },
      convertedFrom: { select: { payments: { select: { id: true } } } },
    },
  });
  if (!docs.length) return { total: 0, count: 0, items: [] };

  const jobDates = await jobDatesOf(docs.flatMap((d) => [d.id, d.convertedFromId]), db);
  const items = [];
  for (const d of docs) {
    const { date, basis } = recognitionOf(d, jobDates);
    if (date <= asOf) continue; // งานเกิดแล้ว = รายได้ ไม่ใช่หนี้สิน

    let received = d.payments.reduce((s, p) => s + num(p.amount), 0);
    const sourceHasPayments = (d.convertedFrom?.payments?.length ?? 0) > 0;
    if (received === 0 && !sourceHasPayments && d.paidAt && new Date(d.paidAt) <= asOf) {
      received = num(d.paidAmount);
    }
    if (received <= 0) continue;
    items.push({
      docId: d.id,
      docNumber: d.docNumber,
      docType: d.docType,
      customerName: d.customerName,
      amount: round2(received),
      recognizeOn: date,
      basis,
    });
  }
  items.sort((a, b) => a.recognizeOn - b.recognizeOn);
  return { total: round2(items.reduce((s, i) => s + i.amount, 0)), count: items.length, items };
}
