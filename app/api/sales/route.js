/**
 * GET  /api/sales?type=quotation — รายการเอกสารขาย
 * POST /api/sales                — ออกเอกสารใหม่ (ใบเสนอราคา / ใบเสร็จ / ใบกำกับภาษี)
 *
 * หัวบริษัทถูก snapshot ลงบนเอกสารตอนออก (issuerSnapshot) และเลือกได้ว่าจะออก
 * ในนามบริษัทไหน — บริษัทที่ไม่ได้จดทะเบียน VAT จะออกใบกำกับภาษีไม่ได้
 * และ VAT จะถูกบังคับเป็น none โดยอัตโนมัติ
 *
 * เลขที่เอกสารออกภายในทรานแซกชันเดียวกับที่สร้างเอกสาร (lib/tax.nextDocNumber)
 * จึงไม่มีทางซ้ำแม้มีคนกดพร้อมกัน
 */

import { prisma } from '@/lib/db';
import { authorize, crossCompany } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import {
  summariseDocument,
  nextDocNumber,
  buildIssuerSnapshot,
  defaultVatFor,
  SALES_DOC_TYPES,
  BLANK_DATE_DOC_TYPES,
} from '@/lib/tax';
import { detectBusinessLine, isBusinessLine } from '@/lib/business-line';
import { agentRate } from '@/lib/commission';
import { normaliseMode } from '@/lib/commission-tiers';
import { notify } from '@/lib/notify';
import { quotationCreatedFlex } from '@/lib/flex';
import { writeAudit } from '@/lib/audit';
import { autoApproveSmallDocs } from '@/lib/sales-auto-approve';
import { ok, created, badRequest, forbidden, readJson, serverError } from '@/lib/json';
import { SALES_FORM_DOC_TYPES, POS_ONLY_MESSAGE } from '@/lib/pos';
import { validItemIds } from '@/lib/product-lookup';
import { resolveBankChoice } from '@/lib/company-banks';

export async function GET(request) {
  const { session, response } = await authorize(request, 'sales.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const group = searchParams.get('group'); // quotation | billing
  const status = searchParams.get('status');

  const typeFilter =
    group === 'quotation'
      ? { docType: 'quotation' }
      : group === 'billing'
        ? { docType: { in: ['invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice', 'credit_note'] } }
        : {};

  try {
    const where = {
      ...await viewScope(session, 'sales.view'),
      deletedAt: null,
      ...typeFilter,
      ...(status && status !== 'all' ? { status } : {}),
    };

    const [documents, counts] = await Promise.all([
      prisma.salesDocument.findMany({
        where,
        include: {
          company: { select: { name: true, code: true, colorHex: true } },
          createdBy: { select: { fullName: true } },
          items: { select: { id: true } },
        },
        orderBy: { issueDate: 'desc' },
        take: 150,
      }),
      prisma.salesDocument.groupBy({
        by: ['status'],
        where: { ...await viewScope(session, 'sales.view'), deletedAt: null, ...typeFilter },
        _count: { _all: true },
        _sum: { grandTotal: true },
      }),
    ]);

    return ok({ documents, counts });
  } catch (err) {
    console.error('[api/sales GET]', err);
    return serverError();
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'sales.create');
  if (response) return response;

  const body = await readJson(request);
  const docType = body?.docType ?? 'quotation';
  if (!SALES_DOC_TYPES[docType]) return badRequest('ชนิดเอกสารไม่ถูกต้อง');
  // ร้านนี้ออกบิลขายที่ POS เท่านั้น (ดู lib/pos.js) — ฟอร์มนี้ออกได้แค่ใบเสนอราคา
  if (SALES_FORM_DOC_TYPES && !SALES_FORM_DOC_TYPES.includes(docType)) {
    return badRequest(POS_ONLY_MESSAGE, { redirect: '/pos' });
  }
  if (!body?.customerName?.trim()) return badRequest('กรุณากรอกชื่อลูกค้า');

  const items = Array.isArray(body.items) ? body.items.filter((i) => i?.name?.trim()) : [];
  if (items.length === 0) return badRequest('กรุณาเพิ่มรายการอย่างน้อย 1 รายการ');

  // ออกในนามบริษัทไหน — คนที่มีสิทธิ์ "ออกเอกสารขาย" ขอบเขตทุกบริษัท เลือกได้ทุกบริษัท
  // ในเครือ คนอื่นได้เฉพาะของตัวเอง (ตั้งให้รายบุคคลได้ที่แท็บบัญชีและสิทธิ์)
  const canPickCompany = crossCompany(session, 'sales.create');
  const companyId = body.companyId && canPickCompany ? body.companyId : session.companyId;

  try {
    const company = await prisma.company.findUnique({ where: { id: companyId } });
    if (!company) return badRequest('ไม่พบบริษัทที่เลือก');
    if (!canPickCompany && companyId !== session.companyId) return forbidden();

    // บริษัทที่ไม่ได้จดทะเบียน VAT ออกใบกำกับภาษีไม่ได้ตามกฎหมาย
    if (SALES_DOC_TYPES[docType].needsVatRegistration && !company.vatRegistered) {
      return badRequest(
        `${company.name} ยังไม่ได้จดทะเบียนภาษีมูลค่าเพิ่ม จึงออก${SALES_DOC_TYPES[docType].labelTh}ไม่ได้ — ` +
          'เปิดสวิตช์ VAT ได้ที่หน้า "ข้อมูลบริษัท + VAT" หรือเลือกออกเป็นใบเสร็จรับเงินแทน'
      );
    }

    const fallbackVat = defaultVatFor(company);
    const vatMode = company.vatRegistered ? (body.vatMode ?? fallbackVat.vatMode) : 'none';
    const vatRate = vatMode === 'none' ? 0 : Number(body.vatRate ?? company.vatRate ?? 7);

    const totals = summariseDocument({
      items,
      discountAmount: body.discountAmount ?? 0,
      vatMode,
      vatRate,
      withholdingRate: body.withholdingRate ?? null,
      depositPercent: body.depositPercent ?? null,
      // ไม่มี % = มัดจำเป็นจำนวนเงิน
      depositAmount: body.depositPercent == null ? body.depositAmount ?? null : null,
      paidAmount: body.paidAmount ?? 0,
    });

    const issueDate = body.issueDate ? new Date(`${body.issueDate}T00:00:00.000Z`) : new Date();

    // สายธุรกิจ: ใช้ที่ส่งมา ถ้าไม่ส่งมาให้เดาจากรายการในใบ (ดู lib/business-line.js)
    // เดาแบบไม่มั่นใจจะเว้นว่างไว้ — ติดป้ายผิดแล้วใบไปโผล่ผิดโมดูลโดยไม่มีใครสังเกต
    // แย่กว่าปล่อยว่างให้คนมาเลือกเอง
    const guessed = detectBusinessLine({ items, notes: body.notes, terms: body.terms });
    const businessLine = isBusinessLine(body.businessLine)
      ? body.businessLine
      : guessed.confident
        ? guessed.line
        : null;

    // เซลผู้ขาย: ใบที่แปลงต่อจากใบเดิมรับเซลและ % ที่ตรึงไว้ของใบต้นทางไปด้วย
    const source = body.convertedFromId
      ? await prisma.salesDocument.findUnique({
          where: { id: body.convertedFromId },
          select: { salesAgentId: true, commissionPercent: true, commissionMode: true },
        })
      : null;
    const agent = await resolveSalesAgent(body.salesAgentId);
    const salesAgentId = agent?.id ?? source?.salesAgentId ?? null;
    // เซลภายนอก: แบบของงานจากฟอร์ม/ใบต้นทาง ไม่ระบุ = ส่งงานให้บริษัทปิดเอง
    const commissionMode = agent ? normaliseMode(agent, body.commissionMode) : (source?.commissionMode ?? null);
    const commissionPercent = agent
      ? agentRate(agent, agent.company, commissionMode)
      : (source?.commissionPercent ?? null);

    // รายการที่ผูกกับสินค้า (ใบเสนอราคาที่จะเปิดบิลต่อใน POS) — ตรวจว่าเป็นสินค้าของบริษัทนี้
    const okItemIds = await validItemIds(company.id, body.items);
    // บัญชีรับโอนที่เลือกบนใบนี้ (ไม่เลือก = บัญชีหลักของบริษัท)
    const bank = await resolveBankChoice(company.id, body.bankAccountId);
    if (bank?.error) return badRequest(bank.error);
    const document = await prisma.$transaction(async (tx) => {
      const docNumber = await nextDocNumber(tx, { company, docType, issueDate });

      const doc = await tx.salesDocument.create({
        data: {
          companyId,
          docType,
          docNumber,
          status: body.status === 'draft' ? 'draft' : 'sent',
          issueDate,
          dueDate: body.dueDate ? new Date(`${body.dueDate}T00:00:00.000Z`) : null,
          validUntil: body.validUntil ? new Date(`${body.validUntil}T00:00:00.000Z`) : null,
          hideIssueDate: body.hideIssueDate === true && BLANK_DATE_DOC_TYPES.includes(docType),
          issuerSnapshot: { ...buildIssuerSnapshot(company), ...(bank ?? {}) },

          customerName: body.customerName.trim(),
          customerTaxId: body.customerTaxId?.trim() || null,
          customerBranch: body.customerBranch?.trim() || null,
          customerAddress: body.customerAddress?.trim() || null,
          customerPhone: body.customerPhone?.trim() || null,
          customerEmail: body.customerEmail?.trim() || null,
          contactPerson: body.contactPerson?.trim() || null,

          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          vatMode,
          vatRate,
          vatBase: totals.vatBase,
          vatAmount: totals.vatAmount,
          grandTotal: totals.grandTotal,
          withholdingRate: totals.withholdingRate,
          withholdingAmount: totals.withholdingAmount,
          netPayable: totals.netPayable,
          depositPercent: body.depositPercent ?? null,
          depositAmount: totals.depositAmount,
          paidAmount: totals.paidAmount,

          businessLine,
          salesAgentId,
          commissionPercent,
          commissionMode,

          notes: body.notes?.trim() || null,
          internalNotes: body.internalNotes?.trim() || null,
          // เงื่อนไขตั้งต้นของบริษัทเป็นของใบเสนอราคา — ชนิดอื่นใช้เฉพาะที่ส่งมา
          terms: body.terms?.trim() || (docType === 'quotation' ? company.quotationTerms : null) || null,
          convertedFromId: body.convertedFromId ?? null,
          sourceSystem: body.sourceSystem ?? 'manual',
          sourceRef: body.sourceRef ?? null,
          createdById: session.sub,

          items: {
            create: totals.lines.map((i, index) => ({
              sortOrder: index,
              name: i.name.trim(),
              description: i.description?.trim() || null,
              quantity: Number(i.quantity ?? 1),
              unitLabel: i.unitLabel?.trim() || 'รายการ',
              unitPrice: Number(i.unitPrice ?? 0),
              discountAmount: Number(i.discountAmount ?? 0),
              lineTotal: i.lineTotal,
              isVatExempt: Boolean(i.isVatExempt),
              itemId: okItemIds.has(i.itemId) ? i.itemId : null,
            })),
          },
        },
        include: { items: true },
      });

      // ใบเสนอราคาที่ออกจากเครื่องคำนวณฟิล์ม — ผูกใบประเมิน (ต้นทุนของงาน) ไว้กับใบนี้
      // ผูกได้ครั้งเดียวและต้องเป็นบริษัทเดียวกัน กันการกดย้อนกลับแล้วออกซ้ำไปผูกทับ
      if (body.filmEstimateId) {
        await tx.filmEstimate.updateMany({
          where: { id: String(body.filmEstimateId), companyId, documentId: null },
          data: { documentId: doc.id },
        });
      }
      return doc;
    });

    await writeAudit({
      session,
      action: 'sales.create',
      entityType: 'sales_document',
      entityId: document.id,
      after: { docNumber: document.docNumber, docType, total: Number(document.grandTotal) },
      companyId,
      request,
    });

    // ยอดไม่เกินวงเงิน → ประทับลายเซ็นผู้มีอำนาจให้เลย ไม่ต้องรออนุมัติ
    await autoApproveSmallDocs({ id: document.id }, { session, request }).catch(() => 0);

    // แจ้งเฉพาะใบเสนอราคาที่ส่งออกแล้ว — ฉบับร่างยังไม่ถึงมือใคร การแจ้งตอนนั้น
    // จะกลายเป็นเสียงรบกวนจากการกดบันทึกระหว่างทำงาน
    if (docType === 'quotation' && document.status !== 'draft') {
      notify(
        'quotation_created',
        companyId,
        quotationCreatedFlex({
          docNumber: document.docNumber,
          customerName: document.customerName,
          amount: Number(document.grandTotal ?? 0),
          issuedBy: session.name,
          documentId: document.id,
        }),
        { referenceType: 'sales_document', referenceId: document.id }
      ).catch(() => {});
    }

    return created({ document });
  } catch (err) {
    console.error('[api/sales POST]', err);
    return serverError();
  }
}

/** เซลที่เลือกมาจากฟอร์ม — ต้องยังใช้งานอยู่ ไม่งั้นถือว่าไม่ได้เลือก */
async function resolveSalesAgent(id) {
  if (!id) return null;
  return prisma.salesAgent.findFirst({
    where: { id: String(id), isActive: true },
    include: { company: { select: { commissionInternalPercent: true, commissionExternalPercent: true, commissionExternalClosedPercent: true, commissionInternalTiers: true } } },
  });
}
