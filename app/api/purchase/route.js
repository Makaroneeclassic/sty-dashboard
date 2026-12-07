/**
 * GET  /api/purchase — รายการใบขอซื้อตามสิทธิ์
 * POST /api/purchase — สร้างใบขอซื้อ (ส่งขออนุมัติทันที หรือเก็บเป็นร่าง)
 */

import { prisma } from '@/lib/db';
import { isCostCenter } from '@/lib/cost-center';
import { authorize } from '@/lib/session';
import { viewOwnerScope } from '@/lib/company-filter';
import { summarisePurchase, nextPrNumber, PURCHASE_VAT_MODES, withOwnRequests, PURCHASE_CATEGORIES } from '@/lib/purchase';
import { writeAudit } from '@/lib/audit';
import { validItemIds } from '@/lib/product-lookup';
import { ok, created, badRequest, readJson, serverError, isUuid } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'purchase.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');

  try {
    const visible = withOwnRequests(await viewOwnerScope(session, 'purchase.view', 'requesterId'), session);
    const where = {
      ...visible,
      deletedAt: null,
      ...(status && status !== 'all' ? { status } : {}),
    };

    const [requests, counts] = await Promise.all([
      prisma.purchaseRequest.findMany({
        where,
        include: {
          requester: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
          department: { select: { name: true } },
          approvedBy: { select: { fullName: true } },
          items: { orderBy: { sortOrder: 'asc' } },
        },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
      prisma.purchaseRequest.groupBy({
        by: ['status'],
        where: { ...visible, deletedAt: null },
        _count: { _all: true },
        _sum: { totalAmount: true },
      }),
    ]);

    return ok({ requests, counts });
  } catch (err) {
    console.error('[api/purchase GET]', err);
    return serverError();
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'purchase.create');
  if (response) return response;

  const body = await readJson(request);
  if (!body?.title?.trim()) return badRequest('กรุณากรอกชื่อรายการที่ขอซื้อ');
  if (!body?.justification?.trim() || body.justification.trim().length < 15) {
    return badRequest('กรุณาอธิบายเหตุผลความจำเป็นอย่างน้อย 15 ตัวอักษร — ผู้อนุมัติใช้ข้อความนี้ตัดสินใจ');
  }
  const items = Array.isArray(body.items) ? body.items.filter((i) => i?.name?.trim()) : [];
  if (items.length === 0) return badRequest('กรุณาเพิ่มรายการที่ต้องการซื้ออย่างน้อย 1 รายการ');

  // หมวดของที่ขอซื้อ — บังคับทุกใบใหม่ (ใช้สรุปยอดและกำหนดว่าต้องผูกสินค้าในคลังไหม)
  const category = PURCHASE_CATEGORIES[body?.category] ? body.category : null;
  if (!category) return badRequest('กรุณาเลือกหมวดของที่ขอซื้อ');

  const paymentDueDate = /^\d{4}-\d{2}-\d{2}$/.test(body?.paymentDueDate ?? '')
    ? new Date(`${body.paymentDueDate}T00:00:00.000Z`)
    : null;

  // ธุรกิจที่ใบนี้เป็นต้นทุน — ต้องเลือกทุกใบใหม่ (หน้าวิเคราะห์ธุรกิจใช้คิดต้นทุนรายสาย)
  if (!isCostCenter(body?.businessLine)) {
    return badRequest('กรุณาเลือกว่าค่าใช้จ่ายนี้เป็นของธุรกิจไหน หรือเป็นค่าใช้จ่ายทั่วไปของออฟฟิศ');
  }

  if (!session.employeeId) {
    return badRequest('บัญชีของคุณยังไม่ได้ผูกกับข้อมูลพนักงาน กรุณาติดต่อฝ่ายบุคคล');
  }

  const submitNow = body.submit !== false;
  const vatMode = PURCHASE_VAT_MODES[body?.vatMode] ? body.vatMode : null;

  /**
   * ต้องเลือกวิธีคิด VAT ก่อนส่งขออนุมัติ — ฉบับร่างยังเว้นว่างได้
   *
   * ราคาที่ผู้ขายบอกมาว่า "1,070" ตีความได้สองแบบที่ต่างกัน 70 บาท ถ้าปล่อยว่างไว้
   * ผู้อนุมัติจะเดาเอาเองแบบหนึ่งและฝ่ายบัญชีเดาอีกแบบ แล้วยอดที่ตั้งเบิกจริงไม่ตรง
   * กับที่อนุมัติไว้ — ตรวจซ้ำที่นี่ด้วย ไม่ใช่เชื่อหน้าจออย่างเดียว
   */
  if (submitNow && !vatMode) {
    return badRequest('กรุณาเลือกว่าราคาที่กรอกคิด VAT อย่างไร ก่อนส่งขออนุมัติ');
  }

  try {
    /**
     * ขอซื้อในนามบริษัทไหนในเครือ — ไม่ส่งมา = บริษัทของผู้ขอ
     *
     * บริษัทที่เลือกเป็นเจ้าของใบ: ใช้เลขที่ชุดของบริษัทนั้น อัตรา VAT ของบริษัทนั้น
     * และไปเข้าคิวผู้อนุมัติของบริษัทนั้น (สายอนุมัติอ่านจาก row.companyId)
     */
    const companyId = isUuid(body?.companyId ?? '') ? body.companyId : session.companyId;
    const company = await prisma.company.findFirst({ where: { id: companyId, isActive: true } });
    if (!company) return badRequest('ไม่พบบริษัทที่เลือก หรือบริษัทนี้ปิดใช้งานแล้ว');
    const vatRate = company?.vatRegistered ? Number(company.vatRate ?? 7) : 0;

    /**
     * ผูกรายการกับสินค้าในคลังของบริษัทที่ขอซื้อ — id ที่ไม่ใช่ของบริษัทนี้ถูกทิ้ง
     * หมวดที่เป็นของเข้าคลังบังคับให้ทุกรายการผูกสินค้า ตอนรับของจะได้รู้ว่าเพิ่มสต็อกตัวไหน
     */
    const valid = await validItemIds(companyId, items.map((i) => ({ itemId: i.inventoryItemId })));
    const linkOf = (i) => (valid.has(i.inventoryItemId) ? i.inventoryItemId : null);
    if (PURCHASE_CATEGORIES[category].stock) {
      const loose = items.find((i) => !linkOf(i));
      if (loose) {
        return badRequest(
          `หมวด "${PURCHASE_CATEGORIES[category].label}" ต้องเลือกสินค้าจากคลังทุกรายการ — "${loose.name.trim()}" ยังไม่ได้เลือก (พิมพ์ชื่อแล้วเลือกจากรายการ หรือเพิ่มสินค้าใหม่ที่หน้าสินค้าก่อน)`
        );
      }
    }

    const totals = summarisePurchase({ items, vatRate, vatMode });

    const result = await prisma.$transaction(async (tx) => {
      const prNumber = await nextPrNumber(tx, {
        companyId,
        year: new Date().getFullYear(),
        useBuddhistYear: company?.numberUsesBuddhistYear ?? true,
      });

      const row = await tx.purchaseRequest.create({
        data: {
          companyId,
          prNumber,
          requesterId: session.employeeId,
          // แผนกเป็นของบริษัทผู้ขอ — ขอในนามบริษัทอื่นไม่ผูกแผนก ไม่งั้นรายงานแยกแผนกของบริษัทนั้นเพี้ยน
          departmentId: companyId === session.companyId ? (session.departmentId ?? null) : null,
          title: body.title.trim(),
          category,
          paymentDueDate,
          businessLine: body.businessLine,
          justification: body.justification.trim(),
          priority: body.priority ?? 'normal',
          neededBy: body.neededBy ? new Date(`${body.neededBy}T00:00:00.000Z`) : null,
          suggestedSupplier: body.suggestedSupplier?.trim() || null,
          subtotal: totals.subtotal,
          vatAmount: totals.vatAmount,
          totalAmount: totals.totalAmount,
          vatMode,
          status: submitNow ? 'pending' : 'draft',
          submittedAt: submitNow ? new Date() : null,
          note: body.note?.trim() || null,
          items: {
            create: totals.lines.map((i, index) => ({
              sortOrder: index,
              name: i.name.trim(),
              spec: i.spec?.trim() || null,
              quantity: Number(i.quantity ?? 1),
              unitLabel: i.unitLabel?.trim() || 'ชิ้น',
              unitPrice: Number(i.unitPrice ?? 0),
              lineTotal: i.lineTotal,
              inventoryItemId: linkOf(items[index]),
              note: i.note?.trim() || null,
            })),
          },
        },
        include: { items: true },
      });

      await tx.purchaseRequestEvent.create({
        data: {
          requestId: row.id,
          action: submitNow ? 'submit' : 'create',
          toStatus: row.status,
          actorId: session.sub,
          actorName: session.name,
          reason: submitNow ? 'ส่งขออนุมัติ' : 'บันทึกเป็นร่าง',
        },
      });

      return row;
    });

    await writeAudit({
      session,
      action: 'purchase.create',
      entityType: 'purchase_request',
      entityId: result.id,
      after: { prNumber: result.prNumber, total: Number(result.totalAmount), status: result.status },
      companyId,
      request,
    });

    return created({ request: result });
  } catch (err) {
    console.error('[api/purchase POST]', err);
    return serverError();
  }
}
