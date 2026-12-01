/**
 * หม้อโปรด — การเขียนข้อมูล (รับของ เบิกใช้ ตัดของเสีย เปลี่ยนสถานะ ปิดงาน)
 *
 * ยกตรรกะมาจากระบบเดิมทั้งหมด โดยแก้จุดที่ระบบเดิมมีปัญหาไว้สองจุดและระบุไว้ตรงที่แก้
 *
 * หลักที่ยึดทุกฟังก์ชันในไฟล์นี้:
 *
 *   1. **ต้นทุน snapshot ณ เวลาที่ใช้** — order_materials_usage.unitCostAtUse
 *      ถูกเขียนตอนเบิก และไม่มีใครไป join ล็อตย้อนหลังเพื่อหาต้นทุนอีก
 *      ราคาซื้อรอบใหม่จึงไม่ย้อนไปเปลี่ยนกำไรของงานที่ปิดไปแล้ว
 *
 *   2. **ทุกการเคลื่อนไหวลง stock_movements** — ยอดคงเหลือในตารางวัตถุดิบเป็นค่าสรุป
 *      ที่คำนวณใหม่ได้เสมอ ถ้าสองค่าไม่ตรงกันให้เชื่อการเคลื่อนไหว
 *
 *   3. **เบิกไม่พอ = ไม่เบิกเลย** — ระบบเดิมโยน error เมื่อของไม่พอ ไม่เบิกบางส่วน
 *      เพราะออเดอร์ที่ได้วัตถุดิบครึ่งเดียวทำอาหารไม่ได้อยู่ดี
 */

import { prisma, INCLUDING_DELETED } from './db.js';
import {
  roleAllowed,
  safeParseRoles,
  ISSUE_REASONS,
  WASTE_TYPES,
  CLOSING_REQUIREMENTS,
  DELIVERY_COST_TYPE,
} from './catering-workflow.js';
import { formatDateTh } from './thai.js';

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const round3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const num = (v) => Number(v ?? 0);

/** ข้อผิดพลาดที่ควรตอบผู้ใช้ตรง ๆ ไม่ใช่ 500 */
export class CateringError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.userMessage = message;
    this.status = status;
  }
}

// -----------------------------------------------------------------------------
// เลขที่เอกสาร
// -----------------------------------------------------------------------------

/**
 * เลขรันของเอกสารหม้อโปรด
 *
 * ระบบเดิมใช้ `COUNT(*)+1` ซึ่งพังเมื่อมีการลบแถว และชนกันเมื่อสองคนกดพร้อมกัน
 * ที่นี่ใช้ค่าสูงสุดที่มีอยู่จริง + ทำในทรานแซกชันเดียวกับที่สร้างแถว
 */
async function nextNumber(tx, { model, field, prefix, width = 4 }) {
  const last = await tx[model].findFirst({
    where: { [field]: { startsWith: prefix }, ...INCLUDING_DELETED },
    orderBy: { [field]: 'desc' },
    select: { [field]: true },
  });
  const lastSeq = last ? Number(String(last[field]).slice(prefix.length)) : 0;
  return `${prefix}${String((Number.isFinite(lastSeq) ? lastSeq : 0) + 1).padStart(width, '0')}`;
}

const ym = (d = new Date()) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
const ymd = (d = new Date()) =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

// -----------------------------------------------------------------------------
// คลังวัตถุดิบ
// -----------------------------------------------------------------------------

/** รับวัตถุดิบเข้าคลังเป็นล็อตใหม่ */
export async function receiveStock({ companyId, materialId, input, actor }) {
  const quantity = num(input.quantity);
  const unitCost = num(input.unitCost);

  if (!(quantity > 0)) throw new CateringError('จำนวนที่รับเข้าต้องมากกว่า 0');
  if (!(unitCost >= 0)) throw new CateringError('ราคาต่อหน่วยต้องไม่ติดลบ');

  const material = await prisma.ctrMaterial.findFirst({ where: { id: materialId, companyId } });
  if (!material) throw new CateringError('ไม่พบวัตถุดิบนี้', 404);

  // ของสดต้องมีวันหมดอายุ ไม่งั้น FEFO ไม่มีอะไรให้เรียงแล้วของจะค้างจนเสีย
  if (material.isPerishable && !input.expiryDate) {
    throw new CateringError(`${material.name} เป็นของสด ต้องระบุวันหมดอายุ`);
  }

  return prisma.$transaction(async (tx) => {
    const lotNumber = await nextNumber(tx, {
      model: 'ctrInventoryLot',
      field: 'lotNumber',
      prefix: `LOT-${ymd()}-`,
    });

    const lot = await tx.ctrInventoryLot.create({
      data: {
        companyId,
        materialId,
        lotNumber,
        externalLotNumber: input.externalLotNumber?.trim() || null,
        supplierId: input.supplierId || null,
        receivedDate: input.receivedDate ? new Date(input.receivedDate) : new Date(),
        expiryDate: input.expiryDate ? new Date(input.expiryDate) : null,
        manufactureDate: input.manufactureDate ? new Date(input.manufactureDate) : null,
        initialQuantity: quantity,
        remainingQuantity: quantity,
        reservedQuantity: 0,
        unitCost,
        totalCost: round2(quantity * unitCost),
        purchaseOrderRef: input.purchaseOrderRef?.trim() || null,
        invoiceRef: input.invoiceRef?.trim() || null,
        status: 'active',
        notes: input.notes?.trim() || null,
      },
    });

    await tx.ctrStockMovement.create({
      data: {
        companyId,
        materialId,
        lotId: lot.id,
        movementType: 'receive',
        quantity, // รับเข้าเป็นบวก
        unitCostSnapshot: unitCost,
        referenceType: 'inventory_lots',
        referenceId: lot.id,
        performedBy: actor?.name ?? null,
        notes: `รับเข้าล็อต ${lotNumber}`,
      },
    });

    const material = await recomputeMaterial(tx, materialId);
    return { lot, material };
  });
}

/**
 * เลือกล็อตตามหลัก FEFO แล้วหักออกจริง พร้อมบันทึกต้นทุน ณ เวลาที่ใช้
 *
 * @param {object} tx  ต้องอยู่ในทรานแซกชันเสมอ — การหักล็อตกับการบันทึกต้องไปด้วยกัน
 */
export async function consumeFefo(
  tx,
  { companyId, materialId, quantity, orderId, orderItemId, actor, asOfDate }
) {
  const need = round3(num(quantity));
  if (!(need > 0)) throw new CateringError('จำนวนที่เบิกต้องมากกว่า 0');

  const material = await tx.ctrMaterial.findFirst({ where: { id: materialId, companyId } });
  if (!material) throw new CateringError('ไม่พบวัตถุดิบนี้', 404);

  /**
   * วันที่ใช้ตัดสินว่าของหมดอายุหรือยัง — ไม่ใช่ "วันนี้" เสมอไป
   *
   * การตัดสต๊อกมักทำย้อนหลังหลายวันหลังงานจบ (ครัวทำอาหารวันงาน แล้วแอดมินมาคีย์
   * ต้นทุนทีหลัง) ถ้าวัดจากวันนี้ ของที่ยังดีอยู่ ณ วันทำอาหารจะถูกปฏิเสธเพราะ
   * เพิ่งหมดอายุไปเมื่อวาน — ต้นทุนก้อนนั้นจะลงออเดอร์ไม่ได้เลย และของก็ค้างใน
   * ระบบตลอดไปทั้งที่กินไปแล้ว (เจอจริง: OD-202609-0005 งานวันที่ 2 ก.ย.
   * ล็อตหมูสามชั้นหมดอายุ 11 ก.ย. มาคีย์วันที่ 14 ก.ย. แล้วตัดไม่ได้)
   *
   * ใช้วันที่เร็วกว่าระหว่างวันนี้กับวันงาน — ย่อนหลังได้ แต่ล่วงหน้าไม่ได้
   * งานในอนาคตจึงยังตัดของที่หมดอายุแล้วไม่ได้เหมือนเดิม
   */
  const today = startOfToday();
  const asOf = asOfDate && new Date(asOfDate) < today ? startOfDay(asOfDate) : today;

  const lotFilter = {
    companyId,
    materialId,
    status: 'active',
    deletedAt: null,
    remainingQuantity: { gt: 0 },
  };

  const lots = await tx.ctrInventoryLot.findMany({
    where: {
      ...lotFilter,
      // ล็อตที่หมดอายุแล้วห้ามเบิกไปทำอาหาร — ต้องตัดเป็นของเสียเท่านั้น
      OR: [{ expiryDate: null }, { expiryDate: { gte: asOf } }],
    },
    // ของที่หมดอายุก่อนถูกใช้ก่อน · ล็อตไม่มีวันหมดอายุไว้ท้ายสุด
    orderBy: [{ expiryDate: { sort: 'asc', nulls: 'last' } }, { receivedDate: 'asc' }, { id: 'asc' }],
  });

  const picks = [];
  let remaining = need;

  for (const lot of lots) {
    if (remaining <= 0) break;
    const available = round3(num(lot.remainingQuantity) - num(lot.reservedQuantity));
    if (available <= 0) continue;

    const take = round3(Math.min(available, remaining));
    picks.push({ lot, quantity: take, unitCost: num(lot.unitCost), cost: round2(take * num(lot.unitCost)) });
    remaining = round3(remaining - take);
  }

  if (remaining > 0.0001) {
    /**
     * บอกให้ตรงสาเหตุ — "ในคลังไม่พอ" ทั้งที่หน้าจอขึ้นว่าเหลือพอ ทำให้คนกรอก
     * นึกว่าระบบพัง แล้วกดซ้ำอยู่อย่างนั้น ของที่ถูกกันไว้เพราะหมดอายุต้องบอกออกมา
     * พร้อมทางออก (ตัดเป็นของเสีย) ไม่ใช่ปล่อยให้ไปเดาเอง
     */
    const expired = await tx.ctrInventoryLot.findMany({
      where: { ...lotFilter, expiryDate: { lt: asOf } },
      orderBy: { expiryDate: 'asc' },
    });
    const expiredQty = round3(
      expired.reduce((sum, l) => sum + Math.max(0, num(l.remainingQuantity) - num(l.reservedQuantity)), 0)
    );

    if (expiredQty > 0) {
      const first = expired[0];
      throw new CateringError(
        `${material.name} เบิกไม่ได้ — ของที่เหลือ ${expiredQty} ${material.baseUnit} หมดอายุไปแล้ว ` +
          `(ล็อต ${first.lotNumber} หมดอายุ ${formatDateTh(first.expiryDate)}) ` +
          `ของหมดอายุเบิกไปทำอาหารไม่ได้ ให้ตัดเป็นของเสียในหน้าคลัง แล้วรับของล็อตใหม่เข้ามา`
      );
    }

    throw new CateringError(
      `${material.name} ในคลังไม่พอ — ขาดอีก ${remaining} ${material.baseUnit}`
    );
  }

  for (const pick of picks) {
    const nextRemaining = round3(num(pick.lot.remainingQuantity) - pick.quantity);

    await tx.ctrInventoryLot.update({
      where: { id: pick.lot.id },
      data: {
        remainingQuantity: nextRemaining,
        // ระบบเดิมใช้ CASE บนค่าก่อนอัปเดต ทำให้ล็อตที่หมดพอดีไม่ถูกทำเครื่องหมาย
        // แล้วค้างเป็น active ทั้งที่เหลือศูนย์ — ที่นี่เทียบกับค่าหลังหักจึงถูกต้อง
        status: nextRemaining <= 0 ? 'depleted' : pick.lot.status,
      },
    });

    await tx.ctrOrderMaterialUsage.create({
      data: {
        orderId,
        orderItemId: orderItemId ?? null,
        lotId: pick.lot.id,
        materialId,
        quantityUsed: pick.quantity,
        unitCostAtUse: pick.unitCost, // ★ snapshot — ห้าม join ล็อตย้อนหลัง
        totalCost: pick.cost,
        usedAt: new Date(),
        notes: actor?.name ? `เบิกโดย ${actor.name}` : null,
      },
    });

    await tx.ctrStockMovement.create({
      data: {
        companyId,
        materialId,
        lotId: pick.lot.id,
        movementType: 'consume',
        quantity: -pick.quantity, // ของออกเป็นลบ
        unitCostSnapshot: pick.unitCost,
        referenceType: 'orders',
        referenceId: orderId,
        performedBy: actor?.name ?? null,
      },
    });
  }

  await recomputeMaterial(tx, materialId);

  return {
    picks: picks.map((p) => ({
      lotId: p.lot.id,
      lotNumber: p.lot.lotNumber,
      expiryDate: p.lot.expiryDate,
      quantity: p.quantity,
      unitCostAtUse: p.unitCost,
      cost: p.cost,
    })),
    totalCost: round2(picks.reduce((s, p) => s + p.cost, 0)),
  };
}

/**
 * ตัดสต๊อกด้วยมือ — ของออกจากคลังโดยไม่ได้ผูกกับออเดอร์ใบไหน
 *
 * ใช้กับของที่หายไปจากคลังด้วยเหตุผลที่ไม่ใช่การทำอาหารให้ลูกค้า เช่น ใช้ในครัว
 * ประจำวัน ทดลองสูตร ให้ชิม หรือปรับยอดหลังนับสต๊อก
 *
 * ต่างจาก consumeFefo ตรงที่**ไม่สร้างแถว order_materials_usage** เพราะไม่มีออเดอร์
 * ให้ผูก ต้นทุนก้อนนี้จึงไม่ไปโผล่ในกำไรของงานใดงานหนึ่ง — ถ้าเอาไปผูกมั่ว ๆ กับ
 * ออเดอร์ที่ใกล้ที่สุด กำไรของงานนั้นจะผิดโดยไม่มีใครรู้
 *
 * ต่างจาก logWaste ตรงที่ของไม่ได้เสีย — แยกประเภทไว้เพื่อให้รายงานของเสียสะท้อน
 * ของที่เสียจริง ไม่ปนกับของที่เอาไปใช้งาน
 */
export async function issueStock({ companyId, materialId, input, actor }) {
  const quantity = round3(num(input.quantity));
  if (!(quantity > 0)) throw new CateringError('จำนวนที่ตัดต้องมากกว่า 0');
  if (!ISSUE_REASONS[input.reason]) throw new CateringError('กรุณาเลือกเหตุผลที่ตัดสต๊อก');
  if (ISSUE_REASONS[input.reason].needsNote && !input.note?.trim()) {
    throw new CateringError(`เหตุผล "${ISSUE_REASONS[input.reason].label}" ต้องระบุรายละเอียดเพิ่ม`);
  }

  return prisma.$transaction(async (tx) => {
    const material = await tx.ctrMaterial.findFirst({ where: { id: materialId, companyId } });
    if (!material) throw new CateringError('ไม่พบวัตถุดิบนี้', 404);

    const lots = await tx.ctrInventoryLot.findMany({
      where: {
        companyId,
        materialId,
        status: 'active',
        deletedAt: null,
        remainingQuantity: { gt: 0 },
      },
      // FEFO เหมือนตอนเบิกเข้าออเดอร์ — ของใกล้หมดอายุถูกใช้ก่อนเสมอ
      // แต่ที่นี่ไม่ตัดล็อตที่หมดอายุออก เพราะการปรับยอดหลังนับสต๊อกต้องแตะได้ทุกล็อต
      orderBy: [{ expiryDate: { sort: 'asc', nulls: 'last' } }, { receivedDate: 'asc' }, { id: 'asc' }],
    });

    const picks = [];
    let remaining = quantity;

    for (const lot of lots) {
      if (remaining <= 0) break;
      const available = round3(num(lot.remainingQuantity) - num(lot.reservedQuantity));
      if (available <= 0) continue;

      const take = round3(Math.min(available, remaining));
      picks.push({ lot, quantity: take, unitCost: num(lot.unitCost), cost: round2(take * num(lot.unitCost)) });
      remaining = round3(remaining - take);
    }

    if (remaining > 0.0001) {
      throw new CateringError(
        `${material.name} ในคลังไม่พอ — ขาดอีก ${remaining} ${material.baseUnit}`
      );
    }

    const reasonLabel = ISSUE_REASONS[input.reason].label;
    const note = [reasonLabel, input.note?.trim()].filter(Boolean).join(' — ').slice(0, 255);

    for (const pick of picks) {
      const nextRemaining = round3(num(pick.lot.remainingQuantity) - pick.quantity);

      await tx.ctrInventoryLot.update({
        where: { id: pick.lot.id },
        data: {
          remainingQuantity: nextRemaining,
          status: nextRemaining <= 0 ? 'depleted' : pick.lot.status,
        },
      });

      await tx.ctrStockMovement.create({
        data: {
          companyId,
          materialId,
          lotId: pick.lot.id,
          movementType: 'adjust_out',
          quantity: -pick.quantity,
          unitCostSnapshot: pick.unitCost,
          referenceType: 'manual_issue',
          performedBy: actor?.name ?? null,
          notes: note,
        },
      });
    }

    const updated = await recomputeMaterial(tx, materialId);

    return {
      material: updated,
      quantity,
      totalCost: round2(picks.reduce((s, p) => s + p.cost, 0)),
      lots: picks.map((p) => ({ lotNumber: p.lot.lotNumber, quantity: p.quantity })),
      reason: reasonLabel,
    };
  });
}

/**
 * เบิกวัตถุดิบเข้าออเดอร์โดยยังไม่ปิดงาน
 *
 * ครัวเบิกของตอนเริ่มทำ ไม่ใช่ตอนปิดงาน — ถ้าให้ตัดสต๊อกได้เฉพาะตอนปิดงาน
 * ยอดคงเหลือในคลังจะสูงกว่าของจริงตลอดทั้งวัน แล้วคนสั่งซื้อก็ตัดสินใจจากตัวเลขที่ผิด
 *
 * เรียก consumeFefo ตัวเดียวกับที่การปิดงานใช้ ต้นทุนที่ได้จึงคิดด้วยวิธีเดียวกัน
 */
export async function consumeForOrder({ companyId, orderId, materials, actor, afterFinalize = false }) {
  const rows = (materials ?? [])
    .map((m) => ({ materialId: Number(m.materialId), quantity: round3(num(m.quantity)) }))
    .filter((m) => Number.isInteger(m.materialId) && m.quantity > 0);

  if (rows.length === 0) throw new CateringError('กรุณาเลือกวัตถุดิบและใส่จำนวนที่ใช้');

  return prisma.$transaction(async (tx) => {
    const order = await tx.ctrOrder.findFirst({
      where: { id: orderId, companyId, deletedAt: null },
      select: { id: true, finalizedAt: true, deliveryDate: true, eventDate: true },
    });
    if (!order) throw new CateringError('ไม่พบออเดอร์นี้', 404);
    /**
     * ออเดอร์ที่ปิดแล้วต้องยืนยันก่อนถึงจะแก้ต้นทุนได้
     *
     * ตัวเลขกำไรของงานที่ปิดไปแล้วถูกเอาไปใช้ต่อในรายงานและการตัดสินใจ การเปลี่ยน
     * โดยไม่ตั้งใจจึงต้องกันไว้ — แต่กันตายตัวก็ไม่ได้ เพราะออเดอร์ปิดเองอัตโนมัติ
     * ทันทีที่ตัดสต๊อกและใส่ค่าจัดส่งครบ คนที่เพิ่งตัดผิดจะไม่มีทางแก้เลยสักทาง
     */
    if (order.finalizedAt && !afterFinalize) {
      throw new CateringError(
        'ออเดอร์นี้ปิดงานแล้ว — ต้นทุนถูกล็อกไว้ตามที่บันทึกตอนปิด ถ้าต้องแก้จริงให้ยืนยันอีกครั้ง',
        409
      );
    }

    // วันที่ทำอาหารจริงของงานนี้ — ใช้ตัดสินเรื่องวันหมดอายุ (ดู consumeFefo)
    const asOfDate = order.deliveryDate ?? order.eventDate ?? null;

    const results = [];
    for (const row of rows) {
      results.push(await consumeFefo(tx, { ...row, companyId, orderId, actor, asOfDate }));
    }

    const updated = await recomputeOrderCosts(tx, orderId);
    return {
      order: updated,
      totalCost: round2(results.reduce((s, r) => s + r.totalCost, 0)),
      picks: results.flatMap((r) => r.picks),
    };
  });
}

/**
 * ยกเลิกการเบิกวัตถุดิบของออเดอร์หนึ่งแถว — คืนของกลับเข้าล็อตเดิม
 *
 * ตัดสต๊อกผิดเป็นเรื่องที่เกิดจริง (ใส่จำนวนเกินหนึ่งหลัก เลือกผิดตัว กดสองรอบ)
 * เดิมแก้ไม่ได้เลย ทางออกเดียวคือไปปรับยอดล็อตด้วยมือ ซึ่งทำให้ต้นทุนของออเดอร์
 * ยังผิดอยู่และไม่มีร่องรอยว่าเคยเบิกอะไรไปเท่าไหร่
 *
 * คืนเข้าล็อตเดิมเสมอ ไม่ใช่ล็อตที่ FEFO จะเลือกตอนนี้ — ของที่เบิกไปจากล็อตไหน
 * ก็ต้องกลับไปล็อตนั้น ไม่งั้นวันหมดอายุกับต้นทุนต่อหน่วยของทั้งสองล็อตจะเพี้ยน
 *
 * ล็อตที่เคยถูกทำเครื่องหมายว่าหมด (depleted) กลับมาเป็น active เมื่อมีของคืนเข้า
 * ส่วนล็อตที่ถูกทิ้ง/กักไว้ (disposed · quarantined) คงสถานะเดิมไว้ เพราะการคืนของ
 * ไม่ได้แปลว่าของนั้นกลับมาใช้ได้
 *
 * ลบแถวการเบิกทิ้งจริง (ไม่ใช่ soft delete) แต่บันทึกการเคลื่อนไหวย้อนกลับไว้แทน
 * — ประวัติที่อ่านแล้วเข้าใจคือ "เบิกออก แล้วคืนกลับ" ไม่ใช่แถวเบิกที่ซ่อนอยู่
 */
export async function reverseOrderUsage({ companyId, orderId, usageId, actor, afterFinalize = false }) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.ctrOrder.findFirst({
      where: { id: orderId, companyId, deletedAt: null },
      select: { id: true, finalizedAt: true },
    });
    if (!order) throw new CateringError('ไม่พบออเดอร์นี้', 404);
    // เหตุผลเดียวกับ consumeForOrder — งานที่ปิดแล้วต้องยืนยันก่อนแก้
    if (order.finalizedAt && !afterFinalize) {
      throw new CateringError(
        'ออเดอร์นี้ปิดงานแล้ว — ต้นทุนถูกล็อกไว้ตามที่บันทึกตอนปิด ถ้าต้องแก้จริงให้ยืนยันอีกครั้ง',
        409
      );
    }

    const usage = await tx.ctrOrderMaterialUsage.findFirst({
      where: { id: usageId, orderId },
      include: {
        lot: { select: { id: true, lotNumber: true, remainingQuantity: true, status: true } },
        material: { select: { id: true, name: true, baseUnit: true } },
      },
    });
    if (!usage) throw new CateringError('ไม่พบรายการเบิกนี้', 404);

    const quantity = round3(num(usage.quantityUsed));
    const nextRemaining = round3(num(usage.lot.remainingQuantity) + quantity);

    await tx.ctrInventoryLot.update({
      where: { id: usage.lotId },
      data: {
        remainingQuantity: nextRemaining,
        ...(usage.lot.status === 'depleted' ? { status: 'active' } : {}),
      },
    });

    await tx.ctrStockMovement.create({
      data: {
        companyId,
        materialId: usage.materialId,
        lotId: usage.lotId,
        movementType: 'return',
        quantity, // ของเข้าเป็นบวก — ตรงข้ามกับตอนเบิก
        unitCostSnapshot: usage.unitCostAtUse,
        referenceType: 'orders',
        referenceId: orderId,
        performedBy: actor?.name ?? null,
        notes: 'ยกเลิกการตัดสต๊อกของออเดอร์',
      },
    });

    await tx.ctrOrderMaterialUsage.delete({ where: { id: usage.id } });

    const material = await recomputeMaterial(tx, usage.materialId);
    const updated = await recomputeOrderCosts(tx, orderId);

    return {
      order: updated,
      material,
      returned: {
        name: usage.material?.name,
        quantity,
        unit: usage.material?.baseUnit,
        lotNumber: usage.lot?.lotNumber,
      },
    };
  });
}

/** ตัดของเสียออกจากล็อต */
export async function logWaste({ companyId, lotId, input, actor }) {
  const quantity = round3(num(input.quantity));
  if (!(quantity > 0)) throw new CateringError('จำนวนของเสียต้องมากกว่า 0');
  if (!WASTE_TYPES[input.wasteType]) throw new CateringError('กรุณาเลือกประเภทของเสีย');
  if (!input.reason?.trim() || input.reason.trim().length < 3) {
    throw new CateringError('กรุณาระบุสาเหตุอย่างน้อย 3 ตัวอักษร');
  }

  return prisma.$transaction(async (tx) => {
    const lot = await tx.ctrInventoryLot.findFirst({
      where: { id: lotId, companyId },
      include: { material: { select: { name: true, baseUnit: true } } },
    });
    if (!lot) throw new CateringError('ไม่พบล็อตนี้', 404);

    const available = round3(num(lot.remainingQuantity));
    if (quantity > available) {
      throw new CateringError(
        `ล็อตนี้เหลือ ${available} ${lot.material?.baseUnit} ตัดของเสีย ${quantity} ไม่ได้`
      );
    }

    const nextRemaining = round3(available - quantity);
    const unitCost = num(lot.unitCost);

    await tx.ctrInventoryLot.update({
      where: { id: lotId },
      data: { remainingQuantity: nextRemaining, status: nextRemaining <= 0 ? 'depleted' : lot.status },
    });

    const waste = await tx.ctrWasteLog.create({
      data: {
        companyId,
        lotId,
        materialId: lot.materialId,
        wasteType: input.wasteType,
        quantity,
        unitCostSnapshot: unitCost,
        totalCost: round2(quantity * unitCost),
        orderId: input.orderId || null,
        reason: input.reason.trim(),
        occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
        reportedBy: actor?.name ?? null,
      },
    });

    await tx.ctrStockMovement.create({
      data: {
        companyId,
        materialId: lot.materialId,
        lotId,
        movementType: 'waste',
        quantity: -quantity,
        unitCostSnapshot: unitCost,
        referenceType: 'waste_logs',
        referenceId: waste.id,
        performedBy: actor?.name ?? null,
        notes: input.reason.trim(),
      },
    });

    const material = await recomputeMaterial(tx, lot.materialId);
    return { waste, material };
  });
}

/**
 * ปรับยอดล็อตด้วยมือ (นับสต๊อกแล้วไม่ตรง)
 *
 * ถ้าปรับลดพร้อมระบุประเภทของเสีย ระบบจะบันทึกเป็น waste_logs ด้วย
 * — ระบบเดิมทำแบบนี้เพราะ "ของหายเพราะเน่า" กับ "ของหายเพราะนับผิด" ต้องแยกกัน
 * ในรายงานต้นทุน
 */
export async function adjustLot({ companyId, lotId, input, actor }) {
  const quantity = round3(num(input.quantity));
  const direction = input.direction === 'in' ? 'in' : 'out';

  if (!(quantity > 0)) throw new CateringError('จำนวนที่ปรับต้องมากกว่า 0');
  if (!input.reason?.trim() || input.reason.trim().length < 3) {
    throw new CateringError('กรุณาระบุเหตุผลอย่างน้อย 3 ตัวอักษร');
  }

  return prisma.$transaction(async (tx) => {
    const lot = await tx.ctrInventoryLot.findFirst({
      where: { id: lotId, companyId },
      include: { material: { select: { baseUnit: true } } },
    });
    if (!lot) throw new CateringError('ไม่พบล็อตนี้', 404);
    if (lot.status === 'disposed') throw new CateringError('ล็อตนี้ถูกทิ้งไปแล้ว ปรับยอดไม่ได้');

    const available = round3(num(lot.remainingQuantity));
    if (direction === 'out' && quantity > available) {
      throw new CateringError(`ล็อตนี้เหลือ ${available} ${lot.material?.baseUnit} ปรับลดเกินไม่ได้`);
    }

    const delta = direction === 'out' ? -quantity : quantity;
    const nextRemaining = round3(available + delta);
    const unitCost = num(lot.unitCost);

    // ล็อตที่เคยหมดแล้วมีของกลับเข้ามา ต้องกลับมาใช้งานได้
    const nextStatus =
      direction === 'out' && nextRemaining <= 0
        ? 'depleted'
        : lot.status === 'depleted' && nextRemaining > 0
          ? 'active'
          : lot.status;

    await tx.ctrInventoryLot.update({
      where: { id: lotId },
      data: { remainingQuantity: nextRemaining, status: nextStatus },
    });

    let wasteId = null;
    if (direction === 'out' && input.wasteType && WASTE_TYPES[input.wasteType]) {
      const waste = await tx.ctrWasteLog.create({
        data: {
          companyId,
          lotId,
          materialId: lot.materialId,
          wasteType: input.wasteType,
          quantity,
          unitCostSnapshot: unitCost,
          totalCost: round2(quantity * unitCost),
          reason: input.reason.trim(),
          occurredAt: new Date(),
          reportedBy: actor?.name ?? null,
        },
      });
      wasteId = waste.id;
    }

    await tx.ctrStockMovement.create({
      data: {
        companyId,
        materialId: lot.materialId,
        lotId,
        movementType: wasteId ? 'waste' : direction === 'out' ? 'adjust_out' : 'adjust_in',
        quantity: delta,
        unitCostSnapshot: unitCost,
        referenceType: wasteId ? 'waste_logs' : 'manual_adjustment',
        referenceId: wasteId,
        performedBy: actor?.name ?? null,
        notes: input.reason.trim(),
      },
    });

    const material = await recomputeMaterial(tx, lot.materialId);
    return { material, wasteLogged: Boolean(wasteId) };
  });
}

/** จำนวนวันที่ต่ออายุได้ในครั้งเดียว — เกินนี้ให้แก้วันหมดอายุตรง ๆ ที่รายการรับเข้า */
export const EXPIRY_EXTEND_DAYS = [1, 2, 3, 5, 7, 14, 30];

/**
 * ต่ออายุล็อตที่หมดอายุแล้ว (หรือใกล้หมด)
 *
 * ของจริงมีสองกรณีที่วันหมดอายุในระบบไม่ตรงกับของ: คีย์วันผิดตอนรับเข้า และของที่
 * เก็บดีกว่าที่คาด (แช่แข็งต่อ · ยังไม่เปิดถุง) ครัวตรวจแล้วว่ายังใช้ได้ แต่ระบบ
 * ห้ามเบิกไปแล้ว ทางออกเดียวที่เหลือคือตัดเป็นของเสียทิ้งทั้งที่ของยังดี ซึ่งทั้ง
 * เสียของและทำให้ต้นทุนของเสียในรายงานสูงเกินจริง
 *
 * ต่ออายุจาก **วันหมดอายุเดิม** ไม่ใช่จากวันนี้ — ของที่หมดอายุไปแล้ว 3 วันแล้ว
 * ต่อ 1 วัน ต้องยังถือว่าหมดอายุอยู่ ไม่ใช่กลายเป็นใช้ได้ถึงพรุ่งนี้ คนกดจึงต้อง
 * เลือกจำนวนวันที่สะท้อนอายุจริงของของ ไม่ใช่แค่กดให้ผ่าน
 *
 * ทุกครั้งต้องมีเหตุผล และถูกบันทึกต่อท้ายหมายเหตุของล็อตให้เห็นถาวรว่าใครต่อเมื่อไร
 */
export async function extendLotExpiry({ companyId, lotId, days, reason, actor }) {
  const add = Number(days);
  if (!EXPIRY_EXTEND_DAYS.includes(add)) {
    throw new CateringError('กรุณาเลือกจำนวนวันที่ต่ออายุจากรายการที่กำหนด');
  }
  if (!reason?.trim() || reason.trim().length < 3) {
    throw new CateringError('กรุณาระบุเหตุผลที่ต่ออายุอย่างน้อย 3 ตัวอักษร — ของกินต้องตรวจย้อนได้');
  }

  return prisma.$transaction(async (tx) => {
    const lot = await tx.ctrInventoryLot.findFirst({
      where: { id: lotId, companyId },
      include: { material: { select: { name: true } } },
    });
    if (!lot) throw new CateringError('ไม่พบล็อตนี้', 404);
    if (lot.status === 'disposed') throw new CateringError('ล็อตนี้ถูกทิ้งไปแล้ว ต่ออายุไม่ได้');
    if (!lot.expiryDate) {
      throw new CateringError('ล็อตนี้ไม่ได้ระบุวันหมดอายุอยู่แล้ว จึงไม่ต้องต่ออายุ');
    }

    const before = new Date(lot.expiryDate);
    const after = new Date(before);
    after.setDate(after.getDate() + add);

    const stamp = `ต่ออายุ ${formatDateTh(before)} → ${formatDateTh(after)} (+${add} วัน) · ${reason.trim()}${
      actor?.name ? ` · ${actor.name}` : ''
    }`;

    const updated = await tx.ctrInventoryLot.update({
      where: { id: lotId },
      data: {
        expiryDate: after,
        notes: [lot.notes, stamp].filter(Boolean).join('\n'),
      },
    });

    // ยอดคงเหลือไม่เปลี่ยน แต่ "ของที่ใช้ได้" เปลี่ยน — คิดมูลค่าคลังใหม่ให้ตรง
    const material = await recomputeMaterial(tx, lot.materialId);

    return { lot: updated, material, before, after, days: add, materialName: lot.material?.name };
  });
}

/**
 * ประเภทการเคลื่อนไหวที่แก้ย้อนหลังได้
 *
 * แก้ได้เฉพาะรายการที่คนคีย์เองล้วน ๆ — รับเข้าและปรับยอด การพิมพ์จำนวนหรือราคา
 * ผิดตอนรับของเกิดขึ้นประจำ และเดิมแก้ไม่ได้เลย ทางเดียวคือไปปรับยอดเพิ่มอีกรายการ
 * ซึ่งทำให้ประวัติอ่านแล้วเหมือนของเข้าสองรอบทั้งที่เข้ารอบเดียว
 *
 * รายการที่ผูกกับที่อื่นแก้ไม่ได้ — เบิกใช้ผูกกับต้นทุนของออเดอร์ที่คิดไปแล้ว
 * ส่วนของเสียผูกกับใบบันทึกของเสีย การแก้ตรงนี้จะทำให้สองที่ไม่ตรงกันเงียบ ๆ
 */
const EDITABLE_MOVEMENTS = {
  receive: 'รับเข้า',
  adjust_in: 'ปรับเพิ่ม',
  adjust_out: 'ปรับลด',
};

/**
 * แก้รายการรับเข้า / ปรับยอด ที่บันทึกไปแล้ว
 *
 * ยอดคงเหลือของล็อตถูกขยับตาม **ส่วนต่าง** ของจำนวน ไม่ใช่เขียนทับ — ของที่ถูกเบิก
 * ออกไปหลังจากนั้นแล้วจึงไม่หายไปจากบัญชี (รับมา 50 เบิกไป 20 แก้เป็นรับ 100
 * ต้องเหลือ 80 ไม่ใช่ 100)
 *
 * @param {{companyId: string, movementId: number, input: object, actor: object}} args
 */
export async function editStockMovement({ companyId, movementId, input, actor }) {
  if (!input?.reason?.trim() || input.reason.trim().length < 3) {
    throw new CateringError('กรุณาระบุเหตุผลที่แก้อย่างน้อย 3 ตัวอักษร');
  }

  return prisma.$transaction(async (tx) => {
    const mv = await tx.ctrStockMovement.findFirst({
      where: { id: movementId, companyId },
      include: { lot: { include: { material: { select: { baseUnit: true, name: true } } } } },
    });
    if (!mv) throw new CateringError('ไม่พบรายการเคลื่อนไหวนี้', 404);

    const label = EDITABLE_MOVEMENTS[mv.movementType];
    if (!label) {
      const why = {
        consume: 'รายการเบิกใช้แก้ที่นี่ไม่ได้ — ต้นทุนผูกกับออเดอร์ไปแล้ว ให้แก้ที่การตัดสต๊อกของออเดอร์นั้น',
        waste: 'รายการของเสียแก้ที่นี่ไม่ได้ — ให้แก้ที่บันทึกของเสีย',
      };
      throw new CateringError(why[mv.movementType] ?? 'รายการประเภทนี้แก้ย้อนหลังไม่ได้ — แก้ได้เฉพาะรับเข้าและปรับยอด');
    }

    const lot = mv.lot;
    if (!lot) throw new CateringError('ไม่พบล็อตของรายการนี้', 404);
    if (lot.status === 'disposed') throw new CateringError('ล็อตนี้ถูกทิ้งไปแล้ว แก้ไม่ได้');

    const unitLabel = lot.material?.baseUnit ?? 'หน่วย';
    const sign = mv.movementType === 'adjust_out' ? -1 : 1;

    // ---- จำนวน ----
    const oldSigned = round3(num(mv.quantity));
    let newSigned = oldSigned;
    if (input.quantity != null && input.quantity !== '') {
      const qty = round3(num(input.quantity));
      if (!(qty > 0)) throw new CateringError('จำนวนต้องมากกว่า 0');
      newSigned = round3(qty * sign);
    }
    const delta = round3(newSigned - oldSigned);

    const remaining = round3(num(lot.remainingQuantity));
    const initial = round3(num(lot.initialQuantity));
    /**
     * ของที่ออกจากล็อตนี้ไปแล้ว — ตัวเลขนี้ห้ามเปลี่ยนจากการแก้ประวัติ
     *
     * ติดลบได้ เมื่อล็อตเคยถูกปรับเพิ่มหลังรับเข้า (ยอดคงเหลือมากกว่ายอดตั้งต้น)
     * กรณีนั้นไม่มีของถูกเบิกออกไป จึงไม่มีอะไรให้กัน — ตัวกันจริงคือยอดคงเหลือ
     * ห้ามติดลบ ที่ตรวจอยู่ด้านล่าง
     */
    const consumed = Math.max(0, round3(initial - remaining));

    const nextRemaining = round3(remaining + delta);
    if (nextRemaining < 0) {
      throw new CateringError(
        `แก้เป็นจำนวนนี้ไม่ได้ — ของถูกเบิกออกไปแล้ว ${consumed} ${unitLabel} ยอดคงเหลือจะติดลบ`
      );
    }

    // รับเข้าเป็นตัวกำหนดขนาดของล็อต แก้จำนวนจึงต้องขยับยอดตั้งต้นด้วย
    const nextInitial = mv.movementType === 'receive' ? round3(initial + delta) : initial;
    if (nextInitial < consumed) {
      throw new CateringError(
        `แก้เป็นจำนวนนี้ไม่ได้ — ล็อตนี้ถูกเบิกออกไปแล้ว ${consumed} ${unitLabel}`
      );
    }

    // ---- ต้นทุนต่อหน่วย ----
    // แก้ได้เฉพาะรายการรับเข้า เพราะนั่นคือราคาที่ซื้อของล็อตนี้มาจริง
    // รายการปรับยอดใช้ราคาของล็อตอยู่แล้ว ไม่มีราคาของตัวเองให้แก้
    let nextUnitCost = num(lot.unitCost);
    if (mv.movementType === 'receive' && input.unitCost != null && input.unitCost !== '') {
      const cost = num(input.unitCost);
      if (!(cost >= 0)) throw new CateringError('ต้นทุนต่อหน่วยต้องไม่ติดลบ');
      nextUnitCost = cost;
    }

    // ล็อตที่เคยหมดแล้วมีของกลับเข้ามา ต้องกลับมาใช้งานได้ และกลับกัน
    const nextStatus =
      nextRemaining <= 0 ? 'depleted' : lot.status === 'depleted' ? 'active' : lot.status;

    await tx.ctrInventoryLot.update({
      where: { id: lot.id },
      data: {
        remainingQuantity: nextRemaining,
        initialQuantity: nextInitial,
        unitCost: nextUnitCost,
        totalCost: round2(nextInitial * nextUnitCost),
        status: nextStatus,
        ...(mv.movementType === 'receive'
          ? {
              expiryDate: 'expiryDate' in input ? (input.expiryDate ? new Date(input.expiryDate) : null) : lot.expiryDate,
              externalLotNumber:
                'externalLotNumber' in input
                  ? input.externalLotNumber?.trim() || null
                  : lot.externalLotNumber,
            }
          : {}),
      },
    });

    const updated = await tx.ctrStockMovement.update({
      where: { id: movementId },
      data: {
        quantity: newSigned,
        unitCostSnapshot: mv.movementType === 'receive' ? nextUnitCost : mv.unitCostSnapshot,
        notes: 'notes' in input ? input.notes?.trim()?.slice(0, 255) || null : mv.notes,
      },
    });

    /**
     * รายการปรับยอดของล็อตเดียวกันต้องใช้ราคาเดียวกับล็อตเสมอ
     *
     * ปรับเพิ่ม/ปรับลดไม่มีราคาของตัวเอง — ตอนบันทึกมันคัดลอกราคาของล็อตมาใส่
     * พอราคาล็อตถูกแก้เพราะคีย์ผิด รายการพวกนี้จะค้างเป็นราคาเก่าและขัดกับ
     * ยอดคงเหลือที่คิดด้วยราคาใหม่ (เจอจริง: แก้รับเข้าเป็น 2.08 แล้วแถวปรับเพิ่ม
     * ยังขึ้น 2.70 ทั้งที่มูลค่าคลังคิดที่ 2.08 ไปแล้ว)
     *
     * ไม่แตะรายการเบิกใช้กับของเสีย — สองอย่างนั้นถูกลงบัญชีไปที่ต้นทุนออเดอร์และ
     * ใบบันทึกของเสียตามราคา ณ ตอนนั้นแล้ว การแก้ย้อนหลังจะทำให้สองที่ไม่ตรงกัน
     */
    const synced = await tx.ctrStockMovement.updateMany({
      where: {
        lotId: lot.id,
        movementType: { in: ['adjust_in', 'adjust_out'] },
        NOT: { unitCostSnapshot: nextUnitCost },
      },
      data: { unitCostSnapshot: nextUnitCost },
    });

    const material = await recomputeMaterial(tx, mv.materialId);

    return {
      movement: updated,
      material,
      label,
      syncedCostRows: synced.count,
      before: { quantity: oldSigned, unitCost: num(lot.unitCost), notes: mv.notes },
      after: { quantity: newSigned, unitCost: nextUnitCost, notes: updated.notes },
    };
  });
}

/** คิดยอดคงเหลือและมูลค่ารวมของวัตถุดิบใหม่จากล็อตที่ยังใช้ได้ */
export async function recomputeMaterial(tx, materialId) {
  const lots = await tx.ctrInventoryLot.findMany({
    where: { materialId, status: 'active', deletedAt: null },
    select: { remainingQuantity: true, unitCost: true },
  });

  const totalStock = round3(lots.reduce((s, l) => s + num(l.remainingQuantity), 0));
  const totalValue = round2(lots.reduce((s, l) => s + num(l.remainingQuantity) * num(l.unitCost), 0));

  return tx.ctrMaterial.update({
    where: { id: materialId },
    data: {
      totalStock,
      totalStockValue: totalValue,
      // ต้นทุนเฉลี่ยจากของที่มีอยู่จริง ใช้เป็นตัวประมาณตอนวางแผน
      // (ต้นทุนที่ลงบัญชียังเป็น snapshot ตอนเบิกเสมอ)
      avgCost: totalStock > 0 ? round2(totalValue / totalStock) : null,
    },
  });
}

// -----------------------------------------------------------------------------
// สถานะออเดอร์
// -----------------------------------------------------------------------------

/**
 * เปลี่ยนสถานะออเดอร์ตามตาราง transition
 *
 * ลำดับการตรวจสำคัญ — ตรงกับระบบเดิม:
 *   1. ล็อกออเดอร์ (กันสองคนกดพร้อมกัน)
 *   2. หาสถานะปลายทาง
 *   3. มี transition จาก → ถึง หรือไม่
 *   4. role ผ่านหรือไม่
 *   5. ต้องมีเหตุผลหรือไม่
 */
export async function changeOrderStatus({ companyId, orderId, toCode, session, notes, metadata }) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.ctrOrder.findFirst({
      where: { id: orderId, companyId, deletedAt: null },
      include: { currentStatus: true },
    });
    if (!order) throw new CateringError('ไม่พบออเดอร์นี้', 404);

    const target = await tx.ctrOrderStatus.findFirst({ where: { companyId, code: toCode } });
    if (!target) throw new CateringError(`ไม่รู้จักสถานะ "${toCode}"`);

    if (target.id === order.currentStatusId) {
      throw new CateringError(`ออเดอร์อยู่ในสถานะ "${target.nameTh}" อยู่แล้ว`);
    }

    const transition = await tx.ctrOrderStatusTransition.findFirst({
      where: { companyId, fromStatusId: order.currentStatusId, toStatusId: target.id },
    });
    if (!transition) {
      throw new CateringError(
        `เปลี่ยนจาก "${order.currentStatus?.nameTh}" ไป "${target.nameTh}" ไม่ได้`
      );
    }

    if (!roleAllowed({ roles: safeParseRoles(transition.requiredRoleCodes) }, session.role)) {
      throw new CateringError('ตำแหน่งของคุณไม่มีสิทธิ์เปลี่ยนสถานะนี้', 403);
    }

    if (transition.requiresNote && !notes?.trim()) {
      throw new CateringError('การเปลี่ยนสถานะนี้ต้องระบุเหตุผล');
    }

    const updated = await tx.ctrOrder.update({
      where: { id: orderId },
      data: {
        currentStatusId: target.id,
        statusChangedAt: new Date(),
        ...(toCode === 'cancelled'
          ? {
              cancelledAt: new Date(),
              cancellationReason: notes?.trim() ?? null,
            }
          : {}),
      },
      include: { currentStatus: true },
    });

    await tx.ctrOrderStatusHistory.create({
      data: {
        orderId,
        fromStatusId: order.currentStatusId,
        toStatusId: target.id,
        changedBy: session.name ?? null,
        notes: notes?.trim() || null,
        metadata: metadata ?? undefined,
      },
    });

    return { order: updated, from: order.currentStatus, to: target };
  });
}

// -----------------------------------------------------------------------------
// ปิดงาน (Complete Job)
// -----------------------------------------------------------------------------

/**
 * ปิดงานออเดอร์ — เบิกวัตถุดิบจริงทั้งหมด บันทึกต้นทุนอื่น แล้วคิดกำไรใหม่
 *
 * ระบบเดิมเรียกซ้ำแล้วเบิกซ้ำ (append-only ไม่ idempotent) ที่นี่กันไว้ด้วย
 * `finalizedAt` — ปิดงานไปแล้วเรียกอีกครั้งจะถูกปฏิเสธ ไม่ใช่หักสต๊อกสองรอบ
 */
export async function finalizeOrder({ companyId, orderId, input, session }) {
  const materials = Array.isArray(input?.materials) ? input.materials : [];
  const otherCosts = Array.isArray(input?.otherCosts) ? input.otherCosts : [];

  return prisma.$transaction(
    async (tx) => {
      const order = await tx.ctrOrder.findFirst({
        where: { id: orderId, companyId, deletedAt: null },
      });
      if (!order) throw new CateringError('ไม่พบออเดอร์นี้', 404);
      if (order.finalizedAt) {
        throw new CateringError('ออเดอร์นี้ปิดงานไปแล้ว — เบิกซ้ำจะทำให้สต๊อกหักสองรอบ', 409);
      }

      for (const m of materials) {
        await consumeFefo(tx, {
          companyId,
          materialId: m.materialId,
          quantity: m.quantity,
          orderId,
          orderItemId: m.orderItemId ?? null,
          actor: session,
          // วันงานจริง ไม่ใช่วันที่มาคีย์ (ดู consumeFefo)
          asOfDate: order.deliveryDate ?? order.eventDate ?? null,
        });
      }

      for (const c of otherCosts) {
        const amount = num(c.amount);
        if (!(amount >= 0)) throw new CateringError('ต้นทุนอื่นต้องไม่ติดลบ');
        await tx.ctrOrderOtherCost.create({
          data: {
            orderId,
            costType: c.costType || 'other',
            description: c.description?.trim() || null,
            amount,
            createdBy: session?.name ?? null,
          },
        });
      }

      await recomputeOrderCosts(tx, orderId);

      return tx.ctrOrder.update({
        where: { id: orderId },
        data: { finalizedAt: new Date() },
        include: { currentStatus: true },
      });
    },
    { timeout: 60_000, maxWait: 15_000 }
  );
}

/**
 * คิดต้นทุนและกำไรของออเดอร์ใหม่ทั้งก้อน
 *
 *   ต้นทุนวัตถุดิบ = ผลรวม order_materials_usage.totalCost
 *   ค่าขนส่ง       = ผลรวม other_costs ที่ costType = 'transport'
 *   ต้นทุนอื่น      = ผลรวม other_costs ที่เหลือ
 *   กำไรสุทธิ      = ยอดขาย − ต้นทุนทั้งหมด
 */
export async function recomputeOrderCosts(tx, orderId) {
  const [usage, costs, order] = await Promise.all([
    tx.ctrOrderMaterialUsage.aggregate({ where: { orderId }, _sum: { totalCost: true } }),
    tx.ctrOrderOtherCost.findMany({
      where: { orderId, deletedAt: null },
      select: { costType: true, amount: true },
    }),
    tx.ctrOrder.findUnique({ where: { id: orderId }, select: { totalAmount: true } }),
  ]);

  const materialCost = round2(num(usage._sum.totalCost));
  const transportCost = round2(
    costs.filter((c) => c.costType === 'transport').reduce((s, c) => s + num(c.amount), 0)
  );
  const otherCost = round2(
    costs.filter((c) => c.costType !== 'transport').reduce((s, c) => s + num(c.amount), 0)
  );
  const totalCost = round2(materialCost + transportCost + otherCost);

  return tx.ctrOrder.update({
    where: { id: orderId },
    data: {
      actualMaterialCost: materialCost,
      transportCost,
      otherCosts: otherCost,
      totalActualCost: totalCost,
      actualNetProfit: round2(num(order?.totalAmount) - totalCost),
    },
  });
}

// -----------------------------------------------------------------------------
// การชำระเงิน
// -----------------------------------------------------------------------------

/**
 * บันทึกการรับชำระเงิน
 *
 * เกินยอดค้างได้โดยตั้งใจ (ทิป หรือปัดขึ้น) — ระบบเดิมก็อนุญาต
 * แต่ต้องบันทึกให้เห็นว่าเกิน ไม่ใช่กลืนส่วนต่างหายไปเงียบ ๆ
 */
export async function recordPayment({ companyId, orderId, input, session }) {
  const amount = round2(num(input.amount));
  if (!(amount > 0)) throw new CateringError('จำนวนเงินต้องมากกว่า 0');

  return prisma.$transaction(async (tx) => {
    const order = await tx.ctrOrder.findFirst({ where: { id: orderId, companyId, deletedAt: null } });
    if (!order) throw new CateringError('ไม่พบออเดอร์นี้', 404);

    const outstanding = round2(num(order.totalAmount) - num(order.paidAmount));
    // ถือว่าจ่ายครบเมื่อเหลือไม่ถึง 50 สตางค์ — เศษปัดจากการหารบิลไม่ควรค้างเป็นหนี้
    const isFinal = amount >= outstanding - 0.5;

    const paymentNumber = await nextNumber(tx, {
      model: 'ctrPayment',
      field: 'paymentNumber',
      prefix: `PAY-${ym()}-`,
    });

    const payment = await tx.ctrPayment.create({
      data: {
        companyId,
        paymentNumber,
        orderId,
        paymentType: input.paymentType || (isFinal ? 'full' : 'partial'),
        amount,
        paymentMethod: input.paymentMethod || 'transfer',
        referenceNumber: input.referenceNumber?.trim() || null,
        bankName: input.bankName?.trim() || null,
        accountLast4: input.accountLast4?.trim() || null,
        slipUrl: input.slipUrl || null,
        // ระบบเดิมบันทึกเป็น verified ทันที ไม่มีคิวตรวจสอบ — คงไว้เหมือนเดิม
        // เพราะคนที่กดบันทึกคือคนที่เห็นสลิปอยู่ตรงหน้าแล้ว
        status: 'verified',
        paidAt: input.paidAt ? new Date(input.paidAt) : new Date(),
        verifiedAt: new Date(),
        verifiedBy: session?.name ?? null,
        notes: input.notes?.trim() || null,
      },
    });

    const paidAmount = round2(num(order.paidAmount) + amount);
    const updated = await tx.ctrOrder.update({
      where: { id: orderId },
      data: {
        paidAmount,
        outstandingAmount: round2(num(order.totalAmount) - paidAmount),
      },
    });

    return { payment, order: updated, overpaid: round2(Math.max(0, amount - outstanding)) };
  });
}

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** ต้นวันของวันที่ที่ส่งมา — ใช้เทียบวันหมดอายุซึ่งเก็บเป็น @db.Date */
function startOfDay(value) {
  const d = new Date(value);
  d.setHours(0, 0, 0, 0);
  return d;
}

// -----------------------------------------------------------------------------
// ปิดออเดอร์อัตโนมัติ
// -----------------------------------------------------------------------------

/**
 * ออเดอร์นี้ทำครบเงื่อนไขปิดงานหรือยัง
 *
 * ใช้ทั้งฝั่งที่ตัดสินใจปิดอัตโนมัติ และฝั่งที่วาดเช็กลิสต์ให้ผู้ใช้เห็น — ตัวเดียวกัน
 * หน้าจอจึงไม่มีทางบอกว่า "ครบแล้ว" ในขณะที่ระบบยังไม่ยอมปิด
 *
 * `db` รับได้ทั้ง prisma และ tx — ผู้เรียกที่อยู่ในทรานแซกชันต้องส่ง tx มา ไม่งั้น
 * จะมองไม่เห็นแถวที่เพิ่งเขียนในทรานแซกชันเดียวกัน แล้วปิดงานไม่ทันรอบนั้น
 */
export async function closingStatus(db, orderId) {
  const [stockCount, deliveryCost] = await Promise.all([
    db.ctrOrderMaterialUsage.count({ where: { orderId } }),
    db.ctrOrderOtherCost.findFirst({
      where: { orderId, costType: DELIVERY_COST_TYPE, deletedAt: null },
      select: { id: true },
    }),
  ]);

  const done = { stock: stockCount > 0, deliveryCost: Boolean(deliveryCost) };
  return {
    done,
    items: CLOSING_REQUIREMENTS.map((r) => ({ ...r, done: done[r.key] === true })),
    complete: CLOSING_REQUIREMENTS.every((r) => done[r.key] === true),
  };
}

/**
 * ปิดออเดอร์ให้เองเมื่อทำครบทั้งสองอย่าง — คืนออเดอร์ที่ปิดแล้ว หรือ null ถ้ายังไม่ถึงเวลา
 *
 * เรียกหลังทุกการกระทำที่อาจทำให้เงื่อนไขครบ (ตัดสต๊อก · เพิ่มต้นทุน) แทนที่จะให้
 * คนมากดปิดเอง — ขั้นตอนที่ไม่มีข้อมูลใหม่เกิดขึ้นคือขั้นตอนที่คนลืมกด แล้วออเดอร์
 * ที่ทำเสร็จจริงไปแล้วจะค้างอยู่ในกระดานงานปัจจุบันจนคนเลิกเชื่อกระดาน
 *
 * ปิดเฉพาะออเดอร์ที่ "จัดส่งแล้ว" — ตัดสต๊อกล่วงหน้าตั้งแต่ยังไม่ส่งเป็นเรื่องปกติ
 * (ครัวเบิกของตอนเริ่มทำ) ถ้าปิดตอนนั้นด้วยจะกลายเป็นปิดงานที่ยังไม่ได้ส่ง
 */
export async function autoCloseIfReady(db, { companyId, orderId }) {
  const order = await db.ctrOrder.findFirst({
    where: { id: orderId, companyId, deletedAt: null },
    include: { currentStatus: true },
  });
  if (!order || order.currentStatus?.code !== 'delivered') return null;

  const status = await closingStatus(db, orderId);
  if (!status.complete) return null;

  const completed = await db.ctrOrderStatus.findFirst({ where: { companyId, code: 'completed' } });
  if (!completed) return null;

  const updated = await db.ctrOrder.update({
    where: { id: orderId },
    data: { currentStatusId: completed.id, statusChangedAt: new Date() },
    include: { currentStatus: true, customer: true },
  });

  await db.ctrOrderStatusHistory.create({
    data: {
      orderId,
      fromStatusId: order.currentStatusId,
      toStatusId: completed.id,
      changedBy: 'ระบบ',
      notes: 'ตัดสต๊อกและใส่ค่าจัดส่งครบ — ปิดออเดอร์อัตโนมัติ',
    },
  });

  return updated;
}

/**
 * เติม menuId ให้รายการที่ยังไม่ได้ผูกเมนู โดยเทียบจากชื่อ
 *
 * แก้ `items` ในที่ (mutate) เพราะเป็นก้อนข้อมูลชั่วคราวของ request นั้นเท่านั้น
 * และค่าที่เติมต้องไปโผล่ในผลลัพธ์ของ summariseOrder() ที่คำนวณต่อจากตัวเดียวกัน
 *
 * อยู่ที่นี่ (ไม่ใช่ lib/catering-menu.js) เพราะไฟล์นั้นถูก import ฝั่งเบราว์เซอร์ด้วย
 * การใส่ prisma ลงไปจะลากทั้งไคลเอนต์ฐานข้อมูลเข้าไปในบันเดิลของหน้าเว็บ
 */
export async function linkMenus(companyId, items) {
  const unlinked = items.filter((i) => !i.menuId);
  if (unlinked.length === 0) return;

  const menus = await prisma.ctrMenu.findMany({
    where: { companyId, deletedAt: null },
    select: { id: true, name: true, menuCode: true },
  });
  if (menus.length === 0) return;

  for (const item of unlinked) {
    const match = matchMenuByName(menus, item.itemName);
    if (match) item.menuId = match.id;
  }
}
