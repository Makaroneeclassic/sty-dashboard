/**
 * GET  /api/finance — รายการใบเบิกจ่ายตามสิทธิ์ พร้อมยอดสรุปตามสถานะ
 * POST /api/finance — ยื่นใบเบิกใหม่ (ส่งขออนุมัติทันที หรือเก็บเป็นร่าง)
 *
 * ขอบเขตการมองเห็นมาจาก ownerScope() ทั้งหมด: พนักงานเห็นเฉพาะใบของตัวเอง
 * แอดมินเห็นทั้งบริษัท บริหารเห็นทุกบริษัท — ไม่มีการอ่าน employeeId จาก body
 */

import { prisma } from '@/lib/db';
import { isCostCenter } from '@/lib/cost-center';
import { authorize, ownerScope } from '@/lib/session';
import { viewOwnerScope, withOwnRecords } from '@/lib/company-filter';
import {
  nextClaimNo,
  validateClaim,
  summariseClaims,
  normaliseCashItems,
  sumCashItems,
  EXPENSE_CATEGORY,
  EVIDENCE_TYPES,
  splitWithholding,
} from '@/lib/expense';
import { EXCLUDE_REIMBURSEMENT } from '@/lib/advance-reimbursement';
import { writeAudit } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { expenseCreatedFlex } from '@/lib/flex';
import { ok, created, badRequest, readJson, routeError, isUuid } from '@/lib/json';

const LIST_INCLUDE = {
  employee: {
    select: { id: true, firstName: true, lastName: true, nickname: true, employeeCode: true },
  },
  approvedBy: { select: { fullName: true } },
};

export async function GET(request) {
  const { session, response } = await authorize(request, 'expense.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');

  try {
    const scope = withOwnRecords(await viewOwnerScope(session, 'expense.view'), session, 'employeeId');

    const [claims, groups] = await Promise.all([
      prisma.expenseClaim.findMany({
        where: { ...scope, ...(status && status !== 'all' ? { status } : {}) },
        include: LIST_INCLUDE,
        orderBy: [{ claimDate: 'desc' }, { createdAt: 'desc' }],
        take: 200,
      }),
      // ยอดสรุปนับจากทุกใบในขอบเขต ไม่ผูกกับตัวกรองสถานะที่เลือกอยู่
      // ไม่งั้นกดกรอง "รออนุมัติ" แล้วการ์ดใบอื่นจะกลายเป็นศูนย์ทั้งแถว
      prisma.expenseClaim.groupBy({
        by: ['status'],
        // กันใบเบิกชดเชยส่วนเกินเงินทดรองออกจากยอดสรุป (ดู EXCLUDE_REIMBURSEMENT)
        where: { ...scope, ...EXCLUDE_REIMBURSEMENT },
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ]);

    return ok({ claims, summary: summariseClaims(groups) });
  } catch (err) {
    return routeError('[api/finance GET]', err);
  }
}


/**
 * แปลงค่าจากฟอร์มเป็นคอลัมน์ภาษีหัก ณ ที่จ่าย
 *
 * เก็บ amount เป็น "ยอดก่อนหัก" เสมอ ไม่ว่ากรอกมาในโหมดไหน — รายงานค่าใช้จ่าย
 * และยอดที่นำส่งสรรพากรจึงอ่านจากคอลัมน์เดียวกันได้ (เหมือนฝั่งเงินทดรองจ่าย)
 */
function whtColumns(body) {
  const rate = Number(body.whtRate);
  if (!Number.isFinite(rate) || rate <= 0) {
    return { whtRate: null, whtAmount: null, whtBorneByCompany: false };
  }
  const split = splitWithholding({
    amount: Number(body.amount),
    whtRate: body.whtRate,
    whtAmount: body.whtAmount,
    whtBorneByCompany: Boolean(body.whtBorneByCompany),
  });
  return {
    amount: split.gross,
    whtRate: rate,
    whtAmount: split.wht,
    whtBorneByCompany: Boolean(body.whtBorneByCompany),
  };
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'expense.create');
  if (response) return response;

  if (!session.employeeId) {
    return badRequest('บัญชีของคุณยังไม่ได้ผูกกับข้อมูลพนักงาน กรุณาติดต่อฝ่ายบุคคล');
  }

  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  const submitNow = body.submit !== false;

  /**
   * ใบเสร็จมาเป็นชุด — ไฟล์แรกคือค่าที่คอลัมน์เดิมบนใบชี้ไป (ไฟล์ส่งออกและการแจ้งเตือน
   * ยังอ่านช่องนั้นอยู่) ฟอร์มรุ่นเก่าที่ส่ง receiptKey มาเดี่ยว ๆ จึงยังทำงานได้เหมือนเดิม
   */
  const files = (Array.isArray(body.receipts) ? body.receipts : [])
    .filter((r) => r?.fileKey)
    .slice(0, 20)
    .map((r) => ({
      fileKey: String(r.fileKey).slice(0, 500),
      fileName: r.fileName ? String(r.fileName).slice(0, 255) : null,
      mimeType: r.mimeType ? String(r.mimeType).slice(0, 100) : null,
      sizeBytes: Number.isFinite(Number(r.sizeBytes)) ? Number(r.sizeBytes) : null,
    }));
  if (files.length === 0 && body.receiptKey) {
    files.push({
      fileKey: body.receiptKey,
      fileName: body.receiptName?.trim() || null,
      mimeType: null,
      sizeBytes: null,
    });
  }
  if (files.length > 0) {
    body.receiptKey = files[0].fileKey;
    body.receiptName = files[0].fileName;
  }

  /**
   * จ่ายสดไม่มีบิล — ยอดคิดจากผลรวมรายการย่อย ไม่ใช่จากช่องที่ผู้ใช้พิมพ์
   * (ดู cash_itemized ใน EVIDENCE_TYPES) คืน cashItems: null เมื่อเปลี่ยนไปชนิดอื่น
   * เพื่อล้างรายการเก่าทิ้ง
   */
  const usesCashItems = EVIDENCE_TYPES[body.evidenceType]?.requiresItems;
  const cashItems = usesCashItems ? normaliseCashItems(body.cashItems) : null;
  if (usesCashItems) body.amount = sumCashItems(cashItems);

  // ร่างยังไม่ต้องมีใบเสร็จ — คนมักกรอกทิ้งไว้ก่อนแล้วค่อยถ่ายรูปใบเสร็จตามมา
  const invalid = validateClaim(body, { requireReceipt: submitNow });
  if (invalid) return badRequest(invalid);

  // ธุรกิจที่ใบนี้เป็นต้นทุน — ต้องเลือกทุกใบใหม่ (หน้าวิเคราะห์ธุรกิจใช้คิดต้นทุนรายสาย)
  if (!isCostCenter(body?.businessLine)) {
    return badRequest('กรุณาเลือกว่าค่าใช้จ่ายนี้เป็นของธุรกิจไหน หรือเป็นค่าใช้จ่ายทั่วไปของออฟฟิศ');
  }

  try {
    /**
     * ขอในนามบริษัทไหนในเครือ — ไม่ส่งมา = บริษัทของผู้ขอ
     * บริษัทที่เลือกเป็นเจ้าของใบ: เลขที่ชุดของบริษัทนั้น และเข้าคิวผู้อนุมัติของบริษัทนั้น
     */
    const companyId = isUuid(body?.companyId ?? '') ? body.companyId : session.companyId;
    const company = await prisma.company.findFirst({
      where: { id: companyId, isActive: true },
      select: { numberUsesBuddhistYear: true },
    });
    if (!company) return badRequest('ไม่พบบริษัทที่เลือก หรือบริษัทนี้ปิดใช้งานแล้ว');

    const claim = await prisma.$transaction(async (tx) => {
      const claimNo = await nextClaimNo(tx, {
        companyId: companyId,
        year: new Date().getFullYear(),
        useBuddhistYear: company?.numberUsesBuddhistYear ?? true,
      });

      /**
       * ใบเสร็จเขียนสองที่: คอลัมน์เดิมบนใบ และแถวในตาราง expense_receipts
       *
       * คอลัมน์เดิมยังมีคนอ่านอยู่ (ไฟล์ส่งออก · การแจ้งเตือน) ส่วนตารางคือชุดเต็ม
       * ที่รองรับบิลหลายหน้า — ถ้าเขียนแค่คอลัมน์เดียวอย่างที่เคยเป็น ใบที่สร้างใหม่
       * จะมีไฟล์แนบแต่ตารางว่าง แล้วคลิปหนีบกับหน้ารายละเอียดจะมองไม่เห็นบิลนั้น
       */
      return tx.expenseClaim.create({
        data: {
          companyId: companyId,
          employeeId: session.employeeId,
          claimNo,
          category: body.category,
          businessLine: body.businessLine,
          title: body.title.trim(),
          description: body.description?.trim() || null,
          amount: Number(body.amount),
          claimDate: new Date(`${body.claimDate}T00:00:00.000Z`),
          cashItems,
          receiptKey: body.receiptKey || null,
          receiptName: body.receiptName?.trim() || null,
          status: submitNow ? 'pending' : 'draft',

          // ---- หลักฐานการจ่าย · จ่ายบุคคลธรรมดา · หัก ณ ที่จ่าย ----
          // กติกาและการคำนวณอยู่ใน lib/expense.js ชุดเดียวกับเงินทดรองจ่าย
          evidenceType: EVIDENCE_TYPES[body.evidenceType] ? body.evidenceType : 'cash_receipt',
          payeeIsIndividual: Boolean(body.payeeIsIndividual),
          payeeCitizenId: body.payeeIsIndividual
            ? String(body.payeeCitizenId ?? '').replace(/\D/g, '') || null
            : null,
          payeeIdCardKey: body.payeeIdCardKey || null,
          ...whtColumns(body),
          ...(files.length
            ? {
                receipts: {
                  create: files.map((r, index) => ({
                    fileKey: r.fileKey,
                    fileName: r.fileName,
                    mimeType: r.mimeType,
                    sizeBytes: r.sizeBytes,
                    sortOrder: index,
                    uploadedById: session.sub,
                  })),
                },
              }
            : {}),
        },
        include: LIST_INCLUDE,
      });
    });

    await writeAudit({
      session,
      action: 'expense.create',
      entityType: 'expense_claim',
      entityId: claim.id,
      after: { claimNo: claim.claimNo, amount: Number(claim.amount), status: claim.status },
      request,
    });

    // แจ้งเตือนเฉพาะใบที่ส่งขออนุมัติจริง ร่างยังไม่ต้องรบกวนใคร
    if (submitNow) {
      notify(
        'expense_created',
        companyId,
        expenseCreatedFlex({
          employeeName: session.name,
          claimNo: claim.claimNo,
          category: EXPENSE_CATEGORY[claim.category]?.label ?? claim.category,
          title: claim.title,
          amount: Number(claim.amount),
          claimDate: claim.claimDate,
          claimId: claim.id,
        }),
        { referenceType: 'expense_claim', referenceId: claim.id }
      ).catch(() => {});
    }

    return created({ claim });
  } catch (err) {
    return routeError('[api/finance POST]', err);
  }
}
