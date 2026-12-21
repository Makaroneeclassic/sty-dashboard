/**
 * GET   /api/sales/:id — เอกสารพร้อมรายการ
 * PATCH /api/sales/:id — { action }
 *
 *   send      ทำเครื่องหมายว่าส่งให้ลูกค้าแล้ว
 *   share     เปิดลิงก์แชร์ให้ลูกค้าเซ็นรับ — คืน URL เต็มกลับมา **ครั้งเดียว**
 *   unshare   ปิดลิงก์
 *   confirm   ยืนยันใบเสนอราคาแทนลูกค้า (ตกลงกันทางโทรศัพท์/แชท)
 *   approve   เจ้าของ/ผู้บริหารอนุมัติ — ประทับลายเซ็นผู้มีอำนาจ (lib/sales-approval.js)
 *   toInvoice ออกใบแจ้งหนี้จากใบเสนอราคาที่ลูกค้ายืนยันแล้ว
 *   convert   แปลงใบเสนอราคาที่ลูกค้ายืนยันแล้ว เป็นใบเสร็จ/ใบกำกับภาษี
 *   markPaid  บันทึกการชำระเงินแบบครั้งเดียวจบ (การรับเป็นงวดอยู่ที่ /payments)
 *   cancel    ยกเลิกเอกสาร
 *
 * ลิงก์แชร์เก็บเฉพาะ sha256 ของ token — ต่อให้ฐานข้อมูลรั่ว ลิงก์ที่ยังไม่หมดอายุ
 * ก็เปิดไม่ได้ถ้าไม่มี token ตัวจริง
 */

import { prisma } from '@/lib/db';
import { reverseStock } from '@/lib/stock-ledger';
import { SALES_ISSUE_VIA_POS, POS_ONLY_MESSAGE, posFromQuotation, posBillable } from '@/lib/pos';
import { authorize, can, crossCompany } from '@/lib/session';
import { generateOpaqueToken, sha256 } from '@/lib/auth';
import { SALES_DOC_TYPES, CUSTOMER_SIGN_TYPES, summariseDocument, BLANK_DATE_DOC_TYPES } from '@/lib/tax';
import { isBusinessLine } from '@/lib/business-line';
import { agentRate } from '@/lib/commission';
import { normaliseMode } from '@/lib/commission-tiers';
import { editability, snapshotDocument } from '@/lib/sales-edit';
import { convertQuotation } from '@/lib/sales-convert';
import { autoApproveSmallDocs } from '@/lib/sales-auto-approve';
import { AUTO_APPROVE_LIMIT, autoApprovable, EXEC_SIGNATURE_DOC_TYPES, executiveSignatureGate, requiresExecutiveSignature } from '@/lib/sales-approval';
import { notify } from '@/lib/notify';
import { quotationAcceptedFlex } from '@/lib/flex';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';
import { validItemIds } from '@/lib/product-lookup';
import { resolveBankChoice } from '@/lib/company-banks';

const SHARE_TTL_DAYS = 60;

async function load(id) {
  return prisma.salesDocument.findUnique({
    where: { id },
    include: {
      items: { orderBy: { sortOrder: 'asc' } },
      company: true,
      partner: { select: { creditDays: true } },
      createdBy: { select: { fullName: true } },
      approvedBy: { select: { fullName: true } },
      convertedTo: { select: { id: true, docNumber: true, docType: true, status: true } },
    },
  });
}

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'sales.view');
  if (response) return response;

  const { id } = await params;
  const doc = await load(id);
  if (!doc || doc.deletedAt) return notFound('ไม่พบเอกสารนี้');
  if (!canSee(session, doc)) return forbidden();
  return ok({ document: doc });
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'sales.view');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  const action = body?.action;

  try {
    const doc = await load(id);
    if (!doc || doc.deletedAt) return notFound('ไม่พบเอกสารนี้');
    if (!canSee(session, doc)) return forbidden();

    switch (action) {
      // ---------------------------------------------------------------------
      /**
       * แก้ไขใบเสนอราคา
       *
       * เลขที่เอกสาร บริษัทผู้ออก และชนิดเอกสารแก้ไม่ได้ — สามอย่างนี้คือ "ตัวตน"
       * ของใบ ถ้าเปลี่ยนได้ ใบเดิมที่ลูกค้าถืออยู่จะกลายเป็นคนละใบโดยไม่มีร่องรอย
       * ต้องการเปลี่ยนให้ยกเลิกแล้วออกใหม่
       *
       * ยอดเงินคำนวณใหม่ทั้งชุดด้วย summariseDocument() ตัวเดียวกับตอนออกเอกสาร
       * และรายการเก่าถูกลบทิ้งแล้วเขียนใหม่ — ง่ายกว่าไล่จับคู่ทีละแถวและไม่มีทาง
       * เหลือแถวค้างที่ไม่มีใครอ้างถึง
       */
      case 'update': {
        const gate = editability(doc, {
          edit: can(session, 'sales.edit'),
          issue: can(session, 'sales.issue'),
        });
        if (!gate.ok) return forbidden(gate.reason);

        const reason = String(body?.reason ?? '').trim();
        if (gate.needsReason && !reason) {
          return badRequest('ใบที่ลูกค้ายืนยันแล้ว ต้องระบุเหตุผลที่แก้ไข');
        }

        if (!body?.customerName?.trim()) return badRequest('กรุณากรอกชื่อลูกค้า');
        const items = Array.isArray(body.items) ? body.items.filter((i) => i?.name?.trim()) : [];
        if (items.length === 0) return badRequest('กรุณาเพิ่มรายการอย่างน้อย 1 รายการ');

        // บริษัทที่ไม่ได้จด VAT บังคับเป็นไม่มี VAT เหมือนตอนออกเอกสาร
        const vatMode = doc.company.vatRegistered ? (body.vatMode ?? doc.vatMode) : 'none';
        const vatRate = vatMode === 'none' ? 0 : Number(body.vatRate ?? doc.vatRate ?? 7);

        const totals = summariseDocument({
          items,
          discountAmount: body.discountAmount ?? 0,
          vatMode,
          vatRate,
          withholdingRate: body.withholdingRate ?? null,
          depositPercent: body.depositPercent ?? null,
          // ไม่มี % = มัดจำเป็นจำนวนเงิน
          depositAmount: body.depositPercent == null ? body.depositAmount ?? null : null,
          paidAmount: Number(doc.paidAmount ?? 0),
        });

        // เงินที่รับมาแล้วต้องไม่มากกว่ายอดใหม่ ไม่งั้นใบจะกลายเป็น "รับเกิน" แบบเงียบ ๆ
        const received = Number(doc.paidAmount ?? 0);
        if (received > 0 && totals.netPayable < received - 0.01) {
          return badRequest(
            `ยอดใหม่ (${totals.netPayable.toFixed(2)}) น้อยกว่าเงินที่รับมาแล้ว (${received.toFixed(2)}) — ` +
              'ถ้าลดยอดจริงต้องคืนเงินหรือลบรายการรับเงินก่อน'
          );
        }

        const line = body.businessLine ?? doc.businessLine;
        if (line !== null && !isBusinessLine(line)) return badRequest('สายธุรกิจไม่ถูกต้อง');

        const before = snapshotDocument(doc, doc.items);

        // รายการที่ผูกกับสินค้า (ใบเสนอราคาที่จะเปิดบิลต่อใน POS) — ตรวจว่าเป็นสินค้าของบริษัทนี้
        const okItemIds = await validItemIds(doc.companyId, body.items);
        // เปลี่ยนบัญชีรับโอนของใบนี้ — แก้เฉพาะช่องบัญชีใน snapshot หัวบริษัทส่วนอื่นคงเดิม
        const bank = await resolveBankChoice(doc.companyId, body.bankAccountId);
        if (bank?.error) return badRequest(bank.error);
        const updated = await prisma.$transaction(async (tx) => {
          await tx.salesDocumentItem.deleteMany({ where: { documentId: id } });
          return tx.salesDocument.update({
            where: { id },
            data: {
              issueDate: body.issueDate ? new Date(`${body.issueDate}T00:00:00.000Z`) : doc.issueDate,
              dueDate: body.dueDate ? new Date(`${body.dueDate}T00:00:00.000Z`) : null,
              validUntil: body.validUntil ? new Date(`${body.validUntil}T00:00:00.000Z`) : null,
              hideIssueDate: body.hideIssueDate === true && BLANK_DATE_DOC_TYPES.includes(doc.docType),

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
              // ใบแจ้งหนี้ที่รับเงินมาบางส่วน แก้ยอดลงจนเท่าเงินที่รับแล้ว = ชำระครบ
              ...(doc.docType === 'invoice' && received > 0
                ? received >= totals.netPayable - 0.01
                  ? { status: 'paid', paidAt: doc.paidAt ?? new Date() }
                  : { status: 'partial' }
                : {}),

              businessLine: line,
              ...(bank ? { issuerSnapshot: { ...(doc.issuerSnapshot ?? {}), ...bank } } : {}),
              notes: body.notes?.trim() || null,
              internalNotes: body.internalNotes?.trim() || null,
              terms: body.terms?.trim() || null,

              // แก้ใบที่อนุมัติแล้วแต่ยังไม่ถึงลูกค้า = ตัวเลขที่อนุมัติไม่ใช่ชุดนี้แล้ว ต้องอนุมัติใหม่
              ...(requiresExecutiveSignature(doc) && doc.internalSignedAt
                ? {
                    internalSignedAt: null,
                    internalSignerName: null,
                    internalSignerPosition: null,
                    internalSignature: null,
                    internalSignerNote: null,
                    internalSignerIp: null,
                    useDigitalSignature: false,
                  }
                : {}),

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
            include: { items: { orderBy: { sortOrder: 'asc' } } },
          });
        });

        await writeAudit({
          session,
          action: 'sales.update',
          entityType: 'sales_document',
          entityId: id,
          before,
          after: { ...snapshotDocument(updated, updated.items), ...(reason ? { reason } : {}) },
          companyId: doc.companyId,
          request,
        });

        // ยอดไม่เกินวงเงิน → อนุมัติให้เอง · แก้จนเกินวงเงิน → ถูกล้างอนุมัติด้านบนแล้ว ต้องกดอนุมัติใหม่
        await autoApproveSmallDocs({ id }, { session, request }).catch(() => 0);
        return ok({ document: updated });
      }

      // ---------------------------------------------------------------------
      /**
       * เซลผู้ขายและ % ค่าคอมของใบนี้ — เป็นเรื่องภายใน ไม่อยู่บนเอกสารที่ลูกค้าถือ
       * จึงแก้ได้แม้ใบจะออกเลขหรือชำระแล้ว
       *
       * % ตรึงไว้ที่ใบ: ไม่ส่งมา = ใช้เรทของเซล ณ ตอนนี้ · ส่งมา = ตกลงพิเศษเฉพาะงานนี้
       * งานที่ค่าคอมถูกตัดจ่ายไปแล้ว (เข้าสลิป/จ่ายคนนอกแล้ว) แก้ไม่ได้ — ต้องยกเลิกการจ่ายก่อน
       */
      case 'setSalesAgent': {
        if (!can(session, 'sales.edit')) return forbidden();
        const chainIds = [doc.id, doc.convertedFromId].filter(Boolean);
        const settled = await prisma.salesCommission.findFirst({
          where: { OR: [{ documentId: { in: chainIds } }, { chainRootId: { in: chainIds } }] },
          select: { payslipId: true, paidAt: true },
        });
        if (settled) {
          return badRequest(
            settled.payslipId
              ? 'ค่าคอมของงานนี้เข้าสลิปเงินเดือนไปแล้ว จึงเปลี่ยนเซลไม่ได้ — ถ้ารอบยังเปิดอยู่ ให้ฝ่ายบุคคลลบสลิปของเซลคนเดิมก่อน แล้วค่อยเปลี่ยนเซลและคำนวณรอบใหม่'
              : 'ค่าคอมของงานนี้บันทึกจ่ายไปแล้ว — ยกเลิกการบันทึกจ่ายที่หน้าค่าคอมมิชชั่นก่อน'
          );
        }

        const agentId = body?.salesAgentId || null;
        const agent = agentId
          ? await prisma.salesAgent.findFirst({
              where: { id: String(agentId), isActive: true },
              include: { company: { select: { commissionInternalPercent: true, commissionExternalPercent: true, commissionExternalClosedPercent: true, commissionInternalTiers: true } } },
            })
          : null;
        if (agentId && !agent) return badRequest('ไม่พบเซลคนนี้ หรือถูกปิดใช้งานแล้ว');
        // ค่าคอมเซลใช้กับสายฟิล์มดอทคอมเท่านั้น (ใบปลายทางที่แปลงมาจากใบสายฟิล์มก็นับ)
        if (agent) {
          const source = doc.convertedFromId
            ? await prisma.salesDocument.findUnique({ where: { id: doc.convertedFromId }, select: { businessLine: true } })
            : null;
          if (doc.businessLine !== 'film' && source?.businessLine !== 'film') {
            return badRequest('เลือกเซลผู้ขายได้เฉพาะเอกสารสายธุรกิจฟิล์มดอทคอม — เปลี่ยนสายธุรกิจของใบนี้ก่อน');
          }
        }

        let commissionPercent = null;
        // เซลภายนอก: ส่งงานให้บริษัทปิดเอง (referral) หรือเซลปิดราคามาเอง (closed) — เลือกรายงาน
        const commissionMode = agent ? normaliseMode(agent, body?.commissionMode) : null;
        if (agent) {
          const raw = body?.commissionPercent;
          if (raw === '' || raw == null) commissionPercent = agentRate(agent, agent.company, commissionMode);
          else {
            const n = Number(raw);
            if (!Number.isFinite(n) || n < 0 || n > 100) return badRequest('% ค่าคอมต้องอยู่ระหว่าง 0–100');
            commissionPercent = Math.round(n * 100) / 100;
          }
        }

        const updated = await prisma.salesDocument.update({
          where: { id },
          data: { salesAgentId: agent?.id ?? null, commissionPercent, commissionMode },
        });

        await writeAudit({
          session,
          action: 'sales.setSalesAgent',
          entityType: 'sales_document',
          entityId: id,
          before: {
            salesAgentId: doc.salesAgentId,
            commissionPercent: doc.commissionPercent == null ? null : Number(doc.commissionPercent),
          },
          after: { salesAgentId: agent?.id ?? null, agentName: agent?.name ?? null, commissionPercent, commissionMode },
          companyId: doc.companyId,
          request,
        });

        return ok({ document: updated });
      }

      // ---------------------------------------------------------------------
      // เปลี่ยนสายธุรกิจได้ตลอด แม้ใบจะออกเลขไปแล้ว — ไม่กระทบตัวเลขบนเอกสาร
      // มีผลแค่ว่าใบนี้จะขึ้นในรายการเปิดงานของโมดูลไหน ซึ่งเป็นเรื่องภายในล้วน ๆ
      case 'setBusinessLine': {
        if (!can(session, 'sales.edit')) return forbidden();
        const line = body?.businessLine ?? null;
        if (line !== null && !isBusinessLine(line)) return badRequest('สายธุรกิจไม่ถูกต้อง');

        const updated = await prisma.salesDocument.update({
          where: { id },
          data: { businessLine: line },
        });

        await writeAudit({
          session,
          action: 'sales.setBusinessLine',
          entityType: 'sales_document',
          entityId: id,
          before: { businessLine: doc.businessLine },
          after: { businessLine: line },
          companyId: doc.companyId,
          request,
        });

        return ok({ document: updated });
      }

      /**
       * วันที่ให้บริการ — วันรับรู้รายได้ตามเกณฑ์คงค้าง (lib/revenue.js)
       *
       * แก้ได้ตลอดแม้ใบจะชำระแล้ว เพราะไม่ได้อยู่บนตัวเอกสารที่ลูกค้าถือ มีผลแค่ว่า
       * รายงานนับเป็นรายได้เดือนไหน — จำเป็นกับใบที่ไม่ได้ผูกงานรถตู้/หม้อโปรด
       */
      case 'setServiceDate': {
        if (!can(session, 'sales.edit')) return forbidden();
        const raw = body?.serviceDate ?? null;
        if (raw !== null && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return badRequest('รูปแบบวันที่ไม่ถูกต้อง');
        const serviceDate = raw ? new Date(`${raw}T00:00:00.000Z`) : null;

        const updated = await prisma.salesDocument.update({ where: { id }, data: { serviceDate } });

        await writeAudit({
          session,
          action: 'sales.setServiceDate',
          entityType: 'sales_document',
          entityId: id,
          before: { serviceDate: doc.serviceDate ? doc.serviceDate.toISOString().slice(0, 10) : null },
          after: { serviceDate: raw },
          companyId: doc.companyId,
          request,
        });

        return ok({ document: updated });
      }

      // ---------------------------------------------------------------------
      case 'send': {
        if (!can(session, 'sales.issue')) return forbidden();
        const sendGate = executiveSignatureGate(doc, 'ส่งให้ลูกค้า');
        if (!sendGate.ok) return badRequest(sendGate.reason);
        const updated = await prisma.salesDocument.update({
          where: { id },
          // sentAt บันทึกครั้งแรกครั้งเดียว — กดซ้ำไม่ควรทำให้ไทม์ไลน์เลื่อนวัน
          data: { status: 'sent', sentAt: doc.sentAt ?? new Date() },
        });
        return ok({ document: updated });
      }

      // ---------------------------------------------------------------------
      /**
       * ยืนยันใบเสนอราคาแทนลูกค้า
       *
       * ของจริงลูกค้ามักตอบตกลงทางโทรศัพท์หรือแชท ไม่ได้เข้าไปเซ็นในลิงก์ —
       * ถ้าไม่มีทางยืนยันจากฝั่งเรา งานที่ตกลงกันแล้วจะค้างเป็น "ส่งแล้ว" ตลอดไป
       * และเก็บเงินไม่ได้เพราะระบบยังไม่ถือว่าตกลงกัน
       *
       * บันทึกไว้ชัดว่าใครเป็นคนยืนยันและยืนยันด้วยช่องทางไหน เพื่อให้แยกออกจาก
       * ใบที่ลูกค้าเซ็นเองซึ่งมีลายเซ็นและ IP กำกับ
       */
      case 'confirm': {
        if (!can(session, 'sales.issue')) return forbidden();
        if (doc.docType !== 'quotation') return badRequest('ยืนยันได้เฉพาะใบเสนอราคา');
        if (doc.acceptedAt) return badRequest('ใบนี้ยืนยันไปแล้ว');
        if (doc.status === 'cancelled') return badRequest('เอกสารนี้ถูกยกเลิกแล้ว');

        // ใบใหญ่ต้องผ่านผู้บริหารก่อนถึงจะยืนยันได้ (ดู lib/sales-approval.js)
        const confirmGate = executiveSignatureGate(doc, 'ยืนยันใบ');
        if (!confirmGate.ok) return badRequest(confirmGate.reason);

        const now = new Date();
        const channel = body?.channel?.trim() || 'ยืนยันด้วยวาจา/แชท';

        const updated = await prisma.salesDocument.update({
          where: { id },
          data: {
            status: 'accepted',
            acceptedAt: now,
            acceptedByName: body?.acceptedByName?.trim() || doc.customerName,
            acceptedNote: [channel, body?.note?.trim()].filter(Boolean).join(' · '),
            sentAt: doc.sentAt ?? now,
            approvedById: session.sub,
            approvedAt: now,
            // ยืนยันแล้วไม่ต้องเปิดลิงก์ให้เซ็นซ้ำ
            shareEnabled: false,
            shareTokenHash: null,
          },
        });

        await writeAudit({
          session,
          action: 'sales.confirm',
          entityType: 'sales_document',
          entityId: id,
          after: { docNumber: doc.docNumber, channel },
          companyId: doc.companyId,
          request,
        });

        notify(
          'quotation_accepted',
          doc.companyId,
          quotationAcceptedFlex({
            docNumber: doc.docNumber,
            customerName: doc.customerName,
            amount: Number(updated.grandTotal ?? 0),
            acceptedByName: updated.acceptedByName,
            documentId: id,
          }),
          { referenceType: 'sales_document', referenceId: id }
        ).catch(() => {});

        return ok({ document: updated });
      }

      // ---------------------------------------------------------------------
      case 'share': {
        if (!can(session, 'sales.share')) return forbidden();
        /**
         * ใบเสนอราคาให้ลูกค้าเซ็น "ยืนยันสั่งซื้อ" ส่วนใบแจ้งหนี้ให้เซ็น "รับวางบิล"
         *
         * ของจริงลูกค้าหลายรายขอให้ส่งใบแจ้งหนี้ไปเซ็นรับก่อนตั้งเบิก — เดิมทำไม่ได้
         * ต้องปริ้นส่งแล้วสแกนกลับ ซึ่งเป็นงานที่ระบบนี้มีเครื่องมือครบอยู่แล้ว
         */
        // ใบเสร็จ/ใบกำกับภาษีส่งให้ลูกค้าเซ็นรับเอกสารได้ด้วย — ลูกค้าเปิดลิงก์แล้วบันทึก PDF/รูปเก็บไว้เองได้
        if (!CUSTOMER_SIGN_TYPES.includes(doc.docType)) {
          return badRequest('ลิงก์เซ็นรับใช้ไม่ได้กับเอกสารชนิดนี้');
        }

        /**
         * ใบใหญ่ต้องมีลายเซ็นผู้บริหารก่อนถึงจะส่งให้ลูกค้าได้
         *
         * ลิงก์นี้คือใบที่ลูกค้าเปิดดูและกดเซ็นรับ — ถ้าปล่อยออกไปก่อนผู้บริหารเซ็น
         * ลูกค้าอาจเซ็นรับราคาที่ภายในยังไม่อนุมัติ แล้วเราผูกพันไปแล้ว
         * (ลิงก์ให้ผู้บริหารเซ็นเป็นคนละตัว ไม่ถูกกติกานี้บล็อก ไม่งั้นจะตันทั้งวง)
         */
        const shareGate = executiveSignatureGate(doc, 'ส่งลิงก์ให้ลูกค้า');
        if (!shareGate.ok) return badRequest(shareGate.reason);

        const token = generateOpaqueToken(24);
        await prisma.salesDocument.update({
          where: { id },
          data: {
            shareTokenHash: sha256(token),
            shareEnabled: true,
            shareExpiresAt: new Date(Date.now() + SHARE_TTL_DAYS * 86_400_000),
            status: doc.status === 'draft' ? 'sent' : doc.status,
            // แชร์ลิงก์ = ส่งให้ลูกค้าแล้วในทางปฏิบัติ
            sentAt: doc.sentAt ?? new Date(),
          },
        });

        await writeAudit({
          session,
          action: 'sales.share',
          entityType: 'sales_document',
          entityId: id,
          after: { docNumber: doc.docNumber },
          companyId: doc.companyId,
          request,
        });

        const base = (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, '');
        // คืน token ตัวจริงครั้งเดียวตรงนี้ — ฐานข้อมูลเก็บแค่ hash
        return ok({ url: `${base}/q/${token}`, expiresAt: new Date(Date.now() + SHARE_TTL_DAYS * 86_400_000) });
      }

      // ---------------------------------------------------------------------
      /**
       * ติ๊ก/ยกเลิกการใช้ลายเซ็นดิจิทัลของบริษัทบนใบนี้
       *
       * ตั้งได้ทีละใบ ไม่ใช่ตั้งครั้งเดียวแล้วแปะทุกใบ — ใบที่ต้องการหลักฐานว่าใคร
       * เป็นคนอนุมัติจริงต้องใช้ลิงก์ให้ผู้บริหารเซ็นแทน คนออกเอกสารจึงต้องเลือกเอง
       */
      case 'digitalSignature': {
        if (!can(session, 'sales.edit')) return forbidden();

        /**
         * ใบเสนอราคา/ใบแจ้งหนี้ที่ยังรออนุมัติ ติ๊กลายเซ็นเองไม่ได้ — ลายเซ็นบนใบพวกนี้
         * หมายถึง "ผู้บริหารอนุมัติแล้ว" ต้องมาจากปุ่มอนุมัติเท่านั้น
         */
        if (requiresExecutiveSignature(doc)) {
          return badRequest('ใบนี้ใช้ปุ่ม "อนุมัติ" แทน — ลายเซ็นผู้มีอำนาจจะขึ้นเมื่อเจ้าของหรือผู้บริหารอนุมัติ');
        }

        const use = body?.use === true;
        if (use) {

          const company = await prisma.company.findUnique({
            where: { id: doc.companyId },
            select: { signatureKey: true },
          });
          if (!company?.signatureKey) {
            return badRequest(
              'บริษัทนี้ยังไม่ได้อัปโหลดไฟล์ลายเซ็น — ตั้งได้ที่หน้า "ข้อมูลบริษัท + VAT" แถบหัวเอกสาร'
            );
          }
          /**
           * เอกสารเก่าที่ snapshot ไว้ตอนยังไม่มีลายเซ็น จะไม่มี signatureKey ในตัวมันเอง
           * ต้องเติมเข้าไปตอนติ๊ก ไม่งั้นติ๊กแล้วไม่มีอะไรขึ้น โดยไม่มีอะไรบอกว่าทำไม
           */
          if (!doc.issuerSnapshot?.signatureKey) {
            await prisma.salesDocument.update({
              where: { id },
              data: { issuerSnapshot: { ...(doc.issuerSnapshot ?? {}), signatureKey: company.signatureKey } },
            });
          }
        }

        await prisma.salesDocument.update({ where: { id }, data: { useDigitalSignature: use } });
        await writeAudit({
          session,
          action: 'sales.signature.digital',
          entityType: 'sales_document',
          entityId: id,
          after: { docNumber: doc.docNumber, useDigitalSignature: use },
          companyId: doc.companyId,
          request,
        });
        return ok({
          useDigitalSignature: use,
          message: use ? 'ใส่ลายเซ็นดิจิทัลบนเอกสารแล้ว' : 'เอาลายเซ็นดิจิทัลออกแล้ว',
        });
      }

      // ---------------------------------------------------------------------
      /**
       * อนุมัติใบเสนอราคา / ใบแจ้งหนี้ — ทุกใบ ไม่จำกัดวงเงิน
       *
       * ประทับลายเซ็นผู้มีอำนาจของบริษัท (ไฟล์ที่อัปโหลดไว้ในหน้าข้อมูลบริษัท) ชื่อใต้
       * ลายเซ็นเป็นผู้มีอำนาจลงนามของบริษัท เพราะลายเซ็นเป็นของคนนั้น — ส่วนคนที่กด
       * อนุมัติจริงบันทึกไว้ใน internalSignerNote และ audit log
       */
      case 'approve': {
        if (!can(session, 'sales.approve')) return forbidden('อนุมัติได้เฉพาะเจ้าของและผู้บริหาร');
        if (!EXEC_SIGNATURE_DOC_TYPES.includes(doc.docType)) {
          return badRequest('อนุมัติได้เฉพาะใบเสนอราคาและใบแจ้งหนี้');
        }
        if (doc.status === 'cancelled') return badRequest('เอกสารนี้ถูกยกเลิกแล้ว');
        if (doc.internalSignedAt) return badRequest('ใบนี้อนุมัติไปแล้ว');
        if (!doc.company.signatureKey) {
          return badRequest(
            'บริษัทนี้ยังไม่ได้อัปโหลดลายเซ็นผู้มีอำนาจ — ตั้งได้ที่หน้า "ข้อมูลบริษัท + VAT" แถบหัวเอกสาร แล้วกลับมากดอนุมัติอีกครั้ง'
          );
        }

        const approver = await prisma.user.findUnique({ where: { id: session.sub }, select: { fullName: true } });
        const now = new Date();
        const updated = await prisma.salesDocument.update({
          where: { id },
          data: {
            internalSignedAt: now,
            internalSignerName: doc.company.authorizedSigner || null,
            internalSignerPosition: doc.company.signerPosition || null,
            internalSignature: null,
            internalSignerIp: null,
            internalSignerNote: `อนุมัติในระบบโดย ${approver?.fullName ?? 'ผู้บริหาร'}`,
            useDigitalSignature: true,
            // ใบที่ snapshot หัวบริษัทไว้ก่อนอัปโหลดลายเซ็น ต้องเติมไฟล์ลายเซ็นเข้าไป ไม่งั้นอนุมัติแล้วช่องเซ็นว่าง
            issuerSnapshot: { ...(doc.issuerSnapshot ?? {}), signatureKey: doc.company.signatureKey },
            // อนุมัติในระบบแล้ว ลิงก์ให้ไปเซ็นที่ค้างอยู่ไม่ต้องใช้อีก
            approvalEnabled: false,
            approvalTokenHash: null,
            approvalExpiresAt: null,
          },
        });

        await writeAudit({
          session,
          action: 'sales.approve',
          entityType: 'sales_document',
          entityId: id,
          after: { docNumber: doc.docNumber, grandTotal: Number(doc.grandTotal ?? 0) },
          companyId: doc.companyId,
          request,
        });
        return ok({ document: updated, message: `อนุมัติ ${doc.docNumber} แล้ว` });
      }

      // ---------------------------------------------------------------------
      /**
       * ออกใบแจ้งหนี้จากใบเสนอราคา — ใบเสนอราคา → ใบแจ้งหนี้ → ใบเสร็จ (ที่ POS)
       *
       * ใบแจ้งหนี้แค่เรียกเก็บเงิน ไม่ตัดสต็อก — สต็อกตัดตอนเปิดบิลใบเสร็จที่ POS
       * รายการจึงต้องผูกสินค้าตามมาด้วย (itemId) ไม่งั้นโหลดเข้า POS ไม่ได้
       *
       * ราคาเดียวกับใบเสนอราคาที่อนุมัติแล้ว → ใบแจ้งหนี้ได้การอนุมัติตามมาด้วย
       * ไม่ต้องให้ผู้บริหารกดซ้ำกับตัวเลขชุดเดิม
       */
      case 'toInvoice': {
        if (!can(session, 'sales.issue')) return forbidden();
        if (doc.docType !== 'quotation') return badRequest('ออกใบแจ้งหนี้ได้จากใบเสนอราคาเท่านั้น');
        if (doc.status === 'cancelled') return badRequest('เอกสารนี้ถูกยกเลิกแล้ว');
        if (!doc.acceptedAt) return badRequest('ใบเสนอราคาต้องได้รับการยืนยันจากลูกค้าก่อน ถึงจะออกใบแจ้งหนี้ได้');
        if (doc.convertedTo.some((c) => c.status !== 'cancelled')) {
          return badRequest('ใบเสนอราคานี้ออกใบแจ้งหนี้หรือเปิดบิลไปแล้ว');
        }

        const invoice = await prisma.$transaction((tx) =>
          convertQuotation(tx, doc, {
            targetType: 'invoice',
            userId: session.sub,
            paidAmount: Number(doc.paidAmount ?? 0),
          })
        );

        await writeAudit({
          session,
          action: 'sales.toInvoice',
          entityType: 'sales_document',
          entityId: invoice.id,
          after: { from: doc.docNumber, to: invoice.docNumber },
          companyId: doc.companyId,
          request,
        });
        await autoApproveSmallDocs({ id: invoice.id }, { session, request }).catch(() => 0);
        return ok({ document: invoice });
      }

      // ---------------------------------------------------------------------
      /**
       * สร้างลิงก์ให้ผู้บริหารเซ็น — คนละ token กับลิงก์ของลูกค้า
       *
       * แยกกันเพื่อให้ปิดฝั่งใดฝั่งหนึ่งได้อิสระ และเพื่อไม่ให้ลูกค้าที่ได้ลิงก์ของตัวเอง
       * ไปกดเซ็นในช่อง "ผู้มีอำนาจลงนาม" ของบริษัทได้
       */
      case 'approvalLink': {
        // ลิงก์นี้เซ็นแทนการอนุมัติ — สร้างได้เฉพาะคนที่อนุมัติเองได้ ไม่งั้นพนักงานสร้างแล้วเซ็นเองได้
        if (!can(session, 'sales.approve')) return forbidden('อนุมัติได้เฉพาะเจ้าของและผู้บริหาร');
        /**
         * เปิดให้ใบแจ้งหนี้ด้วย ไม่ใช่แค่ใบเสนอราคา
         *
         * ใบแจ้งหนี้ยอดใหญ่ต้องมีลายเซ็นผู้บริหารเหมือนกัน (ดู lib/sales-approval.js)
         * ถ้าสร้างลิงก์ให้เซ็นไม่ได้ ใบพวกนั้นจะพิมพ์ไม่ได้และออกไฟล์ไม่ได้ตลอดไป
         */
        if (!EXEC_SIGNATURE_DOC_TYPES.includes(doc.docType)) {
          return badRequest('ลิงก์ให้ผู้บริหารเซ็นใช้ได้กับใบเสนอราคาและใบแจ้งหนี้เท่านั้น');
        }
        if (doc.status === 'cancelled') return badRequest('เอกสารนี้ถูกยกเลิกแล้ว');

        const token = generateOpaqueToken(24);
        const expiresAt = new Date(Date.now() + SHARE_TTL_DAYS * 86_400_000);
        await prisma.salesDocument.update({
          where: { id },
          data: {
            approvalTokenHash: sha256(token),
            approvalEnabled: true,
            approvalExpiresAt: expiresAt,
          },
        });

        await writeAudit({
          session,
          action: 'sales.signature.request',
          entityType: 'sales_document',
          entityId: id,
          after: { docNumber: doc.docNumber },
          companyId: doc.companyId,
          request,
        });

        const base = (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, '');
        return ok({ url: `${base}/s/${token}`, expiresAt });
      }

      // ---------------------------------------------------------------------
      case 'revokeApprovalLink': {
        if (!can(session, 'sales.share')) return forbidden();
        await prisma.salesDocument.update({
          where: { id },
          data: { approvalEnabled: false, approvalTokenHash: null, approvalExpiresAt: null },
        });
        return ok({ success: true });
      }

      // ---------------------------------------------------------------------
      /** ลบลายเซ็นผู้บริหารที่เซ็นไปแล้ว — เซ็นผิดใบหรือเซ็นผิดคน ต้องแก้ได้ */
      case 'clearInternalSignature': {
        if (!can(session, 'sales.approve')) return forbidden('ยกเลิกการอนุมัติได้เฉพาะเจ้าของและผู้บริหาร');
        // ยอดไม่เกินวงเงินระบบอนุมัติเองตามกติกา — ล้างไปก็ถูกประทับกลับทันที ไม่ต้องให้กด
        if (requiresExecutiveSignature(doc) && autoApprovable(doc)) {
          return badRequest(`ใบนี้ยอดไม่เกิน ${AUTO_APPROVE_LIMIT.toLocaleString('th-TH')} บาท ระบบอนุมัติให้อัตโนมัติ — ถ้าไม่ต้องการให้ออก ให้ยกเลิกใบแทน`);
        }
        await prisma.salesDocument.update({
          where: { id },
          data: {
            // ใบที่ต้องอนุมัติ: ลายเซ็นมากับการอนุมัติ ยกเลิกแล้วต้องหายไปด้วย
            ...(EXEC_SIGNATURE_DOC_TYPES.includes(doc.docType) ? { useDigitalSignature: false } : {}),
            internalSignedAt: null,
            internalSignerName: null,
            internalSignerPosition: null,
            internalSignature: null,
            internalSignerNote: null,
            internalSignerIp: null,
          },
        });
        await writeAudit({
          session,
          action: 'sales.signature.clear',
          entityType: 'sales_document',
          entityId: id,
          before: { signedBy: doc.internalSignerName, signedAt: doc.internalSignedAt },
          companyId: doc.companyId,
          request,
        });
        return ok({ message: 'ลบลายเซ็นผู้บริหารออกจากเอกสารแล้ว' });
      }

      // ---------------------------------------------------------------------
      case 'unshare': {
        if (!can(session, 'sales.share')) return forbidden();
        await prisma.salesDocument.update({
          where: { id },
          data: { shareEnabled: false, shareTokenHash: null, shareExpiresAt: null },
        });
        return ok({ success: true });
      }

      // ---------------------------------------------------------------------
      case 'convert': {
        if (!can(session, 'sales.issue')) return forbidden();
        /**
         * แปลงได้จากใบเสนอราคาและใบแจ้งหนี้
         *
         * ใบแจ้งหนี้ที่เก็บเงินครบแล้วต้องออกใบเสร็จให้ลูกค้า — เดิมทำได้ทางเดียวคือ
         * ไปออกใบใหม่แล้วพิมพ์รายการซ้ำเองทั้งใบ ซึ่งทั้งเสียเวลาและเสี่ยงพิมพ์ไม่ตรง
         * กับใบที่เก็บเงินไปแล้ว
         *
         * บังคับว่าต้องชำระครบก่อน — ใบเสร็จรับเงินคือหลักฐานว่าได้รับเงินแล้ว
         * ออกให้ทั้งที่ยังเก็บไม่ครบคือการออกหลักฐานเท็จ
         */
        if (doc.docType !== 'quotation' && doc.docType !== 'invoice') {
          return badRequest('แปลงได้เฉพาะใบเสนอราคาและใบแจ้งหนี้');
        }
        // ใบเสนอราคาต้องเปิดบิลที่ POS เพื่อตัดสต็อก — แปลงตรงนี้ได้ใบเสร็จที่ไม่ตัดสต็อก
        // ใบแจ้งหนี้ที่ยังไม่ตัดสต็อก (ออกจากใบเสนอราคา/ฟอร์ม) ก็เหมือนกัน — ใบเสร็จต้องออกที่ POS
        if (posBillable(doc)) {
          return badRequest(`${POS_ONLY_MESSAGE} — กด "เปิดบิลใน POS" ที่เอกสารนี้`, { redirect: posFromQuotation(doc.id) });
        }
        if (doc.convertedTo.length > 0) {
          return badRequest(
            doc.docType === 'quotation' ? 'ใบเสนอราคานี้ถูกแปลงไปแล้ว' : 'ใบแจ้งหนี้นี้ออกใบเสร็จไปแล้ว'
          );
        }
        if (doc.docType === 'invoice' && Number(doc.paidAmount ?? 0) < Number(doc.netPayable) - 0.01) {
          return badRequest('ออกใบเสร็จได้เมื่อลูกค้าชำระครบแล้วเท่านั้น');
        }
        if (doc.status === 'cancelled') return badRequest('เอกสารที่ยกเลิกแล้วแปลงไม่ได้');

        const targetType = body.targetType ?? (doc.company.vatRegistered ? 'receipt_tax_invoice' : 'receipt');
        if (SALES_DOC_TYPES[targetType]?.needsVatRegistration && !doc.company.vatRegistered) {
          return badRequest('บริษัทนี้ยังไม่ได้จดทะเบียน VAT จึงออกใบกำกับภาษีไม่ได้');
        }

        // ใช้ตัวเดียวกับที่ระบบออกใบเสร็จอัตโนมัติตอนรับเงินครบ (lib/sales-convert.js)
        // ใบที่คนกดออกเองกับที่ระบบออกให้จึงหน้าตาเหมือนกันเป๊ะ
        const converted = await prisma.$transaction((tx) =>
          convertQuotation(tx, doc, {
            targetType,
            userId: session.sub,
            paidAmount: Number(doc.paidAmount ?? 0),
          })
        );

        await writeAudit({
          session,
          action: 'sales.convert',
          entityType: 'sales_document',
          entityId: converted.id,
          after: { from: doc.docNumber, to: converted.docNumber },
          companyId: doc.companyId,
          request,
        });

        return ok({ document: converted });
      }

      // ---------------------------------------------------------------------
      case 'markPaid': {
        if (!can(session, 'sales.issue')) return forbidden();
        const paidAmount = Number(body.paidAmount ?? doc.netPayable);
        const fullyPaid = paidAmount >= Number(doc.netPayable) - 0.01;

        const updated = await prisma.salesDocument.update({
          where: { id },
          data: {
            paidAmount,
            status: fullyPaid ? 'paid' : 'partial',
            paymentMethod: body.paymentMethod ?? null,
            paymentRef: body.paymentRef?.trim() || null,
            paidAt: new Date(),
          },
        });
        return ok({ document: updated });
      }

      // ---------------------------------------------------------------------
      case 'cancel': {
        if (!can(session, 'sales.void')) {
          return forbidden('ยกเลิกเอกสารที่ออกแล้วได้เฉพาะระดับบริหารขึ้นไป');
        }
        if (!body?.reason?.trim()) return badRequest('กรุณาระบุเหตุผลที่ยกเลิก');

        // บิลที่มีใบลดหนี้ (รับคืนสินค้า) อยู่ — ยกเลิกบิลตรง ๆ จะคืนสต็อกซ้ำกับที่ใบลดหนี้คืนไปแล้ว
        const activeCredit = await prisma.salesDocument.count({
          where: { convertedFromId: doc.id, docType: 'credit_note', status: { not: 'cancelled' } },
        });
        if (activeCredit) return badRequest('บิลนี้มีใบลดหนี้อยู่ — ยกเลิกใบลดหนี้ก่อน แล้วค่อยยกเลิกบิล');

        // บิลที่ตัดสต็อกไปแล้ว (POS / ใบลดหนี้) ต้องคืนสต็อกในทรานแซกชันเดียวกับการยกเลิก
        const updated = await prisma.$transaction(async (tx) => {
          if (doc.stockPosted) {
            await reverseStock(tx, {
              companyId: doc.companyId,
              sourceDocType: 'sales_document',
              sourceDocId: doc.id,
              reference: `ยกเลิก ${doc.docNumber}`,
              note: body.reason.trim().slice(0, 500),
              createdById: session.sub,
            });
          }
          // ใบลดหนี้ที่ไปหักยอดค้างของบิลขายเชื่อ — เอายอดที่หักไว้ออก
          if (doc.docType === 'credit_note' && doc.convertedFromId) {
            const applied = await tx.salesPayment.findMany({
              where: { documentId: doc.convertedFromId, kind: 'credit_note', reference: doc.docNumber },
            });
            if (applied.length) {
              const total = applied.reduce((n, p) => n + Number(p.amount), 0);
              await tx.salesPayment.deleteMany({ where: { id: { in: applied.map((p) => p.id) } } });
              const original = await tx.salesDocument.findUnique({ where: { id: doc.convertedFromId } });
              const paid = Math.max(0, Math.round((Number(original.paidAmount) - total) * 100) / 100);
              await tx.salesDocument.update({
                where: { id: original.id },
                data: { paidAmount: paid, status: paid <= 0 ? 'sent' : paid < Number(original.grandTotal) ? 'partial' : 'paid' },
              });
            }
          }
          return tx.salesDocument.update({
            where: { id },
            data: {
              status: 'cancelled',
              stockPosted: false,
              internalNotes: [doc.internalNotes, `ยกเลิก: ${body.reason.trim()}`].filter(Boolean).join('\n'),
              shareEnabled: false,
              shareTokenHash: null,
            },
          });
        });

        await writeAudit({
          session,
          action: 'sales.cancel',
          entityType: 'sales_document',
          entityId: id,
          before: { status: doc.status },
          after: { status: 'cancelled', reason: body.reason.trim() },
          companyId: doc.companyId,
          request,
        });

        return ok({ document: updated });
      }

      default:
        return badRequest('การกระทำไม่ถูกต้อง');
    }
  } catch (err) {
    return routeError('[api/sales/:id PATCH]', err);
  }
}

/**
 * แตะใบของบริษัทอื่นได้ไหม
 *
 * ตัดสินจาก **ขอบเขตของสิทธิ์** ไม่ใช่ตำแหน่ง — คนที่ถูกตั้งสิทธิ์ "ดูเอกสารขาย
 * ทุกบริษัท" ไว้ที่แท็บบัญชีและสิทธิ์ ต้องเปิดใบของบริษัทในเครือได้จริง
 */
function canSee(session, doc) {
  if (crossCompany(session, 'sales.view')) return true;
  return doc.companyId === session.companyId;
}
