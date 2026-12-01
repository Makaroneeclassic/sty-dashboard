/**
 * GET /api/catering/quotations — ใบเสนอราคาที่เปิดออเดอร์หม้อโปรดได้
 *
 * ดึงจาก **โมดูลเอกสารขาย** (/sales/quotations) ไม่ใช่ตารางใบเสนอราคาเดิมของ
 * หม้อโปรด — ใบเสนอราคาของทั้งบริษัทออกจากที่เดียว จะได้มีเลขที่ชุดเดียว มีไทม์ไลน์
 * การรับเงินชุดเดียว และทีมบัญชีดูที่เดียวจบ เหมือนที่ฝั่งรถตู้ทำ
 *
 * ใบที่เปิดออเดอร์ไปแล้วยังส่งกลับมาแต่ติดธง `used` — หน้าเว็บแสดงเป็นสีจาง
 * แทนที่จะหายไปจนคนหาไม่เจอแล้วสงสัยว่าใบที่เพิ่งทำหายไปไหน
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { ok, routeError } from '@/lib/json';
import { sourceDocFilter, jobLinksByDocument, pickableCompanyIds } from '@/lib/quotation-source';

export async function GET(request) {
  const { session, response } = await authorize(request, 'catering.view');
  if (response) return response;

  const q = new URL(request.url).searchParams.get('q')?.trim();

  try {
    /**
     * บริษัทที่หยิบเอกสารมาเปิดออเดอร์ได้ — คิดจากสิทธิ์จริง ไม่ใช่บริษัทที่ผู้ใช้สังกัด
     * (เหตุผลเดียวกับฝั่งรถตู้ ดู pickableCompanyIds ใน lib/quotation-source.js)
     *
     * ฝั่งบันทึก (POST /api/catering/orders) ใช้ตัวเดียวกัน รายการที่เลือกได้จึงบันทึกผ่านเสมอ
     */
    const companyIds = await pickableCompanyIds(session, 'catering.manage');

    const [documents, used, linked] = await Promise.all([
      prisma.salesDocument.findMany({
        where: {
          companyId: { in: companyIds },
          deletedAt: null,
          // สองเงื่อนไขนี้ต่างก็เป็น OR จึงต้องอยู่ใน AND ไม่ใช่วางคู่กันในอ็อบเจ็กต์เดียว
          // (คีย์ OR ตัวหลังจะทับตัวหน้า แล้วตัวกรองสายธุรกิจจะหายไปเงียบ ๆ)
          AND: [
            // ใบเสนอราคาที่ยืนยันแล้ว หรือใบแจ้งหนี้ที่ส่งให้ลูกค้าแล้ว
            // (ลูกค้าบางรายให้ออกใบแจ้งหนี้เลยโดยไม่ผ่านใบเสนอราคา)
            sourceDocFilter(),
            // เห็นเฉพาะใบของสายหม้อโปรด กับใบที่ยังไม่ได้ระบุสาย (เอกสารเก่าก่อนมีช่องนี้)
            { OR: [{ businessLine: 'catering' }, { businessLine: null }] },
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
        include: {
          items: { orderBy: { sortOrder: 'asc' } },
          // ออกในนามบริษัทไหน — ออเดอร์จะถูกเปิดในบริษัทของใบนั้น
          company: { select: { id: true, code: true, name: true, colorHex: true } },
        },
        orderBy: { issueDate: 'desc' },
        take: 100,
      }),
      // ออเดอร์รุ่นเก่าผูกใบเดียวผ่าน salesDocumentId ส่วนรุ่นใหม่ผูกได้หลายใบ
      // ผ่านตารางลิงก์ — ต้องอ่านทั้งสองทาง ไม่งั้นออเดอร์เก่าจะกลับมาแสดงว่า
      // "ยังไม่ถูกใช้" ทั้งหมด
      prisma.ctrOrder.findMany({
        where: { companyId: { in: companyIds }, salesDocumentId: { not: null } },
        select: { salesDocumentId: true, orderNumber: true },
      }),
      jobLinksByDocument(companyIds, 'catering_order'),
    ]);

    const usedBy = new Map(used.map((o) => [o.salesDocumentId, o.orderNumber]));
    for (const [documentId, jobId] of linked) {
      if (!usedBy.has(documentId)) usedBy.set(documentId, `ออเดอร์ #${jobId}`);
    }

    return ok({
      quotations: documents.map((doc) => ({
        id: doc.id,
        quotationNumber: doc.docNumber,
        docType: doc.docType,
        status: doc.status,
        issueDate: doc.issueDate,
        eventDate: doc.validUntil,
        customer: { fullName: doc.customerName, displayName: doc.customerName, phone: doc.customerPhone },
        customerAddress: doc.customerAddress,
        totalAmount: Number(doc.grandTotal),
        requiredDeposit: Number(doc.depositAmount ?? 0) || null,
        depositPercent: doc.depositPercent == null ? null : Number(doc.depositPercent),
        items: doc.items.map((i) => ({
          itemName: i.name,
          description: i.description,
          quantity: Number(i.quantity),
          unitLabel: i.unitLabel,
          unitPrice: Number(i.unitPrice),
        })),
        vatRate: Number(doc.vatRate),
        company: doc.company,
        used: usedBy.has(doc.id),
        usedBy: usedBy.get(doc.id) ?? null,
      })),
      // อธิบายตอนรายการว่าง — ดูเหตุผลที่ฝั่งรถตู้
      scope: {
        companyCount: companyIds.length,
        outsideScope: await prisma.salesDocument.count({
          where: {
            deletedAt: null,
            companyId: { notIn: companyIds },
            AND: [{ OR: [{ businessLine: 'catering' }, { businessLine: null }] }, sourceDocFilter()],
          },
        }),
      },
    });
  } catch (err) {
    return routeError('[api/catering/quotations GET]', err);
  }
}
