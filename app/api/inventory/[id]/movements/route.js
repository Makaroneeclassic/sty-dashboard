/**
 * GET  /api/inventory/:id/movements — ประวัติการเข้าออกของรายการนี้
 * POST /api/inventory/:id/movements — บันทึกการเคลื่อนไหว (รับเข้า/เบิกออก/ตัดของเสีย/ปรับยอด)
 *
 * ยอดคงเหลือกับแถวการเคลื่อนไหวถูกเขียนในทรานแซกชันเดียวกันเสมอ ถ้าอย่างใดอย่างหนึ่ง
 * ล้ม ทั้งคู่ถูกยกเลิก — คลังที่ยอดไม่ตรงกับประวัติคือคลังที่เชื่อถือไม่ได้
 *
 * การอ่านยอดปัจจุบันทำ **ในทรานแซกชัน** ไม่ใช่ก่อนหน้า สองคนกดเบิกพร้อมกันจึงไม่
 * อ่านยอดเดียวกันแล้วเขียนทับกัน
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { MOVEMENTS, applyMovement, validateMovement, weightedAverageCost } from '@/lib/inventory';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'inventory.view');
  if (response) return response;

  const { id } = await params;
  try {
    const item = await prisma.inventoryItem.findUnique({ where: { id } });
    if (!item) return notFound('ไม่พบรายการนี้ในคลัง');
    if (!ownsCompany(session, item.companyId, 'inventory.view')) return forbidden();

    const movements = await prisma.stockMovement.findMany({
      where: { itemId: id },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return ok({ item, movements });
  } catch (err) {
    return routeError('[api/inventory/:id/movements GET]', err);
  }
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'inventory.manage');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  const movement = body?.movement;
  if (!MOVEMENTS[movement]) return badRequest('กรุณาเลือกชนิดการเคลื่อนไหว');

  try {
    const current = await prisma.inventoryItem.findUnique({ where: { id } });
    if (!current) return notFound('ไม่พบรายการนี้ในคลัง');
    if (!ownsCompany(session, current.companyId, 'inventory.manage')) return forbidden();

    const invalid = validateMovement(body, current);
    if (invalid) return badRequest(invalid);

    const result = await prisma.$transaction(async (tx) => {
      // อ่านซ้ำในทรานแซกชัน — ยอดอาจเปลี่ยนไปแล้วระหว่างที่เราตรวจอยู่ข้างนอก
      const fresh = await tx.inventoryItem.findUnique({ where: { id } });
      const race = validateMovement(body, fresh);
      if (race) throw Object.assign(new Error(race), { userMessage: race });

      const { nextQuantity, delta } = applyMovement({
        current: fresh.quantity,
        movement,
        quantity: body.quantity,
      });

      const incomingCost = body.unitCost != null && body.unitCost !== '' ? Number(body.unitCost) : null;
      const nextCost =
        movement === 'receive'
          ? weightedAverageCost({
              currentQty: fresh.quantity,
              currentCost: fresh.unitCost,
              incomingQty: Number(body.quantity),
              incomingCost,
            })
          : fresh.unitCost;

      const row = await tx.stockMovement.create({
        data: {
          companyId: fresh.companyId,
          itemId: id,
          movement,
          // เก็บส่วนต่างที่เกิดขึ้นจริง ติดลบเมื่อของออก — รวมทั้งคอลัมน์นี้แล้วต้อง
          // ได้ยอดคงเหลือปัจจุบันพอดี ใช้ตรวจว่ายอดสรุปเพี้ยนหรือไม่
          quantity: delta,
          unitCostAtMove: incomingCost ?? fresh.unitCost,
          reference: body.reference?.trim() || null,
          note: body.note?.trim() || null,
          createdById: session.sub,
        },
      });

      const item = await tx.inventoryItem.update({
        where: { id },
        data: { quantity: nextQuantity, unitCost: nextCost },
      });

      return { row, item };
    });

    await writeAudit({
      session,
      action: `inventory.${movement}`,
      entityType: 'inventory_item',
      entityId: id,
      before: { quantity: Number(current.quantity) },
      after: {
        quantity: Number(result.item.quantity),
        movement,
        note: body.note?.trim() ?? null,
      },
      companyId: current.companyId,
      request,
    });

    return created({ movement: result.row, item: result.item });
  } catch (err) {
    if (err?.userMessage) return badRequest(err.userMessage);
    return routeError('[api/inventory/:id/movements POST]', err);
  }
}
