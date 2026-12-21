/**
 * บัญชีคุมสต็อกจากเอกสาร — ขาย รับของ ยกเลิก ลดหนี้ ใช้ฟังก์ชันชุดเดียวกัน
 *
 * กติกาเดียวกับหน้าคลัง (lib/inventory.js): stock_movements.quantity เป็นส่วนต่างมีเครื่องหมาย
 * (เข้า = บวก, ออก = ลบ) และผลรวมต่อสินค้าต้องเท่ากับ inventory_items.quantity เสมอ
 * ทุกแถวที่มาจากเอกสารมี sourceDocType + sourceDocId เพื่อย้อนกลับได้ทั้งใบ
 *
 * ทุกฟังก์ชันรับ tx — ต้องเรียกในทรานแซกชันเดียวกับการบันทึกเอกสาร
 */

import { round2 } from './tax.js';
import { weightedAverageCost } from './inventory.js';

/**
 * ลงการเคลื่อนไหวของเอกสาร และปรับยอดคงเหลือ
 *
 * @param {import('@prisma/client').Prisma.TransactionClient} tx
 * @param {{ companyId, sourceDocType, sourceDocId, reference, note?, createdById?,
 *           lines: { itemId, delta: number, unitCost?: number|null, movement?: string }[],
 *           averageCost?: boolean }} opts
 *   delta: บวก = ของเข้า, ลบ = ของออก · averageCost = คิดต้นทุนเฉลี่ยใหม่ตอนของเข้า (รับซื้อ)
 */
export async function postStock(tx, { companyId, sourceDocType, sourceDocId, reference, note = null, createdById = null, lines, averageCost = false }) {
  // รวมบรรทัดสินค้าเดียวกัน (ยิงซ้ำหลายบรรทัด) — ต้นทุนรวมถ่วงตามจำนวน
  const merged = new Map();
  for (const l of lines) {
    if (!l.itemId || !Number(l.delta)) continue;
    const m = merged.get(l.itemId) ?? { itemId: l.itemId, delta: 0, costTotal: 0, costQty: 0, movement: l.movement };
    m.delta = round2(m.delta + Number(l.delta));
    if (l.unitCost != null && Number(l.delta) > 0) {
      m.costTotal += Number(l.unitCost) * Number(l.delta);
      m.costQty += Number(l.delta);
    }
    merged.set(l.itemId, m);
  }
  if (!merged.size) return [];

  const items = await tx.inventoryItem.findMany({
    where: { id: { in: [...merged.keys()] }, companyId },
    select: { id: true, quantity: true, unitCost: true, tracksStock: true },
  });
  const out = [];
  for (const it of items) {
    if (!it.tracksStock) continue; // ค่าแรง/บริการ ไม่มีสต็อก
    const m = merged.get(it.id);
    if (!m || m.delta === 0) continue;
    const incomingCost = m.costQty > 0 ? m.costTotal / m.costQty : null;
    const nextCost =
      averageCost && m.delta > 0 && incomingCost != null
        ? weightedAverageCost({ currentQty: it.quantity, currentCost: it.unitCost, incomingQty: m.delta, incomingCost })
        : it.unitCost;
    await tx.stockMovement.create({
      data: {
        companyId,
        itemId: it.id,
        movement: m.movement ?? (m.delta > 0 ? 'receive' : 'issue'),
        quantity: m.delta,
        unitCostAtMove: incomingCost ?? it.unitCost,
        reference: reference?.slice(0, 120) ?? null,
        note,
        createdById,
        sourceDocType,
        sourceDocId,
      },
    });
    await tx.inventoryItem.update({
      where: { id: it.id },
      data: { quantity: { increment: m.delta }, ...(nextCost !== it.unitCost ? { unitCost: nextCost } : {}) },
    });
    out.push({ itemId: it.id, delta: m.delta });
  }
  return out;
}

/**
 * กลับรายการสต็อกทั้งหมดของเอกสาร (ยกเลิกบิลขาย/ใบรับของ)
 * ผลรวมการเคลื่อนไหวของเอกสารนั้นจะกลายเป็น 0 — ต้นทุนเฉลี่ยไม่ถูกย้อน (ย้อนไม่ได้อย่างถูกต้อง
 * เมื่อมีการขายเกิดขึ้นหลังรับของแล้ว) ให้แก้ต้นทุนที่หน้าสินค้าถ้าจำเป็น
 */
export async function reverseStock(tx, { companyId, sourceDocType, sourceDocId, reference, note, createdById = null }) {
  const rows = await tx.stockMovement.groupBy({
    by: ['itemId'],
    where: { companyId, sourceDocType, sourceDocId },
    _sum: { quantity: true },
  });
  const lines = rows
    .map((r) => ({ itemId: r.itemId, delta: round2(-Number(r._sum.quantity ?? 0)) }))
    .filter((l) => l.delta !== 0);
  return postStock(tx, { companyId, sourceDocType, sourceDocId, reference, note, createdById, lines });
}

/**
 * ต้นทุนเฉลี่ยหลังแก้ใบรับของ — ถอดผลของการรับครั้งเดิมออกแล้วใส่ค่าที่ถูกต้องแทน
 *
 * ถ้ายังไม่มีการขาย/เบิกหลังรับครั้งนั้น ได้ค่าเท่ากับรับด้วยตัวเลขที่ถูกตั้งแต่แรกพอดี
 * ถ้ามีการขายไปแล้ว ของที่ขายไปคิดต้นทุนเดิมไปแล้ว ส่วนต่างจะไปตกกับของที่เหลือ (ค่าประมาณ)
 * กติกาขอบเหมือน weightedAverageCost: ส่วนที่เหลือหลังถอดว่าง/ติดลบ = ใช้ราคาใหม่ทั้งก้อน
 */
export function revisedAverageCost({ qtyNow, costNow, oldQty, oldCost, newQty, newCost }) {
  const qNow = Number(qtyNow ?? 0);
  const cNow = Number(costNow ?? 0);
  const restQty = qNow - Number(oldQty ?? 0);
  const restValue = qNow * cNow - Number(oldQty ?? 0) * Number(oldCost ?? 0);
  const inQty = Number(newQty ?? 0);
  const inCost = Number(newCost ?? 0);
  if (!(inQty > 0) || !(inCost > 0)) {
    return restQty > 0 && restValue > 0 ? round2(restValue / restQty) : costNow ?? null;
  }
  if (restQty <= 0 || restValue <= 0) return round2(inCost);
  return round2((restValue + inQty * inCost) / (restQty + inQty));
}

/**
 * ลงสต็อกตามการแก้ใบรับของ — ลงเฉพาะส่วนต่างจำนวน และปรับต้นทุนเฉลี่ยใหม่
 *
 * การเคลื่อนไหวผูกกับเอกสารเดิม (sourceDocId เดียวกัน) ยกเลิกใบทีหลัง reverseStock
 * จึงคืนได้ครบทั้งยอดเดิมและยอดที่แก้
 *
 * @param {{ companyId, sourceDocType, sourceDocId, reference, note?, createdById?,
 *           changes: { itemId, oldQty, oldCost, newQty, newCost }[] }} opts
 */
export async function reviseStockReceipt(tx, { companyId, sourceDocType, sourceDocId, reference, note = null, createdById = null, changes }) {
  // รวมบรรทัดสินค้าเดียวกัน — ต้นทุนถ่วงตามจำนวน
  const merged = new Map();
  for (const c of changes) {
    if (!c.itemId) continue;
    const m = merged.get(c.itemId) ?? { itemId: c.itemId, oldQty: 0, oldValue: 0, newQty: 0, newValue: 0 };
    m.oldQty += Number(c.oldQty) || 0;
    m.oldValue += (Number(c.oldQty) || 0) * (Number(c.oldCost) || 0);
    m.newQty += Number(c.newQty) || 0;
    m.newValue += (Number(c.newQty) || 0) * (Number(c.newCost) || 0);
    merged.set(c.itemId, m);
  }
  if (!merged.size) return [];

  const items = await tx.inventoryItem.findMany({
    where: { id: { in: [...merged.keys()] }, companyId },
    select: { id: true, quantity: true, unitCost: true, tracksStock: true },
  });
  const out = [];
  for (const it of items) {
    if (!it.tracksStock) continue;
    const m = merged.get(it.id);
    const delta = round2(m.newQty - m.oldQty);
    const nextCost = revisedAverageCost({
      qtyNow: it.quantity,
      costNow: it.unitCost,
      oldQty: m.oldQty,
      oldCost: m.oldQty > 0 ? m.oldValue / m.oldQty : 0,
      newQty: m.newQty,
      newCost: m.newQty > 0 ? m.newValue / m.newQty : 0,
    });
    const costChanged = nextCost != null && Number(nextCost) !== Number(it.unitCost ?? NaN);
    if (delta === 0 && !costChanged) continue;
    if (delta !== 0) {
      await tx.stockMovement.create({
        data: {
          companyId,
          itemId: it.id,
          movement: delta > 0 ? 'receive' : 'issue',
          quantity: delta,
          unitCostAtMove: m.newQty > 0 ? round2(m.newValue / m.newQty) : it.unitCost,
          reference: reference?.slice(0, 120) ?? null,
          note,
          createdById,
          sourceDocType,
          sourceDocId,
        },
      });
    }
    await tx.inventoryItem.update({
      where: { id: it.id },
      data: { ...(delta !== 0 ? { quantity: { increment: delta } } : {}), ...(costChanged ? { unitCost: nextCost } : {}) },
    });
    out.push({ itemId: it.id, delta, unitCost: nextCost });
  }
  return out;
}
