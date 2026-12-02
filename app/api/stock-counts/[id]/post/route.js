/**
 * POST /api/stock-counts/:id/post — บันทึกยอดที่นับได้เข้าคลัง { zeroUncounted?: boolean }
 *
 * ทุกบรรทัดกลายเป็นการเคลื่อนไหวแบบ adjust (ส่วนต่าง = นับได้ − ยอดในระบบ ณ ตอนนั้น)
 * แล้วตั้งยอดคงเหลือเท่ากับที่นับ — เหมือนกด "ปรับยอดตามการนับจริง" ทีละรายการ แต่ทำทั้งรอบ
 * ในทรานแซกชันเดียว ถ้าล้มกลางทาง ไม่มีรายการไหนถูกปรับ
 *
 * zeroUncounted = นับทั้งร้าน: สินค้าที่ตัดสต็อกแต่ไม่อยู่ในรอบนับและยอดไม่เป็น 0 จะถูกปรับเป็น 0
 * (ใช้ตอนนับยอดยกมาครั้งแรก) ไม่ติ๊ก = ปรับเฉพาะรายการที่นับ (นับบางชั้น/บางกลุ่ม)
 *
 * ยอดในระบบอ่านตอนบันทึก ไม่ใช่ตอนยิง — ระหว่างนับมีการขายเกิดขึ้นได้ ให้นับช่วงร้านปิด
 * หรือบันทึกทันทีหลังนับเสร็จ
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { PRODUCT_TYPE } from '@/lib/shop';
import { round2 } from '@/lib/tax';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, readJson, routeError, isUuid } from '@/lib/json';

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'inventory.manage');
  if (response) return response;
  const { id } = await params;
  if (!isUuid(id)) return badRequest('ไม่พบรอบนับนี้');
  const body = await readJson(request);
  const zeroUncounted = body?.zeroUncounted === true;

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        // ล็อกรอบนับไว้ก่อน — กดบันทึกซ้ำสองครั้งพร้อมกันต้องไม่ปรับยอดสองรอบ
        const claimed = await tx.stockCount.updateMany({
          where: { id, companyId: session.companyId, status: 'open' },
          data: { status: 'posted', postedAt: new Date(), postedById: session.sub, zeroUncounted },
        });
        if (!claimed.count) throw Object.assign(new Error('closed'), { userMessage: 'รอบนับนี้บันทึกหรือยกเลิกไปแล้ว' });
        const count = await tx.stockCount.findUnique({ where: { id }, include: { lines: true } });
        const reference = `นับสต็อก: ${count.name}`.slice(0, 120);

        const items = await tx.inventoryItem.findMany({
          where: { id: { in: count.lines.map((l) => l.itemId) } },
          select: { id: true, quantity: true, unitCost: true },
        });
        const byId = new Map(items.map((i) => [i.id, i]));

        // คำนวณทั้งรอบในแอป แล้วเขียนเป็นก้อน — นับทั้งร้านมีหลายพันบรรทัด ยิงทีละแถวบนฐานที่อยู่
        // ต่างภูมิภาคจะใช้เวลาหลายนาที
        const lineIds = [];
        const lineSystem = [];
        const moves = [];
        const qtyIds = [];
        const qtyValues = [];
        for (const line of count.lines) {
          const it = byId.get(line.itemId);
          if (!it) continue;
          const current = Number(it.quantity);
          const counted = Number(line.countedQty);
          lineIds.push(line.id);
          lineSystem.push(current);
          const delta = round2(counted - current);
          if (delta === 0) continue;
          moves.push({
            companyId: count.companyId,
            itemId: it.id,
            movement: 'adjust',
            quantity: delta,
            unitCostAtMove: it.unitCost,
            reference,
            note: `ยอดในระบบ ${current} นับได้ ${counted}`,
            createdById: session.sub,
            sourceDocType: 'stock_count',
            sourceDocId: count.id,
          });
          qtyIds.push(it.id);
          qtyValues.push(counted);
        }
        const adjusted = qtyIds.length;

        let zeroed = 0;
        const newLines = [];
        if (zeroUncounted) {
          const rest = await tx.inventoryItem.findMany({
            where: {
              companyId: count.companyId,
              itemType: PRODUCT_TYPE,
              tracksStock: true,
              deletedAt: null,
              id: { notIn: count.lines.map((l) => l.itemId) },
              NOT: { quantity: 0 },
            },
            select: { id: true, quantity: true, unitCost: true },
          });
          for (const it of rest) {
            const current = Number(it.quantity);
            newLines.push({ countId: count.id, itemId: it.id, countedQty: 0, systemQty: current, updatedById: session.sub });
            moves.push({
              companyId: count.companyId,
              itemId: it.id,
              movement: 'adjust',
              quantity: round2(-current),
              unitCostAtMove: it.unitCost,
              reference,
              note: `ไม่อยู่ในรอบนับ (นับทั้งร้าน) — ยอดในระบบ ${current} ปรับเป็น 0`,
              createdById: session.sub,
              sourceDocType: 'stock_count',
              sourceDocId: count.id,
            });
            qtyIds.push(it.id);
            qtyValues.push(0);
          }
          zeroed = rest.length;
        }

        if (lineIds.length) {
          await tx.$executeRaw`UPDATE stock_count_lines l SET "systemQty" = v.q
            FROM unnest(${lineIds}::uuid[], ${lineSystem}::numeric[]) AS v(id, q) WHERE l.id = v.id`;
        }
        if (newLines.length) await tx.stockCountLine.createMany({ data: newLines });
        if (moves.length) await tx.stockMovement.createMany({ data: moves });
        if (qtyIds.length) {
          await tx.$executeRaw`UPDATE inventory_items i SET quantity = v.q, "updatedAt" = now()
            FROM unnest(${qtyIds}::uuid[], ${qtyValues}::numeric[]) AS v(id, q) WHERE i.id = v.id`;
        }
        return { lines: count.lines.length, adjusted, zeroed };
      },
      { timeout: 120_000 }
    );

    await writeAudit({ session, action: 'stock.count.post', entityType: 'stock_count', entityId: id, after: { ...result, zeroUncounted }, request });
    return ok(result);
  } catch (err) {
    if (err?.userMessage) return badRequest(err.userMessage);
    return routeError('[api/stock-counts/:id/post POST]', err);
  }
}
