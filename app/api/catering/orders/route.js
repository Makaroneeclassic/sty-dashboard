/**
 * GET  /api/catering/orders — ออเดอร์ตามตัวกรอง
 * POST /api/catering/orders — สร้างออเดอร์ใหม่
 *
 * ออเดอร์เกิดได้สองทาง: สร้างตรงที่นี่ หรือแปลงมาจากใบเสนอราคาที่ลูกค้ายืนยันแล้ว
 * (ดู /api/catering/quotations/[id]/convert) ทางหลังเป็นทางหลักในการใช้งานจริง
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { summariseOrder, withDocumentPayments } from '@/lib/catering';
import { customerFieldsOf, matchCustomerWhere, nextCustomerCode } from '@/lib/catering-customer';

import {
  tagBusinessLine,
  findUsableDocuments,
  linkDocumentsToJob,
  pickableCompanyIds,
} from '@/lib/quotation-source';
import { CateringError, linkMenus } from '@/lib/catering-ops';
import { notify } from '@/lib/notify';
import { cateringOrderFlex } from '@/lib/flex';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, fail, readJson, routeError } from '@/lib/json';
import { cateringCompanyId } from '@/lib/catering-company';

export async function GET(request) {
  const { session, response } = await authorize(request, 'catering.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');
  const q = searchParams.get('q')?.trim();
  const scope = await viewScope(session, 'catering.view');

  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const perPage = Math.min(100, Math.max(5, Number(searchParams.get('perPage')) || 20));
  // กระดานครัวต้องการทุกใบในคราวเดียว ไม่ใช่ทีละหน้า
  const all = searchParams.get('all') === '1';

  try {
    const where = {
      ...scope,
      deletedAt: null,
      ...(status && status !== 'all' ? { currentStatus: { code: status } } : {}),
      ...(q
        ? {
            OR: [
              { orderNumber: { contains: q, mode: 'insensitive' } },
              { customer: { fullName: { contains: q, mode: 'insensitive' } } },
              { customer: { displayName: { contains: q, mode: 'insensitive' } } },
              { customer: { phone: { contains: q } } },
            ],
          }
        : {}),
    };

    const [orders, total] = await Promise.all([
      prisma.ctrOrder.findMany({
        where,
        include: {
          customer: { select: { id: true, fullName: true, displayName: true, phone: true } },
          currentStatus: true,
          items: { orderBy: { sortOrder: 'asc' } },
          _count: { select: { materialUsage: true, payments: true } },
          /**
           * มีการลงค่าจัดส่งไปแล้วหรือยัง
           *
           * ถามว่า "มีแถวไหม" ไม่ใช่ "ยอดเป็นศูนย์ไหม" — งานที่ลูกค้ามารับเองมี
           * ค่าจัดส่ง 0 บาทอย่างถูกต้อง ถ้าวัดจากยอด งานพวกนั้นจะถูกเตือนตลอดไป
           * โดยไม่มีทางทำให้หายเตือนได้
           */
          otherCostRows: {
            // เขียน deletedAt เอง — ตัวกรอง soft-delete กลางเติมให้เฉพาะเงื่อนไขชั้นบนสุด
            // ของตารางที่ถาม ค่าจัดส่งที่ถูกลบไปแล้วจึงจะยังนับว่า "ลงแล้ว" ถ้าไม่ใส่
            where: { costType: 'transport', deletedAt: null },
            select: { id: true },
            take: 1,
          },
        },
        orderBy: [{ eventDate: 'desc' }, { id: 'desc' }],
        ...(all ? { take: 300 } : { skip: (page - 1) * perPage, take: perPage }),
      }),
      prisma.ctrOrder.count({ where }),
    ]);

    return ok({
      orders: await withDocumentPayments(orders),
      page: { current: page, perPage, total, pages: Math.max(1, Math.ceil(total / perPage)) },
    });
  } catch (err) {
    return routeError('[api/catering/orders GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const body = await readJson(request);

  try {
    // ---- ตั้งต้นจากเอกสารของโมดูลเอกสารขาย ----
    // ยกลูกค้า รายการ ยอดเงิน และมัดจำมาให้ทั้งชุด คนกรอกจึงไม่ต้องพิมพ์ใหม่
    // แล้วพิมพ์ผิดจนยอดในออเดอร์ไม่ตรงกับที่เสนอลูกค้าไป
    //
    // ไล่เช็คทีละเงื่อนไขแทนที่จะรวมไว้ใน where เดียว เพื่อบอกได้ว่าใบที่เลือกมา
    // ติดตรงไหน (คนละบริษัท / ยังไม่ยืนยัน) แทนคำว่า "ไม่พบ" ที่อ่านแล้วงง
    /**
     * เอกสารต้นทางของออเดอร์นี้ — เลือกได้หลายใบ และเป็นใบแจ้งหนี้ก็ได้
     *
     * ลูกค้าองค์กรหลายรายให้ออกใบแจ้งหนี้เลยโดยไม่ผ่านใบเสนอราคา และบางรายให้
     * เรียกเก็บเป็นรอบ (มัดจำใบหนึ่ง ยอดที่เหลืออีกใบ) ออเดอร์เดียวจึงผูกได้หลายใบ
     *
     * รับ quotationId ตัวเดียวต่อไปด้วย เผื่อมีที่เรียกแบบเดิมค้างอยู่
     */
    const sourceIds = Array.isArray(body?.quotationIds)
      ? body.quotationIds
      : [body?.quotationId].filter(Boolean);

    // ชุดบริษัทเดียวกับที่ตัวเลือกเอกสารใช้ — เลือกได้แล้วต้องบันทึกผ่านเสมอ
    const companyIds = await pickableCompanyIds(session, 'catering.manage');

    const { docs: sourceDocs, error: sourceError } = await findUsableDocuments({
      ids: sourceIds,
      companyIds,
      workLabel: 'ออเดอร์',
      businessLine: 'catering',
      // ใบเดียวเปิดออเดอร์ได้ครั้งเดียว — กติกาเดียวกับฝั่งรถตู้
      jobType: 'catering_order',
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (sourceError) return badRequest(sourceError);

    // ใบแรกเป็นตัวแทนสำหรับดึงข้อมูลลูกค้าและรายการอาหาร
    const quotation = sourceDocs[0] ?? null;

    /**
     * ออเดอร์เปิดในนามบริษัทที่ออกเอกสาร ไม่ใช่บริษัทที่พนักงานสังกัด
     *
     * รายได้และต้นทุนของงานต้องอยู่กับนิติบุคคลที่ออกใบให้ลูกค้า และวัตถุดิบกับ
     * สถานะออเดอร์ก็ตั้งไว้ที่บริษัทนั้น — เปิดในนามบริษัทของพนักงานจะได้ออเดอร์ที่
     * หาวัตถุดิบไม่เจอและไม่มีสถานะให้เดินงาน
     */
    const companyId = quotation?.companyId ?? (await cateringCompanyId(session));
    if (sourceDocs.some((d) => d.companyId !== companyId)) {
      return badRequest('เอกสารที่เลือกมาจากคนละบริษัท — เปิดออเดอร์เดียวจากเอกสารของบริษัทเดียวเท่านั้น');
    }

    if (quotation) {
      const existing = await prisma.ctrOrder.findFirst({
        where: { companyId, salesDocumentId: quotation.id, deletedAt: null },
        select: { orderNumber: true },
      });
      if (existing) return badRequest(`เอกสารนี้เปิดออเดอร์ ${existing.orderNumber} ไปแล้ว`);
    }

    if (quotation) {
      // ลูกค้าของหม้อโปรดเป็นคนละตารางกับลูกค้าบนเอกสารขาย — จับคู่ด้วยเบอร์โทรก่อน
      // (ชื่อสะกดต่างกันได้ เบอร์ไม่ค่อยพลาด) ไม่เจอค่อยสร้างใหม่
      body.customerId = body.customerId ?? (await findOrCreateCustomer(companyId, quotation)).id;
      body.eventDate =
        body.eventDate ??
        (quotation.validUntil ?? quotation.issueDate ?? new Date()).toISOString().slice(0, 10);
      body.eventDescription =
        body.eventDescription ?? `ตาม${sourceDocs.map((d) => d.docNumber).join(', ')}`;
      body.vatRate = body.vatRate ?? Number(quotation.vatRate);
      /**
       * ยกโหมด VAT มาจากเอกสารด้วย ไม่ใช่แค่อัตรา
       *
       * ราคาบนใบเสนอราคาคือราคาที่ตกลงกับลูกค้าแล้ว ถ้าใบนั้นเป็นแบบ "รวม VAT แล้ว"
       * แล้วออเดอร์เอา 7% ไปบวกทับอีก ยอดของออเดอร์จะไม่ตรงกับใบที่ลูกค้าถืออยู่
       */
      body.vatMode = body.vatMode ?? quotation.vatMode;
      body.discountAmount = body.discountAmount ?? Number(quotation.discountAmount);
      body.depositAmount = body.depositAmount ?? Number(quotation.depositAmount ?? 0);
      if (!body.items?.length) {
        body.items = quotation.items.map((i) => ({
          itemName: i.name,
          description: i.description,
          quantity: Number(i.quantity),
          unitLabel: i.unitLabel,
          unitPrice: Number(i.unitPrice),
          discountAmount: Number(i.discountAmount),
        }));
      }
    }

    // เปิดออเดอร์ให้ลูกค้าที่ยังไม่มีในระบบ — ส่ง customer: { fullName, phone } มาแทน
    // customerId ได้เลย ระบบจะหาให้ก่อนว่าเคยมีคนนี้ไหม (เทียบเบอร์ก่อน แล้วค่อยชื่อ)
    // ไม่เจอจึงสร้างใหม่ คนรับออเดอร์ทางโทรศัพท์จึงไม่ต้องไปเพิ่มลูกค้าอีกหน้าก่อน
    if (!body?.customerId && body?.customer?.fullName?.trim()) {
      const picked = await findOrCreateFromInput(companyId, body.customer);
      body.customerId = picked.id;
    }

    if (!body?.customerId) return badRequest('กรุณาเลือกลูกค้า');
    if (!body?.eventDate) return badRequest('กรุณาระบุวันที่ลูกค้าต้องการอาหาร');

    const items = (body.items ?? []).filter((i) => i?.itemName?.trim() && Number(i.quantity) > 0);
    if (items.length === 0) return badRequest('กรุณาเพิ่มรายการอาหารอย่างน้อย 1 รายการ');

    // ผูกรายการเข้ากับเมนูในทะเบียน — หัวใจของรายงานยอดขายรายเมนู
    // รายการที่มาจากใบเสนอราคาไม่มี menuId ติดมาด้วย จึงเทียบจากชื่อให้อัตโนมัติ
    // (ดู matchMenuByName ใน lib/catering-menu.js) จับไม่ได้ก็ปล่อยว่างไว้ให้คนมาผูกเอง
    await linkMenus(companyId, items);

    const totals = summariseOrder({
      items,
      discountAmount: body.discountAmount,
      vatRate: body.vatRate,
      vatMode: body.vatMode,
      // งานที่มีใบเสนอราคา เงินถูกรับที่เอกสารขาย — ยอดชำระอ่านสดจากที่นั่นตอนแสดงผล
      paidAmount: quotation ? Number(quotation.paidAmount ?? 0) : body.depositAmount,
    });

    /**
     * ออเดอร์ใหม่เริ่มที่ "รออนุมัติ" เสมอ
     *
     * เดิมถ้ามีมัดจำจะเริ่มที่ขั้น "รับมัดจำแล้ว" — แต่ขั้นนั้นถูกตัดออกจากลำดับงาน
     * แล้ว (การรับเงินบันทึกที่ใบเสนอราคา) ออเดอร์ที่เริ่มตรงนั้นจะค้างอยู่ตลอด
     * เพราะไม่มีเส้นทางออกไปขั้นถัดไปอีกแล้ว
     */
    const startStatus = await prisma.ctrOrderStatus.findFirst({
      // เปิดออเดอร์แล้วเข้า "รอจัดส่ง" ทันที — ไม่มีขั้นรออนุมัติ/เตรียมของ/ปรุง/แพ็ค
      // อีกแล้ว (ดูเหตุผลที่ ORDER_STATUSES ใน lib/catering-workflow.js)
      where: { companyId, code: 'pending_delivery' },
    });
    if (!startStatus) {
      throw new CateringError(
        'ยังไม่ได้ตั้งค่าสถานะออเดอร์ของหม้อโปรด — รัน npm run seed:catering ก่อน'
      );
    }

    const order = await prisma.$transaction(async (tx) => {
      const last = await tx.ctrOrder.findFirst({
        where: { companyId, orderNumber: { startsWith: orderPrefix() } },
        orderBy: { orderNumber: 'desc' },
        select: { orderNumber: true },
      });
      const seq = last ? Number(last.orderNumber.slice(orderPrefix().length)) + 1 : 1;

      const row = await tx.ctrOrder.create({
        data: {
          companyId,
          orderNumber: `${orderPrefix()}${String(seq).padStart(4, '0')}`,
          // ใครเป็นคนเปิดออเดอร์นี้ — เหตุผลเดียวกับฝั่งรถตู้
          createdById: session.sub,
          customerId: Number(body.customerId),
          currentStatusId: startStatus.id,
          statusChangedAt: new Date(),
          salesDocumentId: quotation?.id ?? null,
          eventDate: new Date(`${body.eventDate}T00:00:00.000Z`),
          // วันส่งไม่บังคับ — ถ้าไม่กรอกถือว่าส่งวันเดียวกับวันงาน ซึ่งเป็นกรณีส่วนใหญ่
          deliveryDate: body.deliveryDate
            ? new Date(`${body.deliveryDate}T00:00:00.000Z`)
            : new Date(`${body.eventDate}T00:00:00.000Z`),
          deliveryTime: body.deliveryTime || null,
          requiredByTime: body.requiredByTime || null,
          eventDescription: body.eventDescription?.trim() || null,
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          vatRate: totals.vatRate,
          vatAmount: totals.vatAmount,
          totalAmount: totals.totalAmount,
          depositAmount: totals.paidAmount,
          paidAmount: totals.paidAmount,
          outstandingAmount: totals.outstandingAmount,
          notes: body.notes?.trim() || null,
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
        },
        include: { items: true, currentStatus: true, customer: true },
      });

      await tx.ctrOrderStatusHistory.create({
        data: {
          orderId: row.id,
          toStatusId: startStatus.id,
          changedBy: session.name,
          notes:
            sourceDocs.length > 0
              ? `สร้างจาก${sourceDocs.map((d) => d.docNumber).join(', ')}`
              : 'สร้างออเดอร์',
        },
      });

      // salesDocumentId เก็บใบแรกไว้เพื่อความเข้ากันได้กับหน้าจอและรายงานเดิม
      // ส่วนรายการเต็ม (ที่อาจมีหลายใบ) อยู่ในตารางลิงก์
      await linkDocumentsToJob(tx, {
        companyId,
        jobType: 'catering_order',
        jobId: row.id,
        documentIds: sourceDocs.map((d) => d.id),
      });

      return row;
    });

    // ใบที่ยังไม่ได้ระบุสายธุรกิจ ถูกติดป้ายให้จากการใช้งานจริง
    for (const d of sourceDocs) tagBusinessLine(d.id, 'catering').catch(() => {});

    await writeAudit({
      session,
      action: 'catering.order.create',
      entityType: 'ctr_order',
      // เดิมไม่ได้ใส่ ทำให้ย้อนดูไม่ได้ว่าแถวไหนคือออเดอร์ใบไหน
      entityId: String(order.id),
      after: {
        orderNumber: order.orderNumber,
        total: Number(order.totalAmount),
        quotation: sourceDocs.map((d) => d.docNumber).join(', ') || null,
      },
      request,
    });

    notify(
      'catering_order_created',
      companyId,
      cateringOrderFlex({
        orderNo: order.orderNumber,
        customerName:
          order.customer?.displayName ?? order.customer?.fullName ?? quotation?.customerName ?? '-',
        customerPhone: order.customer?.phone ?? null,
        // เลขเอกสารต้นทาง — ครัวใช้เทียบกับใบที่ลูกค้าถืออยู่ได้ทันที
        sourceNumbers: sourceDocs.map((d) => d.docNumber),
        eventDate: order.eventDate,
        deliveryDate: order.deliveryDate,
        deliveryTime: order.deliveryTime,
        requiredByTime: order.requiredByTime,
        // รายการอาหารคือสิ่งที่ครัวต้องรู้ก่อนใครเพื่อน
        items: (order.items ?? []).map((i) => ({
          name: i.itemName,
          quantity: Number(i.quantity),
          unit: i.unitLabel,
        })),
        amount: Number(order.totalAmount ?? 0) || null,
        depositAmount: Number(order.depositAmount ?? 0) || null,
        eventDescription: order.eventDescription,
        notes: order.notes,
        orderId: order.id,
      }),
      { referenceType: 'ctr_order', referenceId: String(order.id) }
    ).catch(() => {});

    return created({ order });
  } catch (err) {
    if (err instanceof CateringError) return fail(err.userMessage, err.status);
    return routeError('[api/catering/orders POST]', err);
  }
}

/**
 * หาลูกค้าหม้อโปรดที่ตรงกับลูกค้าบนใบเสนอราคา ไม่เจอก็สร้างให้
 *
 * จับคู่ด้วยเบอร์โทรก่อน แล้วค่อยชื่อ — ชื่อสะกดต่างกันได้ (คุณ/นาย/เว้นวรรค)
 * แต่เบอร์โทรมักตรงเป๊ะ การจับด้วยชื่ออย่างเดียวจะได้ลูกค้าซ้ำหลายแถวที่เป็นคนเดียวกัน
 */
async function findOrCreateCustomer(companyId, quotation) {
  const phone = quotation.customerPhone?.trim();
  const name = quotation.customerName.trim();

  const existing = await prisma.ctrCustomer.findFirst({
    where: {
      companyId,
      deletedAt: null,
      ...(phone ? { OR: [{ phone }, { fullName: name }] } : { fullName: name }),
    },
    orderBy: { id: 'asc' },
  });
  if (existing) return existing;

  return prisma.ctrCustomer.create({
    data: {
      companyId,
      customerCode: nextCustomerCode(),
      fullName: name,
      displayName: name,
      // คอลัมน์เบอร์ของระบบเดิมเป็น NOT NULL — ใบที่ไม่ได้กรอกเบอร์เก็บเป็นขีดกลาง
      phone: phone || '-',
      taxId: quotation.customerTaxId || null,
    },
  });
}

/**
 * ลูกค้าที่พิมพ์มาในฟอร์มเปิดออเดอร์ — มีอยู่แล้วก็ใช้รายเดิม ไม่มีก็สร้างให้
 *
 * ใช้เกณฑ์จับคู่เดียวกับตอนเปิดจากใบเสนอราคา (lib/catering-customer.js) เพื่อไม่ให้
 * ลูกค้าคนเดียวกันมีสองแถวเพียงเพราะเข้ามาคนละทาง
 */
async function findOrCreateFromInput(companyId, input) {
  const fields = customerFieldsOf(input);
  const where = matchCustomerWhere(companyId, fields);
  if (where) {
    const existing = await prisma.ctrCustomer.findFirst({ where, orderBy: { id: 'asc' } });
    if (existing) return existing;
  }

  return prisma.ctrCustomer.create({
    data: {
      companyId,
      customerCode: nextCustomerCode(),
      ...fields,
      displayName: fields.displayName ?? fields.fullName,
      phone: fields.phone ?? '-',
    },
  });
}

/** OD-YYYYMM-#### ตามรูปแบบเดิมของระบบหม้อโปรด */
function orderPrefix() {
  const d = new Date();
  return `OD-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}-`;
}
