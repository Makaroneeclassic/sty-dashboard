/**
 * GET   /api/catering/orders/:id — ออเดอร์พร้อมรายการ ต้นทุน ประวัติ และสถานะถัดไปที่ทำได้
 * PATCH /api/catering/orders/:id — { action: 'status' | 'consume' | 'reverseUsage' |
 *                                     'finalize' | 'payment' | 'addCost' | 'updateCost' | 'removeCost' }
 *
 * รวมทุกการกระทำไว้ที่ปลายทางเดียวเพราะทั้งหมดคือ "ทำอะไรกับออเดอร์ใบนี้"
 * และทุกอย่างต้องโหลดออเดอร์กับตรวจสิทธิ์ชุดเดียวกันก่อนเสมอ
 */

import { prisma } from '@/lib/db';
import { withDocumentPayments, summariseOrder } from '@/lib/catering';

import {
  findUsableDocuments,
  linkDocumentsToJob,
  pickableCompanyIds,
} from '@/lib/quotation-source';
import { resolveCreator } from '@/lib/created-by';
import { authorize, ownsCompany } from '@/lib/session';
import { roleAllowed, safeParseRoles, OTHER_COST_TYPES } from '@/lib/catering-workflow';
import {
  CateringError,
  changeOrderStatus,
  consumeForOrder,
  reverseOrderUsage,
  finalizeOrder,
  recordPayment,
  recomputeOrderCosts,
  closingStatus,
  autoCloseIfReady,
  linkMenus,
} from '@/lib/catering-ops';
import { notify } from '@/lib/notify';
import { cateringOrderClosedFlex } from '@/lib/flex';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, fail, readJson, routeError } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'catering.view');
  if (response) return response;

  const { id } = await params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId)) return notFound('ไม่พบออเดอร์นี้');

  try {
    const order = await prisma.ctrOrder.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
        currentStatus: true,
        items: { orderBy: { sortOrder: 'asc' } },
        materialUsage: {
          include: {
            material: { select: { name: true, baseUnit: true } },
            lot: { select: { lotNumber: true, expiryDate: true } },
          },
          orderBy: { usedAt: 'asc' },
        },
        otherCostRows: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' } },
        payments: { orderBy: { paidAt: 'desc' } },
        statusHistory: {
          include: {
            fromStatus: { select: { nameTh: true, code: true } },
            toStatus: { select: { nameTh: true, code: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!order || order.deletedAt) return notFound('ไม่พบออเดอร์นี้');
    if (!ownsCompany(session, order.companyId, 'catering.view')) return forbidden();

    // สถานะถัดไปที่ทำได้จริงด้วยสิทธิ์ของคนที่กำลังดูอยู่ — หน้าจอจะได้แสดงเฉพาะ
    // ปุ่มที่กดผ่าน ไม่ใช่แสดงทั้งหมดแล้วค่อยโดนปฏิเสธ
    const transitions = await prisma.ctrOrderStatusTransition.findMany({
      where: { companyId: order.companyId, fromStatusId: order.currentStatusId },
      include: { },
    });
    const targets = await prisma.ctrOrderStatus.findMany({
      where: { id: { in: transitions.map((t) => t.toStatusId) } },
      orderBy: { sortOrder: 'asc' },
    });
    const targetById = new Map(targets.map((t) => [t.id, t]));

    const nextStatuses = transitions
      .map((t) => {
        const target = targetById.get(t.toStatusId);
        if (!target) return null;
        return {
          code: target.code,
          nameTh: target.nameTh,
          colorHex: target.colorHex,
          sortOrder: target.sortOrder,
          requiresNote: t.requiresNote,
          allowed: roleAllowed({ roles: safeParseRoles(t.requiredRoleCodes) }, session.role),
          description: t.description,
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    /**
     * เช็กลิสต์ปิดงาน — คิดที่เซิร์ฟเวอร์ด้วยกติกาเดียวกับตัวปิดอัตโนมัติ
     * หน้าจอจึงไม่มีทางแสดงว่า "ครบแล้ว" ในขณะที่ระบบยังไม่ยอมปิด
     */
    // ผู้เปิดออเดอร์ — ออเดอร์เก่าไม่มีคอลัมน์นี้ อ่านย้อนจาก Audit Log ให้
    const creator = await resolveCreator({
      userId: order.createdById,
      action: 'catering.order.create',
      entityId: order.id,
      // ออเดอร์ที่เปิดก่อนแก้บั๊ก audit ไม่มี entityId — ค้นจากเลขที่ออเดอร์แทน
      match: { key: 'orderNumber', value: order.orderNumber },
      // เลขที่ออเดอร์ซ้ำได้ (ใบที่ลบไปคืนเลขให้ใบใหม่) — เลือกแถวที่ใกล้เวลาสร้างที่สุด
      near: order.createdAt,
    });

    // เอกสารที่ผูกกับออเดอร์นี้ — ฟอร์มแก้ไขต้องติ๊กค้างไว้ให้ตรงกับของจริง
    const links = await prisma.salesDocumentJobLink.findMany({
      where: { jobType: 'catering_order', jobId: String(order.id) },
      select: { documentId: true },
    });

    return ok({
      // ยอดชำระของงานที่มีใบเสนอราคาอ่านสดจากเอกสาร ไม่ใช่สำเนาที่ค้างในออเดอร์
      order: {
        ...(await withDocumentPayments(order)),
        createdByName: creator?.name ?? null,
        documentIds: links.map((l) => l.documentId),
      },
      nextStatuses,
      costTypes: OTHER_COST_TYPES,
      closing: await closingStatus(prisma, orderId),
    });
  } catch (err) {
    return routeError('[api/catering/orders/:id GET]', err);
  }
}


/** เอกสารใบแรกที่ผูกกับออเดอร์ — ใช้ดูโหมด VAT ตอนคิดยอดใหม่ */
async function headDocumentOf(orderId) {
  const link = await prisma.salesDocumentJobLink.findFirst({
    where: { jobType: 'catering_order', jobId: String(orderId) },
    orderBy: { createdAt: 'asc' },
    select: { documentId: true },
  });
  if (!link) return null;
  return prisma.salesDocument.findUnique({
    where: { id: link.documentId },
    select: { vatMode: true },
  });
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const { id } = await params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId)) return notFound('ไม่พบออเดอร์นี้');

  const body = await readJson(request);
  const action = body?.action;

  try {
    const order = await prisma.ctrOrder.findUnique({
      where: { id: orderId },
      // แก้ไขออเดอร์ต้องใช้ค่าเดิมมาคิดยอดใหม่ จึงดึงช่องเงินและวันมาด้วย
      select: {
        id: true,
        companyId: true,
        orderNumber: true,
        deletedAt: true,
        finalizedAt: true,
        eventDate: true,
        discountAmount: true,
        vatRate: true,
        paidAmount: true,
      },
    });
    if (!order || order.deletedAt) return notFound('ไม่พบออเดอร์นี้');
    if (!ownsCompany(session, order.companyId, 'catering.manage')) return forbidden();

    switch (action) {
      /**
       * แก้ไขรายละเอียดออเดอร์ — รายการอาหาร · วันเวลาจัดส่ง · เอกสารอ้างอิง
       *
       * ส่งมาเฉพาะช่องที่แก้ (ตัดสินจากการมีอยู่ของคีย์) แบบเดียวกับปลายทางแก้ไขอื่น
       * ในระบบ — ส่งทุกช่องทุกครั้งจะเขียนทับสิ่งที่คนอื่นเพิ่งแก้ระหว่างที่ฟอร์มเปิดค้าง
       *
       * ยอดเงินคิดใหม่ทุกครั้งที่รายการหรือส่วนลด/VAT เปลี่ยน — ไม่รับยอดรวมจาก
       * ฝั่งหน้าเว็บ เพราะตัวเลขเงินต้องมาจากที่เดียวเสมอ
       */
      case 'update': {
        if (order.finalizedAt && body.afterFinalize !== true) {
          return fail(
            'ออเดอร์นี้ปิดงานแล้ว — ตัวเลขถูกล็อกไว้ตามที่บันทึกตอนปิด ถ้าต้องแก้จริงให้ยืนยันอีกครั้ง',
            409
          );
        }

        const data = {};
        if ('eventDate' in body) {
          if (!body.eventDate) return badRequest('กรุณาระบุวันที่ลูกค้าต้องการอาหาร');
          data.eventDate = new Date(`${body.eventDate}T00:00:00.000Z`);
        }
        if ('deliveryDate' in body) {
          // เว้นว่าง = ส่งวันเดียวกับวันงาน (กติกาเดียวกับตอนเปิดออเดอร์)
          data.deliveryDate = body.deliveryDate
            ? new Date(`${body.deliveryDate}T00:00:00.000Z`)
            : (data.eventDate ?? order.eventDate);
        }
        if ('deliveryTime' in body) data.deliveryTime = body.deliveryTime || null;
        if ('requiredByTime' in body) data.requiredByTime = body.requiredByTime || null;
        if ('eventDescription' in body) data.eventDescription = body.eventDescription?.trim() || null;
        if ('notes' in body) data.notes = body.notes?.trim() || null;

        // ---- เอกสารอ้างอิง ----
        let sourceDocs = null;
        if ('documentIds' in body) {
          const companyIds = await pickableCompanyIds(session, 'catering.manage');
          const result = await findUsableDocuments({
            ids: Array.isArray(body.documentIds) ? body.documentIds : [],
            companyIds,
            workLabel: 'ออเดอร์',
            businessLine: 'catering',
            jobType: 'catering_order',
            excludeJobId: order.id,
          });
          if (result.error) return badRequest(result.error);
          sourceDocs = result.docs;
        }

        // ---- รายการอาหาร ----
        let totals = null;
        if ('items' in body) {
          const items = (body.items ?? []).filter(
            (i) => i?.itemName?.trim() && Number(i.quantity) > 0
          );
          if (items.length === 0) return badRequest('ต้องมีรายการอาหารอย่างน้อย 1 รายการ');
          await linkMenus(order.companyId, items);

          /**
           * โหมด VAT ยึดตามเอกสารต้นทางเสมอ (ถ้ามี) ไม่ใช่ค่าที่ส่งมาจากหน้าเว็บ
           * — ใบที่ราคารวม VAT แล้วต้องไม่ถูกบวก 7% ทับอีกรอบตอนแก้ไข
           */
          const headDoc = sourceDocs?.[0] ?? (await headDocumentOf(order.id));
          totals = summariseOrder({
            items,
            discountAmount: 'discountAmount' in body ? body.discountAmount : order.discountAmount,
            vatRate: 'vatRate' in body ? body.vatRate : order.vatRate,
            vatMode: headDoc?.vatMode ?? 'exclusive',
            paidAmount: order.paidAmount,
          });
        }

        const updated = await prisma.$transaction(async (tx) => {
          if (totals) {
            await tx.ctrOrderItem.deleteMany({ where: { orderId: order.id } });
            Object.assign(data, {
              subtotal: totals.subtotal,
              discountAmount: totals.discountAmount,
              vatRate: totals.vatRate,
              vatAmount: totals.vatAmount,
              totalAmount: totals.totalAmount,
              outstandingAmount: totals.outstandingAmount,
              items: {
                create: totals.lines.map((i, index) => ({
                  menuId: i.menuId ? Number(i.menuId) : null,
                  itemName: i.itemName.trim(),
                  description: i.description?.trim() || null,
                  quantity: Number(i.quantity),
                  unitLabel: i.unitLabel?.trim() || 'ชุด',
                  unitPrice: Number(i.unitPrice ?? 0),
                  discountAmount: Number(i.discountAmount ?? 0),
                  lineTotal: i.lineTotal,
                  sortOrder: index,
                })),
              },
            });
          }

          const row = await tx.ctrOrder.update({ where: { id: order.id }, data });

          if (sourceDocs) {
            await linkDocumentsToJob(tx, {
              companyId: order.companyId,
              jobType: 'catering_order',
              jobId: order.id,
              documents: sourceDocs.map((d) => ({ id: d.id, companyId: d.companyId })),
            });
            // salesDocumentId เก็บใบแรกไว้เพื่อความเข้ากันได้กับหน้าจอและรายงานเดิม
            await tx.ctrOrder.update({
              where: { id: order.id },
              data: { salesDocumentId: sourceDocs[0]?.id ?? null },
            });
          }
          return row;
        });

        await writeAudit({
          session,
          action: 'catering.order.update',
          entityType: 'ctr_order',
          entityId: String(order.id),
          after: {
            orderNumber: order.orderNumber,
            items: totals ? totals.lines.length : undefined,
            total: totals ? totals.totalAmount : undefined,
            documents: sourceDocs ? sourceDocs.map((d) => d.docNumber) : undefined,
          },
          companyId: order.companyId,
          request,
        });

        return ok({ order: updated, message: 'บันทึกการแก้ไขแล้ว' });
      }

      case 'status': {
        const result = await changeOrderStatus({
          companyId: order.companyId,
          orderId,
          toCode: body.toStatus,
          session,
          notes: body.notes,
        });
        await writeAudit({
          session,
          action: 'catering.order.status',
          entityType: 'ctr_order',
          before: { status: result.from?.code },
          after: { status: result.to.code, notes: body.notes ?? null },
          companyId: order.companyId,
          request,
        });
        return ok({
          order: result.order,
          message: `เปลี่ยนเป็น "${result.to.nameTh}" แล้ว`,
        });
      }

      /**
       * ตัดสต๊อกเข้าออเดอร์โดยยังไม่ปิดงาน
       *
       * ครัวเบิกของตอนเริ่มทำ ไม่ใช่ตอนปิดงาน — ถ้ารอปิดงานอย่างเดียว ยอดคงเหลือ
       * ในคลังจะสูงกว่าของจริงทั้งวัน แล้วคนสั่งซื้อตัดสินใจจากตัวเลขที่ผิด
       */
      case 'consume': {
        const result = await consumeForOrder({
          companyId: order.companyId,
          orderId,
          materials: body.materials,
          actor: session,
          afterFinalize: body.afterFinalize === true,
        });
        await writeAudit({
          session,
          action: 'catering.order.consume',
          entityType: 'ctr_order',
          after: {
            orderNumber: order.orderNumber,
            materials: (body.materials ?? []).length,
            cost: result.totalCost,
          },
          companyId: order.companyId,
          request,
        });
        const closed = await closeIfDone({ order, session, request });
        return ok({
          order: closed ?? result.order,
          picks: result.picks,
          closing: await closingStatus(prisma, orderId),
          message: closed
            ? `ตัดสต๊อกแล้ว — ครบเงื่อนไข ระบบปิดออเดอร์ให้อัตโนมัติ`
            : `ตัดสต๊อกแล้ว — ต้นทุนวัตถุดิบเพิ่ม ${result.totalCost.toLocaleString('th-TH')} บาท`,
        });
      }

      case 'finalize': {
        const updated = await finalizeOrder({
          companyId: order.companyId,
          orderId,
          input: body,
          session,
        });
        await writeAudit({
          session,
          action: 'catering.order.finalize',
          entityType: 'ctr_order',
          after: {
            orderNumber: order.orderNumber,
            materials: (body.materials ?? []).length,
            otherCosts: (body.otherCosts ?? []).length,
          },
          companyId: order.companyId,
          request,
        });
        return ok({ order: updated, message: 'ปิดงานและตัดสต๊อกเรียบร้อย' });
      }

      case 'payment': {
        const result = await recordPayment({
          companyId: order.companyId,
          orderId,
          input: body,
          session,
        });
        await writeAudit({
          session,
          action: 'catering.order.payment',
          entityType: 'ctr_order',
          after: { amount: Number(result.payment.amount), method: result.payment.paymentMethod },
          companyId: order.companyId,
          request,
        });
        return ok({
          payment: result.payment,
          order: result.order,
          message:
            result.overpaid > 0
              ? `บันทึกการชำระแล้ว — รับเกินยอดค้าง ${result.overpaid.toLocaleString('th-TH')} บาท`
              : 'บันทึกการชำระแล้ว',
        });
      }

      case 'addCost': {
        if (!OTHER_COST_TYPES[body.costType]) return badRequest('ประเภทต้นทุนไม่ถูกต้อง');
        const amount = Number(body.amount);
        if (!Number.isFinite(amount) || amount < 0) return badRequest('จำนวนเงินต้องไม่ติดลบ');

        const cost = await prisma.$transaction(async (tx) => {
          const row = await tx.ctrOrderOtherCost.create({
            data: {
              orderId,
              costType: body.costType,
              description: body.description?.trim() || null,
              amount,
              createdBy: session.name,
            },
          });
          await recomputeOrderCosts(tx, orderId);
          return row;
        });

        const closedAfterCost = await closeIfDone({ order, session, request });
        return ok({
          cost,
          order: closedAfterCost ?? undefined,
          closing: await closingStatus(prisma, orderId),
          message: closedAfterCost
            ? 'เพิ่มต้นทุนแล้ว — ครบเงื่อนไข ระบบปิดออเดอร์ให้อัตโนมัติ'
            : 'เพิ่มต้นทุนแล้ว',
        });
      }

      /**
       * แก้ต้นทุนที่บันทึกไปแล้ว — พิมพ์ตัวเลขผิดหรือใส่ผิดประเภทเกิดขึ้นได้
       *
       * เดิมต้องลบทิ้งแล้วเพิ่มใหม่ ซึ่งทำให้ค่าจัดส่งหายไปชั่วขณะ ถ้าออเดอร์
       * รอแค่ค่าจัดส่งอยู่ ระบบจะถือว่าเงื่อนไขปิดออเดอร์ไม่ครบแล้วเด้งกลับ
       */
      case 'updateCost': {
        const costId = Number(body.costId);
        if (!Number.isInteger(costId)) return badRequest('ไม่ได้ระบุต้นทุนที่จะแก้');

        const data = {};
        if ('costType' in body) {
          if (!OTHER_COST_TYPES[body.costType]) return badRequest('ประเภทต้นทุนไม่ถูกต้อง');
          data.costType = body.costType;
        }
        if ('amount' in body) {
          const amount = Number(body.amount);
          if (!Number.isFinite(amount) || amount < 0) return badRequest('จำนวนเงินต้องไม่ติดลบ');
          data.amount = amount;
        }
        if ('description' in body) data.description = body.description?.trim() || null;
        if (Object.keys(data).length === 0) return badRequest('ไม่มีข้อมูลที่จะแก้');

        const cost = await prisma.$transaction(async (tx) => {
          const updated = await tx.ctrOrderOtherCost.updateMany({
            where: { id: costId, orderId, deletedAt: null },
            data,
          });
          if (updated.count === 0) throw new CateringError('ไม่พบต้นทุนรายการนี้', 404);
          await recomputeOrderCosts(tx, orderId);
          return tx.ctrOrderOtherCost.findUnique({ where: { id: costId } });
        });

        await writeAudit({
          session,
          action: 'catering.order.cost_update',
          entityType: 'ctr_order',
          entityId: String(orderId),
          after: { costId, ...data },
          companyId: order.companyId,
          request,
        });

        const closedAfterEdit = await closeIfDone({ order, session, request });
        return ok({
          cost,
          order: closedAfterEdit ?? undefined,
          closing: await closingStatus(prisma, orderId),
          message: 'แก้ต้นทุนแล้ว',
        });
      }

      /**
       * ยกเลิกการตัดสต๊อกทีละแถว — คืนของกลับเข้าล็อตเดิม
       *
       * ตัดผิดจำนวนหรือผิดตัวแล้วแก้ไม่ได้เลยคือสิ่งที่ทำให้คนไม่กล้ากดตัดสต๊อก
       * ยกเลิกได้ทำให้กล้ากด และตัวเลขในคลังยังตรงเพราะของถูกคืนกลับล็อตเดิม
       */
      case 'reverseUsage': {
        const usageId = Number(body.usageId);
        if (!Number.isInteger(usageId)) return badRequest('ไม่ได้ระบุรายการเบิกที่จะยกเลิก');

        const result = await reverseOrderUsage({
          companyId: order.companyId,
          orderId,
          usageId,
          actor: session,
          afterFinalize: body.afterFinalize === true,
        });

        await writeAudit({
          session,
          action: 'catering.order.usage_reverse',
          entityType: 'ctr_order',
          entityId: String(orderId),
          after: result.returned,
          companyId: order.companyId,
          request,
        });

        return ok({
          order: result.order,
          closing: await closingStatus(prisma, orderId),
          message: `คืน ${result.returned.name} ${result.returned.quantity} ${result.returned.unit} กลับเข้าล็อต ${result.returned.lotNumber} แล้ว`,
        });
      }

      case 'removeCost': {
        const costId = Number(body.costId);
        if (!Number.isInteger(costId)) return badRequest('ไม่ได้ระบุต้นทุนที่จะลบ');

        await prisma.$transaction(async (tx) => {
          // soft delete — ต้นทุนที่เคยบันทึกไว้ต้องตรวจย้อนได้แม้ถูกเอาออกจากยอด
          const removed = await tx.ctrOrderOtherCost.updateMany({
            where: { id: costId, orderId, deletedAt: null },
            data: { deletedAt: new Date() },
          });
          if (removed.count === 0) throw new CateringError('ไม่พบต้นทุนรายการนี้', 404);
          await recomputeOrderCosts(tx, orderId);
        });
        return ok({ message: 'ลบต้นทุนแล้ว' });
      }

      default:
        return badRequest('การกระทำไม่ถูกต้อง');
    }
  } catch (err) {
    if (err instanceof CateringError) return fail(err.userMessage, err.status);
    return routeError('[api/catering/orders/:id PATCH]', err);
  }
}

/**
 * ปิดออเดอร์ถ้าครบเงื่อนไข แล้วแจ้งเตือน — คืนออเดอร์ที่ปิดแล้ว หรือ null
 *
 * เรียกหลังทุกการกระทำที่อาจทำให้ครบเงื่อนไข (ตัดสต๊อก · ใส่ค่าจัดส่ง) การปิดจึง
 * เกิดจากงานที่ทำจริง ไม่ใช่จากการกดปุ่มเพิ่มอีกปุ่มที่คนลืมกด
 *
 * แจ้งเตือนแบบไม่รอผล — ส่ง LINE/Telegram ไม่สำเร็จต้องไม่ทำให้การปิดออเดอร์ล้ม
 */
async function closeIfDone({ order, session, request }) {
  const closed = await autoCloseIfReady(prisma, {
    companyId: order.companyId,
    orderId: order.id,
  });
  if (!closed) return null;

  await writeAudit({
    session,
    action: 'catering.order.auto_close',
    entityType: 'ctr_order',
    entityId: String(order.id),
    after: { orderNumber: order.orderNumber, reason: 'ตัดสต๊อกและใส่ค่าจัดส่งครบ' },
    companyId: order.companyId,
    request,
  });

  notify(
    'catering_order_closed',
    order.companyId,
    cateringOrderClosedFlex({
      orderNo: closed.orderNumber,
      customerName: closed.customer?.displayName || closed.customer?.fullName || '-',
      eventDate: closed.eventDate,
      amount: Number(closed.totalAmount ?? 0),
      totalCost: Number(closed.totalActualCost ?? 0),
      netProfit: Number(closed.actualNetProfit ?? 0),
      closedBy: session?.name ?? null,
      orderId: closed.id,
    }),
    { referenceType: 'ctr_order', referenceId: String(closed.id) }
  ).catch(() => {});

  return closed;
}
