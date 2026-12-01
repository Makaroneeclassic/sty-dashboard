/**
 * ใบเสนอราคาที่ใช้เปิดงานในโมดูลธุรกิจ (รถตู้ · หม้อโปรด · สถานที่ · เอเจนซี่)
 *
 * ใบเสนอราคาของทั้งกลุ่มบริษัทออกจากที่เดียวคือ /sales/quotations — โมดูลธุรกิจ
 * ไม่มีระบบใบเสนอราคาของตัวเอง งานที่เปิดขึ้นมาจึงอ้างกลับไปที่เอกสารต้นทางเสมอ
 * ยอดเงิน ชื่อลูกค้า และไทม์ไลน์การรับเงินมีชุดเดียว บัญชีดูที่เดียวจบ
 *
 * สองฟังก์ชันนี้ต้องมองเห็นใบชุดเดียวกันเสมอ:
 *   listConfirmed()   — ใบที่ "เลือกได้" ในหน้าจอ
 *   findConfirmed()   — ใบที่ "บันทึกผ่าน" ตอนกดสร้างงาน
 * เคยมีบั๊กที่สองฝั่งใช้ขอบเขตบริษัทคนละแบบ (เจ้าของเห็นข้ามบริษัทแต่ฝั่งบันทึก
 * ผูกกับบริษัทตัวเอง) คนเลือกใบได้แต่กดบันทึกแล้วเด้ง "ไม่พบใบเสนอราคา" — ทั้งสอง
 * ฟังก์ชันจึงรับ companyId ตัวเดียวกันเป็นพารามิเตอร์ ไม่ไปหยิบขอบเขตกันเอง
 */

import { prisma } from './db';
import { CONFIRMED_QUOTATION_STATUSES } from './van-labels';
import { labelOfLine } from './business-line';
import { scopeOf } from './rbac';

/**
 * เอกสารชนิดไหนใช้เปิดงานได้ และต้องอยู่สถานะไหน
 *
 * เดิมรับเฉพาะใบเสนอราคา แต่งานจริงมีลูกค้าที่ให้ออกใบแจ้งหนี้เลยโดยไม่ผ่าน
 * ใบเสนอราคา (ตกลงราคากันทางโทรศัพท์แล้วขอบิลไปตั้งเบิก) งานพวกนี้เคยต้องกด
 * "ข้ามไปก่อน" แล้วพิมพ์ยอดเองใหม่ ซึ่งทำให้ยอดในโมดูลธุรกิจกับในเอกสารขาย
 * ไม่ผูกกัน ตรวจย้อนหลังไม่ได้
 *
 * ใบแจ้งหนี้ที่ยัง draft ใช้ไม่ได้ — ยังไม่ได้ส่งให้ลูกค้า ยอดยังเปลี่ยนได้
 * ส่วนที่ยกเลิกแล้วก็ใช้ไม่ได้ด้วยเหตุผลเดียวกับใบเสนอราคาที่ยกเลิก
 */
export const JOB_SOURCE_TYPES = {
  quotation: { labelTh: 'ใบเสนอราคา', statuses: CONFIRMED_QUOTATION_STATUSES },
  invoice: { labelTh: 'ใบแจ้งหนี้', statuses: ['sent', 'accepted', 'partial', 'paid'] },
};

/** ค่าเริ่มต้น: เปิดงานได้จากทั้งใบเสนอราคาและใบแจ้งหนี้ */
export const DEFAULT_SOURCE_TYPES = ['quotation', 'invoice'];

/** เงื่อนไข where ของ "เอกสารที่เปิดงานได้" — ชนิดไหนก็ต้องอยู่ในสถานะของชนิดนั้น */
export function sourceDocFilter(docTypes = DEFAULT_SOURCE_TYPES) {
  const usable = docTypes.filter((t) => JOB_SOURCE_TYPES[t]);
  return {
    OR: usable.map((t) => ({ docType: t, status: { in: JOB_SOURCE_TYPES[t].statuses } })),
  };
}

/** เอกสารใบนี้อยู่ในสถานะที่เปิดงานได้ไหม */
export function isUsableSource(doc, docTypes = DEFAULT_SOURCE_TYPES) {
  const spec = JOB_SOURCE_TYPES[doc?.docType];
  if (!spec || !docTypes.includes(doc.docType)) return false;
  return spec.statuses.includes(doc.status);
}

/**
 * ใบเสนอราคาที่ยืนยันแล้วของบริษัทนี้ พร้อมธงว่าถูกใช้เปิดงานไปแล้วหรือยัง
 *
 * ใบที่ใช้ไปแล้วยังส่งกลับมาแต่ติดธง used — หน้าเว็บแสดงเป็นสีจางแทนที่จะหายไป
 * จนคนหาไม่เจอแล้วสงสัยว่าใบที่เพิ่งทำหายไปไหน
 *
 * @param {object} p
 * @param {string} p.companyId บริษัทที่จะเปิดงาน
 * @param {string} [p.q] คำค้น (เลขที่เอกสาร / ชื่อลูกค้า)
 * @param {Map<string,string>} [p.usedBy] documentId -> เลขที่งานที่เปิดไปแล้ว
 */
export async function listConfirmed({ companyId, q, usedBy = new Map(), take = 100, businessLine = null }) {
  const documents = await prisma.salesDocument.findMany({
    where: {
      companyId,
      docType: 'quotation',
      deletedAt: null,
      status: { in: CONFIRMED_QUOTATION_STATUSES },
      // ทั้งสองเงื่อนไขเป็น OR จึงต้องอยู่ใน AND — วางคู่กันในอ็อบเจ็กต์เดียวคีย์จะทับกัน
      AND: [
        // ใบของสายธุรกิจอื่นถูกตัดออก ส่วนใบที่ยังไม่ระบุสายยังเลือกได้ —
        // เอกสารเก่าทั้งหมดออกก่อนมีช่องนี้ ถ้ากรองทิ้งด้วยจะใช้งานอะไรไม่ได้เลย
        // (หน้าจอติดป้าย "ยังไม่ระบุธุรกิจ" ไว้ให้เห็นว่าควรไปตั้งย้อนหลัง)
        ...(businessLine ? [{ OR: [{ businessLine }, { businessLine: null }] }] : []),
        ...(q
          ? [
              {
                OR: [
                  { docNumber: { contains: q, mode: 'insensitive' } },
                  { customerName: { contains: q, mode: 'insensitive' } },
                ],
              },
            ]
          : []),
      ],
    },
    include: { items: { orderBy: { sortOrder: 'asc' } } },
    orderBy: { issueDate: 'desc' },
    take,
  });

  return documents.map((doc) => ({
    id: doc.id,
    docNumber: doc.docNumber,
    status: doc.status,
    businessLine: doc.businessLine,
    issueDate: doc.issueDate,
    validUntil: doc.validUntil,
    customerName: doc.customerName,
    customerPhone: doc.customerPhone,
    customerAddress: doc.customerAddress,
    grandTotal: Number(doc.grandTotal),
    depositAmount: Number(doc.depositAmount ?? 0),
    depositPercent: doc.depositPercent == null ? null : Number(doc.depositPercent),
    notes: doc.notes,
    items: doc.items.map((i) => ({
      name: i.name,
      description: i.description,
      quantity: Number(i.quantity),
      unitLabel: i.unitLabel,
      unitPrice: Number(i.unitPrice),
    })),
    used: usedBy.has(doc.id),
    usedBy: usedBy.get(doc.id) ?? null,
  }));
}

/**
 * ตรวจใบเสนอราคาที่อ้างถึงก่อนเปิดงาน — คืน { doc } หรือ { error }
 *
 * ไล่เช็คทีละเงื่อนไขแทนที่จะยัดรวมใน where เดียว เพื่อบอกได้ว่าติดตรงไหน
 * ("คนละบริษัท" กับ "ยังไม่ยืนยัน" คนละปัญหากัน วิธีแก้ก็คนละอย่าง)
 *
 * @param {object} p
 * @param {string} p.id
 * @param {string} p.companyId
 * @param {string} p.workLabel คำเรียกงานของโมดูลนั้น เช่น 'การจอง' 'ออเดอร์'
 */
export async function findConfirmed({ id, companyId, workLabel = 'งาน', include, businessLine = null }) {
  const doc = await prisma.salesDocument.findFirst({
    where: { id: String(id), docType: 'quotation', deletedAt: null },
    ...(include ? { include } : {}),
  });

  if (!doc) return { error: 'ไม่พบใบเสนอราคาที่อ้างถึง' };
  if (doc.companyId !== companyId) {
    return { error: `ใบเสนอราคา ${doc.docNumber} เป็นของอีกบริษัท เปิด${workLabel}จากใบของบริษัทนี้เท่านั้น` };
  }
  if (!CONFIRMED_QUOTATION_STATUSES.includes(doc.status)) {
    return { error: `ใบเสนอราคา ${doc.docNumber} ยังไม่ได้ยืนยัน — กดยืนยันใบเสนอราคาก่อนเปิด${workLabel}` };
  }
  // ใบที่ระบุว่าเป็นของสายธุรกิจอื่นชัดเจน เปิดงานข้ามสายไม่ได้ — รายได้จะไปลงผิดธุรกิจ
  // ใบที่ยังไม่ระบุสายผ่านได้ แล้วผู้เรียกจะติดป้ายสายให้เองหลังเปิดงานสำเร็จ
  if (businessLine && doc.businessLine && doc.businessLine !== businessLine) {
    return {
      error: `ใบเสนอราคา ${doc.docNumber} เป็นงานของ${labelOfLine(doc.businessLine)} จึงเปิด${workLabel}จากใบนี้ไม่ได้`,
    };
  }
  return { doc };
}

/**
 * ติดป้ายสายธุรกิจให้ใบที่ยังไม่ได้ระบุ หลังถูกใช้เปิดงานสำเร็จ
 *
 * ทำแบบเงียบ ๆ ไม่ throw — การเปิดงานสำเร็จไปแล้วไม่ควรล้มเพราะติดป้ายไม่ได้
 * ผลคือข้อมูลเก่าค่อย ๆ ถูกจัดหมวดเองจากการใช้งานจริง โดยไม่ต้องให้ใครมานั่งไล่ตั้ง
 */
export async function tagBusinessLine(documentId, businessLine) {
  if (!documentId || !businessLine) return;
  try {
    await prisma.salesDocument.updateMany({
      where: { id: documentId, businessLine: null },
      data: { businessLine },
    });
  } catch {
    /* ไม่เป็นไร — ป้ายสายธุรกิจไม่ใช่ข้อมูลที่ขาดไม่ได้ */
  }
}

// -----------------------------------------------------------------------------
// เอกสารหลายใบต่อหนึ่งงาน
// -----------------------------------------------------------------------------

/** ชนิดงานที่ผูกเอกสารได้ (ตรงกับคอลัมน์ jobType ใน sales_document_job_links) */
export const JOB_TYPES = {
  van_booking: { labelTh: 'ทริปรถตู้' },
  catering_order: { labelTh: 'ออเดอร์หม้อโปรด' },
  film_job: { labelTh: 'งานติดตั้งฟิล์ม' },
};

/**
 * บริษัทที่ผู้ใช้คนนี้หยิบเอกสารมาเปิดงานได้
 *
 * เดิมทุกปลายทางผูกกับ `session.companyId` ตายตัว พร้อมเหตุผลว่า "งานถูกสร้างใน
 * บริษัทของผู้ใช้เสมอ" — ซึ่งจริงตอนที่ทุกคนทำงานอยู่บริษัทเดียวกับข้อมูล แต่ในเครือ
 * ที่งานจริง (รถ วัตถุดิบ เอกสารขาย) อยู่บริษัทหนึ่ง ส่วนพนักงานถูกจ้างในนามอีกบริษัท
 * หนึ่ง ผลคือคนที่ถูกตั้งสิทธิ์ "ทุกบริษัท" ไว้แล้ว กดเพิ่มทริปแล้วเห็นรายการว่างเปล่า
 * โดยไม่มีอะไรบอกว่าทำไม
 *
 * ต้องผ่านสองด่านพร้อมกัน:
 *   1. อ่านเอกสารขายของบริษัทนั้นได้ (sales.view)
 *   2. เปิด/จัดการงานในบริษัทนั้นได้ (van.manage · catering.manage)
 *
 * ถ้าขาดข้อใดข้อหนึ่งจะเหลือแค่บริษัทตัวเอง — ไม่งั้นจะเลือกใบได้แต่เปิดงานที่ตัวเอง
 * มองไม่เห็นทีหลัง ซึ่งแย่กว่าการเลือกไม่ได้ตั้งแต่แรก
 */
export async function pickableCompanyIds(session, jobPermission) {
  const crossDocs = scopeOf(session, 'sales.view') === 'all';
  const crossJobs = scopeOf(session, jobPermission) === 'all';

  if (!crossDocs || !crossJobs) return [session.companyId];

  const companies = await prisma.company.findMany({
    where: { isActive: true },
    select: { id: true },
    orderBy: { code: 'asc' },
  });
  return companies.map((c) => c.id);
}

/**
 * ตรวจเอกสารหลายใบที่จะผูกกับงานหนึ่ง — คืน { docs } หรือ { error }
 *
 * ตรวจทีละใบแล้วหยุดที่ใบแรกที่ไม่ผ่าน พร้อมบอกว่าใบไหนติดอะไร — ถ้าตอบรวม ๆ ว่า
 * "มีใบที่ใช้ไม่ได้" คนเลือกมาสามใบจะไม่รู้ว่าต้องไปแก้ใบไหน
 *
 * @param {object} p
 * @param {string[]} p.ids
 * @param {string} p.companyId
 * @param {string} p.workLabel คำเรียกงานของโมดูลนั้น เช่น 'ทริป' 'ออเดอร์'
 * @param {string|null} p.businessLine สายธุรกิจของโมดูลที่เรียก
 */
export async function findUsableDocuments({
  ids,
  companyId,
  companyIds,
  workLabel = 'งาน',
  businessLine = null,
  docTypes = DEFAULT_SOURCE_TYPES,
  include,
  /**
   * งานที่กำลังผูกอยู่ — ใบที่ผูกกับงานนี้เองไม่ถือว่า "ถูกใช้ไปแล้ว"
   *
   * จำเป็นตอนแก้ไขงาน: ถ้าไม่ยกเว้น การกดบันทึกซ้ำโดยไม่เปลี่ยนเอกสารจะถูกปฏิเสธ
   * ด้วยข้อความว่าใบนี้ถูกใช้ไปแล้ว — ซึ่งก็คือใบของงานนี้เอง
   */
  jobType = null,
  excludeJobId = null,
}) {
  // รับได้ทั้งบริษัทเดียว (ผู้เรียกเดิม) และหลายบริษัท (ผู้ใช้ที่สิทธิ์ครอบทั้งเครือ)
  const allowed = companyIds ?? [companyId];
  const unique = [...new Set((ids ?? []).map(String).filter(Boolean))];
  if (unique.length === 0) return { docs: [] };

  const rows = await prisma.salesDocument.findMany({
    where: { id: { in: unique }, deletedAt: null },
    ...(include ? { include } : {}),
  });
  const byId = new Map(rows.map((d) => [d.id, d]));

  const docs = [];
  for (const id of unique) {
    const doc = byId.get(id);
    if (!doc) return { error: 'ไม่พบเอกสารที่อ้างถึง' };

    const spec = JOB_SOURCE_TYPES[doc.docType];
    if (!spec || !docTypes.includes(doc.docType)) {
      return { error: `${doc.docNumber} เป็นเอกสารชนิดที่เปิด${workLabel}ไม่ได้ — ใช้ได้เฉพาะใบเสนอราคาและใบแจ้งหนี้` };
    }
    if (!allowed.includes(doc.companyId)) {
      return { error: `${doc.docNumber} เป็นของบริษัทที่คุณไม่มีสิทธิ์เปิด${workLabel}` };
    }
    if (!spec.statuses.includes(doc.status)) {
      return {
        error:
          doc.docType === 'quotation'
            ? `ใบเสนอราคา ${doc.docNumber} ยังไม่ได้ยืนยัน — กดยืนยันก่อนเปิด${workLabel}`
            : `ใบแจ้งหนี้ ${doc.docNumber} ยังเป็นฉบับร่างหรือถูกยกเลิกแล้ว จึงเปิด${workLabel}จากใบนี้ไม่ได้`,
      };
    }
    // ใบที่ระบุสายธุรกิจอื่นชัดเจน เปิดงานข้ามสายไม่ได้ — รายได้จะไปลงผิดธุรกิจ
    if (businessLine && doc.businessLine && doc.businessLine !== businessLine) {
      return {
        error: `${doc.docNumber} เป็นงานของ${labelOfLine(doc.businessLine)} จึงเปิด${workLabel}จากใบนี้ไม่ได้`,
      };
    }
    docs.push(doc);
  }

  /**
   * ใบเดียวเปิดงานได้ครั้งเดียว
   *
   * เดิมเลือกซ้ำได้โดยตั้งใจ (เผื่อบางกรณีสองงานอ้างใบเดียวกัน) แต่ของจริงกลายเป็น
   * ว่าคนเผลอเปิดทริปซ้ำจากใบเดิม แล้วยอดขายของใบนั้นถูกนับสองรอบในภาพรวมธุรกิจ
   * — ตอนนี้กันไว้ที่นี่ที่เดียว ทั้งตอนเปิดงานและตอนแก้ไขงานจึงใช้กติกาเดียวกัน
   */
  if (jobType) {
    const taken = await prisma.salesDocumentJobLink.findMany({
      where: {
        documentId: { in: docs.map((d) => d.id) },
        jobType,
        ...(excludeJobId != null ? { NOT: { jobId: String(excludeJobId) } } : {}),
      },
      select: { documentId: true, jobId: true },
    });
    if (taken.length > 0) {
      const first = docs.find((d) => d.id === taken[0].documentId);
      return {
        error: `${first?.docNumber ?? 'เอกสารนี้'} ถูกใช้เปิด${workLabel}ไปแล้ว (งาน #${taken[0].jobId}) — เลือกใบอื่น หรือเปิดงานเดิมแทน`,
      };
    }
  }

  return { docs };
}

/**
 * ผูกเอกสารเข้ากับงาน (เขียนทับรายการเดิมทั้งชุด)
 *
 * ใช้ deleteMany + createMany แทนการไล่เทียบทีละใบ เพราะรายการมีไม่กี่ใบและ
 * "ชุดที่ส่งมาคือชุดที่ถูก" อ่านง่ายกว่าการคิดว่าอะไรเพิ่มอะไรลด
 *
 * ต้องเรียกในทรานแซกชันเดียวกับที่สร้าง/แก้งาน ไม่งั้นถ้าล้มกลางทางจะเหลืองาน
 * ที่ไม่มีเอกสารผูก หรือลิงก์ที่ชี้ไปงานที่ไม่ได้ถูกสร้าง
 */
export async function linkDocumentsToJob(tx, { companyId, jobType, jobId, documentIds, documents }) {
  /**
   * แต่ละลิงก์เก็บบริษัท "ของเอกสารใบนั้น" ไม่ใช่บริษัทของงาน
   *
   * ในเครือที่งานถูกเปิดในนามบริษัทหนึ่งแต่เอกสารออกในนามอีกบริษัท (เกิดขึ้นจริง
   * เมื่อพนักงานของบริษัทหนึ่งรับงานที่ออกใบโดยอีกบริษัท) การบังคับให้ลิงก์ใช้
   * บริษัทของงานจะทำให้ตัวเช็ค "ใบนี้ถูกใช้ไปแล้วหรือยัง" หาไม่เจอ เพราะตัวเช็ค
   * ค้นตามบริษัทของเอกสาร
   *
   * ผู้เรียกที่ส่ง `documents` (มี companyId มาด้วย) จะได้พฤติกรรมนี้ ส่วนผู้เรียกเดิม
   * ที่ส่งแค่ documentIds ยังใช้ companyId ตัวเดียวเหมือนเดิม
   */
  const rows = documents?.length
    ? documents.map((d) => ({ documentId: String(d.id), companyId: d.companyId ?? companyId }))
    : [...new Set((documentIds ?? []).map(String).filter(Boolean))].map((documentId) => ({
        documentId,
        companyId,
      }));

  const key = String(jobId);
  await tx.salesDocumentJobLink.deleteMany({ where: { jobType, jobId: key } });
  if (rows.length === 0) return 0;

  await tx.salesDocumentJobLink.createMany({
    data: rows.map((r) => ({ ...r, jobType, jobId: key })),
    skipDuplicates: true,
  });
  return rows.length;
}

/**
 * เอกสารใบไหนถูกใช้เปิดงานไปแล้วบ้าง — documentId -> jobId
 *
 * ใบที่ใช้ไปแล้วถูกกันไม่ให้เลือกซ้ำ (ดู findUsableDocuments) — ธงนี้ใช้ทั้งซ่อน
 * ออกจากรายการตอนเปิดงานใหม่ และบอกว่าใบนั้นไปอยู่กับงานไหน
 */
export async function jobLinksByDocument(companyId, jobType) {
  const ids = Array.isArray(companyId) ? companyId : [companyId];
  const rows = await prisma.salesDocumentJobLink.findMany({
    where: { companyId: { in: ids }, jobType },
    select: { documentId: true, jobId: true },
  });
  return new Map(rows.map((r) => [r.documentId, r.jobId]));
}

/** เอกสารทั้งหมดที่ผูกกับงานหนึ่ง เรียงตามวันที่ออก */
export async function documentsOfJob(jobType, jobId) {
  const links = await prisma.salesDocumentJobLink.findMany({
    where: { jobType, jobId: String(jobId) },
    include: {
      document: {
        select: {
          id: true,
          docNumber: true,
          docType: true,
          status: true,
          issueDate: true,
          grandTotal: true,
          netPayable: true,
          paidAmount: true,
        },
      },
    },
  });
  return links
    .map((l) => l.document)
    .filter(Boolean)
    .sort((a, b) => new Date(a.issueDate) - new Date(b.issueDate));
}

export { CONFIRMED_QUOTATION_STATUSES };
