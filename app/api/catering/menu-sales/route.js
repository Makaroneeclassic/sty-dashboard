/**
 * GET /api/catering/menu-sales?period=day|week|month&from=&to= — ยอดขายรายเมนู
 *
 * ตัวเลขนับจาก **วันที่ลูกค้าต้องการอาหาร** (eventDate) ไม่ใช่วันที่เปิดออเดอร์ —
 * งานที่จองล่วงหน้าสองเดือนต้องไปนับในเดือนที่ทำจริง ไม่งั้นยอดของเดือนที่รับจอง
 * จะพองผิดปกติแล้ววางแผนครัวและวัตถุดิบผิดตามไปด้วย
 *
 * ออเดอร์ที่ถูกยกเลิกไม่ถูกนับ — เป็นยอดที่ไม่เคยเกิดขึ้นจริง
 *
 * ช่วงเวลาตั้งต้นจบที่ "วันนี้" ไม่รวมงานที่จองไว้ล่วงหน้า เพราะรายงานนี้ตอบคำถามว่า
 * ขายไปแล้วเท่าไร ไม่ใช่จองไว้เท่าไร — ถ้าเอางานอนาคตมารวม ช่วงเวลาล่าสุดจะพองขึ้น
 * แล้วกราฟแนวโน้มจะอ่านผิดทันที ต้องการดูงานที่จองไว้ให้ส่ง ?to= เป็นวันในอนาคต
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { summariseMenuSales, periodSpec, DEFAULT_PERIOD } from '@/lib/catering-menu';
import { ok, routeError } from '@/lib/json';

const MS_DAY = 86_400_000;

export async function GET(request) {
  const { session, response } = await authorize(request, 'catering.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const period = periodSpec(searchParams.get('period') ?? DEFAULT_PERIOD).key;
  const spec = periodSpec(period);

  const to = parseDate(searchParams.get('to')) ?? endOfToday();
  const from = parseDate(searchParams.get('from')) ?? new Date(to.getTime() - spec.days * MS_DAY);

  try {
    const rows = await prisma.ctrOrderItem.findMany({
      where: {
        order: {
          ...await viewScope(session, 'catering.view'),
          deletedAt: null,
          cancelledAt: null,
          eventDate: { gte: from, lte: to },
        },
      },
      select: {
        orderId: true,
        menuId: true,
        itemName: true,
        quantity: true,
        unitPrice: true,
        lineTotal: true,
        order: { select: { eventDate: true } },
        menu: {
          select: {
            menuCode: true,
            name: true,
            estimatedCost: true,
            category: { select: { name: true } },
          },
        },
      },
      take: 20_000,
    });

    const summary = summariseMenuSales(
      rows.map((r) => ({
        orderId: r.orderId,
        menuId: r.menuId,
        menuCode: r.menu?.menuCode ?? null,
        // เมนูที่ถูกลบไปแล้วยังมีชื่อเดิมอยู่ ใช้ชื่อบนออเดอร์เป็นตัวสำรอง
        menuName: r.menu?.name ?? r.itemName,
        categoryName: r.menu?.category?.name ?? null,
        estimatedCost: r.menu?.estimatedCost ?? null,
        eventDate: r.order.eventDate,
        quantity: r.quantity,
        unitPrice: r.unitPrice,
        lineTotal: r.lineTotal,
      })),
      { period }
    );

    return ok({
      range: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) },
      ...summary,
    });
  } catch (err) {
    return routeError('[api/catering/menu-sales GET]', err);
  }
}

function parseDate(value) {
  if (!value) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function endOfToday() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59));
}
