/**
 * GET /api/van/quotations — เอกสารขายที่ใช้เปิดทริปรถได้
 *
 * ไม่ได้มีแต่ใบเสนอราคาแล้ว — ลูกค้าบางรายให้ออก **ใบแจ้งหนี้** เลยโดยไม่ผ่าน
 * ใบเสนอราคา (ตกลงราคากันทางโทรศัพท์แล้วขอบิลไปตั้งเบิก) งานพวกนี้เคยต้องกด
 * "ข้ามไปก่อน" แล้วพิมพ์ยอดใหม่เอง ทำให้ยอดในโมดูลรถตู้กับเอกสารขายไม่ผูกกัน
 *
 * เอกสารที่ใช้เปิดทริปไปแล้วยังส่งกลับมาแต่ติดธง used ให้หน้าเว็บแสดงเป็นสีจาง
 * แทนที่จะหายไปจนคนหาไม่เจอแล้วสงสัยว่าใบที่เพิ่งทำหายไปไหน
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { ok, routeError } from '@/lib/json';
import { sourceDocFilter, jobLinksByDocument, pickableCompanyIds } from '@/lib/quotation-source';

export async function GET(request) {
  const { session, response } = await authorize(request, 'van.manage');
  if (response) return response;

  try {
    /**
      * บริษัทที่หยิบเอกสารมาเปิดทริปได้ — คิดจากสิทธิ์จริงของผู้ใช้ ไม่ใช่บริษัทที่เขาสังกัด
      *
      * ในเครือที่รถและเอกสารขายอยู่บริษัทหนึ่ง แต่พนักงานถูกจ้างในนามอีกบริษัทหนึ่ง
      * การผูกกับ session.companyId ตายตัวทำให้คนที่ตั้งสิทธิ์ "ทุกบริษัท" ไว้แล้ว
      * เห็นรายการว่างเปล่าโดยไม่มีอะไรบอกว่าทำไม (ดู pickableCompanyIds)
      *
      * ฝั่งบันทึก (POST /api/van/trips) ใช้ตัวเดียวกัน รายการที่เลือกได้จึงบันทึกผ่านเสมอ
      */
     const companyIds = await pickableCompanyIds(session, 'van.manage');

    const [documents, linked, legacy] = await Promise.all([
      prisma.salesDocument.findMany({
        where: {
          companyId: { in: companyIds },
          deletedAt: null,
          // สองเงื่อนไขนี้ต่างก็เป็น OR จึงต้องอยู่ใน AND ไม่ใช่วางคู่กันในอ็อบเจ็กต์เดียว
          // (คีย์ OR ตัวหลังจะทับตัวหน้า แล้วตัวกรองอีกอันจะหายไปเงียบ ๆ)
          AND: [
            // เห็นเฉพาะใบของสายรถตู้ กับใบที่ยังไม่ได้ระบุสาย (เอกสารเก่าก่อนมีช่องนี้)
            { OR: [{ businessLine: 'van' }, { businessLine: null }] },
            sourceDocFilter(),
          ],
        },
        select: {
          id: true,
          docNumber: true,
          docType: true,
          status: true,
          issueDate: true,
          customerName: true,
          customerPhone: true,
          customerAddress: true,
          grandTotal: true,
          netPayable: true,
          depositAmount: true,
          businessLine: true,
          notes: true,
          items: { select: { name: true, quantity: true, unitLabel: true }, orderBy: { sortOrder: 'asc' } },
          // ออกในนามบริษัทไหน — ต้องเห็นตอนเลือก เพราะทริปจะถูกเปิดในบริษัทของใบนั้น
          company: { select: { id: true, code: true, name: true, colorHex: true } },
        },
        orderBy: { issueDate: 'desc' },
        take: 100,
      }),
      jobLinksByDocument(companyIds, 'van_booking'),
      // การจองรุ่นเก่าผูกกับใบเสนอราคาด้วย "ข้อความในหมายเหตุ" ไม่ใช่ตารางลิงก์
      // ยังต้องอ่านต่อไป ไม่งั้นงานเก่าจะกลับมาแสดงว่า "ยังไม่ถูกใช้" ทั้งหมด
      prisma.vanBooking.findMany({
        where: { companyId: { in: companyIds }, notes: { contains: 'อ้างอิงใบเสนอราคา' } },
        select: { notes: true },
        take: 500,
      }),
    ]);

    const legacyNumbers = new Set(
      legacy.map((b) => /อ้างอิงใบเสนอราคา (\S+)/.exec(b.notes ?? '')?.[1]).filter(Boolean)
    );

    /**
     * นับเอกสารที่ "มีอยู่แต่หยิบไม่ได้" ไว้อธิบายตอนรายการว่าง
     *
     * รายการว่างมีได้หลายสาเหตุที่วิธีแก้ต่างกันสิ้นเชิง — ยังไม่มีใบเลย / มีแต่ยังไม่
     * ยืนยัน / มีแต่อยู่บริษัทที่ผู้ใช้ไม่มีสิทธิ์ ถ้าตอบว่า "ไม่พบ" เฉย ๆ คนใช้จะไป
     * ไล่หาผิดทางทุกครั้ง
     */
    const outsideScope = await prisma.salesDocument.count({
      where: {
        deletedAt: null,
        companyId: { notIn: companyIds },
        AND: [{ OR: [{ businessLine: 'van' }, { businessLine: null }] }, sourceDocFilter()],
      },
    });

    /**
     * `?jobId=` — งานที่กำลังแก้ไขอยู่ ใบของงานนั้นเองต้องยังเห็นและติ๊กค้างไว้ได้
     * ไม่ใส่มา = กำลังเปิดงานใหม่ ใบที่ถูกใช้ไปแล้วจะถูกซ่อนทั้งหมด
     */
    const editingJobId = new URL(request.url).searchParams.get('jobId');

    const rows = documents
      .map((d) => {
        const usedBy = linked.get(d.id) ?? null;
        const legacyUsed = legacyNumbers.has(d.docNumber);
        return {
          ...d,
          used: Boolean(usedBy) || legacyUsed,
          usedBy,
          // ใบของงานที่กำลังแก้อยู่ ไม่นับว่าถูกคนอื่นใช้
          mine: editingJobId != null && String(usedBy) === String(editingJobId),
        };
      })
      /**
       * ใบที่ถูกใช้ไปแล้วไม่ต้องแสดงเลย
       *
       * เดิมแสดงเป็นสีจางเพื่อไม่ให้คนหาไม่เจอ แต่ของจริงกลายเป็นว่ามีคนกดเลือกซ้ำ
       * แล้วเปิดทริปจากใบเดิม ทำให้ยอดขายถูกนับสองรอบ — รายการที่เลือกไม่ได้อยู่
       * ในรายการที่ให้เลือกคือสิ่งที่ทำให้คนกดผิด
       */
      .filter((d) => !d.used || d.mine);

    return ok({
      quotations: rows,
      scope: {
        companyCount: companyIds.length,
        outsideScope,
        // จำนวนใบที่มีอยู่แต่ถูกใช้ไปแล้ว — อธิบายตอนรายการว่างได้ตรงจุด
        alreadyUsed: documents.length - rows.length,
      },
    });
  } catch (err) {
    return routeError('[api/van/quotations GET]', err);
  }
}
