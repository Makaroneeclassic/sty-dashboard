/**
 * ไทม์ไลน์การเคลื่อนไหวของวัตถุดิบในช่วงเวลาหนึ่ง — ใช้ทำไฟล์ CSV ให้บัญชี
 *
 * ตอบคำถามที่หน้าจอตอบไม่ได้: "ของตัวนี้ต้นงวดมีเท่าไร เข้ามาเมื่อไรราคาเท่าไร
 * ออกไปกับออเดอร์ไหนบ้าง แล้วปลายงวดเหลือเท่าไร" — เดิมต้องเปิดดูทีละตัวในกล่อง
 * ประวัติ แล้วจดใส่กระดาษเอง ซึ่งทำกับวัตถุดิบเป็นร้อยตัวไม่ไหว
 *
 * **ยอดยกมาคิดจากผลรวมการเคลื่อนไหวทั้งหมดก่อนวันเริ่ม** ไม่ใช่จากยอดคงเหลือ
 * ปัจจุบันลบย้อนหลัง — ยอดคงเหลือเปลี่ยนได้จากการแก้ประวัติ แต่ผลรวมการเคลื่อนไหว
 * คือสิ่งเดียวที่อธิบายได้ว่าตัวเลขมาจากไหน
 *
 * แต่ละตัวได้แถว "ยอดยกมา" หนึ่งแถว ตามด้วยรายการเคลื่อนไหวเรียงตามเวลา และปิดท้าย
 * ด้วย "ยอดยกไป" — ช่วงที่ไม่มีของเข้าเลยก็จะเห็นแต่แถวของออก ซึ่งเป็นภาพที่ถูกต้อง
 */

import { MOVEMENT_TYPES } from './catering-workflow.js';
import { startOfThaiDay } from './thai.js';

const round3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * แยกเป็นคอลัมน์เข้า/ออกจาก **เครื่องหมายของจำนวน** ไม่ใช่จากชื่อประเภท
 *
 * ยอดคงเหลือสะสมคิดจากจำนวนที่มีเครื่องหมายอยู่แล้ว ถ้าแยกคอลัมน์ด้วยรายชื่อประเภท
 * ที่เขียนไว้ตายตัว วันไหนมีประเภทใหม่ (หรือประเภทเดิมที่บันทึกกลับทิศ เช่นโอนย้าย
 * ที่ติดลบ) คอลัมน์เข้า/ออกจะไม่ตรงกับยอดคงเหลือ แล้วไฟล์จะบวกไม่ลงโดยไม่มีใครรู้
 */
const splitInOut = (qty) => (qty < 0 ? { inQty: null, outQty: Math.abs(qty) } : { inQty: qty, outQty: null });

/**
 * @param {object} prisma
 * @param {{companyIds?: string[], from: Date, to: Date, includeIdle?: boolean}} range
 *   includeIdle — รวมวัตถุดิบที่ไม่มีความเคลื่อนไหวในช่วงนี้ด้วย (ได้แต่ยอดยกมา/ยกไป)
 * @returns {Promise<Array<object>>} แถวสำหรับ CSV
 */
export async function buildStockTimeline(prisma, { companyIds, from, to, includeIdle = false }) {
  const scope = companyIds ? { companyId: { in: companyIds } } : {};

  const [materials, before, inRange] = await Promise.all([
    prisma.ctrMaterial.findMany({
      where: { ...scope, deletedAt: null },
      select: { id: true, sku: true, name: true, baseUnit: true, category: { select: { name: true } } },
      orderBy: [{ name: 'asc' }],
    }),
    // ยอดยกมา — ผลรวมทุกการเคลื่อนไหวก่อนวันเริ่มช่วง
    prisma.ctrStockMovement.groupBy({
      by: ['materialId'],
      where: { ...scope, createdAt: { lt: from } },
      _sum: { quantity: true },
    }),
    prisma.ctrStockMovement.findMany({
      where: { ...scope, createdAt: { gte: from, lte: to } },
      include: { lot: { select: { lotNumber: true, expiryDate: true } } },
      orderBy: [{ materialId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    }),
  ]);

  /**
   * เลขที่ออเดอร์ของรายการเบิกใช้ — ดึงทีเดียวทั้งชุด ไม่ใช่ถามทีละแถว
   * (referenceType 'orders' ถูกตั้งไว้ตอนเบิกเข้าออเดอร์ ดู consumeFefo)
   */
  const orderIds = [
    ...new Set(
      inRange.filter((m) => m.referenceType === 'orders' && m.referenceId).map((m) => m.referenceId)
    ),
  ];
  const orders = orderIds.length
    ? await prisma.ctrOrder.findMany({
        where: { id: { in: orderIds } },
        select: {
          id: true,
          orderNumber: true,
          deliveryDate: true,
          customer: { select: { displayName: true, fullName: true } },
        },
      })
    : [];
  const orderById = new Map(orders.map((o) => [o.id, o]));

  const openingByMaterial = new Map(before.map((r) => [r.materialId, round3(Number(r._sum.quantity ?? 0))]));
  const movesByMaterial = new Map();
  for (const m of inRange) {
    if (!movesByMaterial.has(m.materialId)) movesByMaterial.set(m.materialId, []);
    movesByMaterial.get(m.materialId).push(m);
  }

  const rows = [];
  for (const material of materials) {
    const moves = movesByMaterial.get(material.id) ?? [];
    const opening = openingByMaterial.get(material.id) ?? 0;

    /**
     * ไม่มีความเคลื่อนไหวในช่วงนี้ = ไม่มีไทม์ไลน์ให้ดู
     *
     * ค่าเริ่มต้นตัดทิ้ง — เลือกดูวันเดียวแล้วได้วัตถุดิบร้อยตัวที่มีแต่ยอดยกมา/ยกไป
     * เท่ากัน ทำให้หารายการที่เคลื่อนไหวจริงไม่เจอ ส่วนคนที่ต้องการงบคงเหลือทั้งคลัง
     * เปิด includeIdle เอาได้ (ยังตัดตัวที่ยอดเป็นศูนย์และไม่มีอะไรเกิดขึ้นทิ้งอยู่ดี)
     */
    if (moves.length === 0 && (!includeIdle || opening === 0)) continue;

    const base = {
      sku: material.sku,
      name: material.name,
      unit: material.baseUnit,
      categoryName: material.category?.name ?? '',
    };

    let balance = opening;
    rows.push({ ...base, kind: 'opening', at: startOfThaiDay(from), balance });

    for (const m of moves) {
      const qty = round3(Number(m.quantity));
      balance = round3(balance + qty);
      const order = m.referenceType === 'orders' ? orderById.get(m.referenceId) : null;
      const unitCost = m.unitCostSnapshot == null ? null : Number(m.unitCostSnapshot);

      rows.push({
        ...base,
        kind: 'move',
        at: m.createdAt,
        movementType: m.movementType,
        lotNumber: m.lot?.lotNumber ?? '',
        expiryDate: m.lot?.expiryDate ?? null,
        ...splitInOut(qty),
        balance,
        unitCost,
        value: unitCost == null ? null : round2(Math.abs(qty) * unitCost),
        orderNumber: order?.orderNumber ?? '',
        orderCustomer: order?.customer?.displayName || order?.customer?.fullName || '',
        performedBy: m.performedBy ?? '',
        notes: m.notes ?? '',
      });
    }

    /**
     * แถวปิดท้ายแสดง "วันสุดท้ายของช่วง" ไม่ใช่เวลาสิ้นสุดจริง
     *
     * ขอบบนของช่วงคือ 23:59:59 ของวันนั้นตามเวลาไทย ถ้าเอาไปแสดงดิบ ๆ จะกลายเป็น
     * วันถัดไปในบางเขตเวลา — คนอ่านจะงงว่าทำไมเลือกถึงวันที่ 22 แล้วได้ยอดยกไป
     * ลงวันที่ 23
     */
    rows.push({ ...base, kind: 'closing', at: startOfThaiDay(to), balance });
  }

  return rows;
}

/** ป้ายของแถวสรุปหัว-ท้าย และของแต่ละประเภทการเคลื่อนไหว */
export function timelineKindLabel(row) {
  if (row.kind === 'summary') return '■ สรุปรวม';
  if (row.kind === 'opening') return 'ยอดยกมา';
  if (row.kind === 'closing') return 'ยอดยกไป';
  if (row.kind === 'spacer') return '';
  return MOVEMENT_TYPES[row.movementType]?.label ?? row.movementType;
}

/**
 * สรุปรวมต่อวัตถุดิบหนึ่งบรรทัด — ยกมา เข้า ออก ยกไป
 *
 * เป็นภาพที่ใช้ตอบคำถามระดับคลัง ("เดือนนี้ของเข้าออกไปเท่าไร ยังเหลือเท่าไร")
 * ซึ่งไทม์ไลน์ละเอียดตอบไม่ได้เพราะต้องไล่อ่านทีละบรรทัดเป็นร้อย ๆ แถว
 *
 * แยก "เบิกเข้าออเดอร์" ออกจาก "ของเสีย" และ "ปรับยอด" เพราะสามอย่างนี้คนละเรื่อง
 * กันในเชิงบริหาร — ของออกไปกับงานที่ขายได้ ของที่ทิ้งเสียเปล่า และของที่หายไป
 * เฉย ๆ จนต้องปรับบัญชี รวมเป็นก้อนเดียวแล้วมองไม่เห็นปัญหา
 *
 * คิดจากแถวไทม์ไลน์ชุดเดียวกัน ตัวเลขสองมุมมองจึงมาจากที่มาเดียวกันเสมอ
 */
export function summariseTimeline(rows) {
  const byBlock = [];
  let cur = null;

  for (const row of rows) {
    if (row.kind === 'opening') {
      cur = {
        sku: row.sku,
        name: row.name,
        unit: row.unit,
        categoryName: row.categoryName,
        opening: row.balance,
        received: 0,
        receivedValue: 0,
        consumed: 0,
        returned: 0,
        wasted: 0,
        adjustedIn: 0,
        adjustedOut: 0,
        closing: row.balance,
        orderNumbers: new Set(),
        lastCost: null,
      };
      byBlock.push(cur);
      continue;
    }
    if (!cur) continue;

    if (row.kind === 'closing') {
      cur.closing = row.balance;
      cur = null;
      continue;
    }

    const qty = Math.abs(row.inQty ?? row.outQty ?? 0);
    switch (row.movementType) {
      case 'receive':
        cur.received += qty;
        cur.receivedValue += row.value ?? 0;
        // ราคารับเข้าล่าสุดในช่วง — ใช้ประเมินมูลค่าของที่ยังเหลือ
        if (row.unitCost != null) cur.lastCost = row.unitCost;
        break;
      case 'consume':
        cur.consumed += qty;
        if (row.orderNumber) cur.orderNumbers.add(row.orderNumber);
        break;
      case 'return':
        cur.returned += qty;
        break;
      case 'waste':
        cur.wasted += qty;
        break;
      case 'adjust_in':
        cur.adjustedIn += qty;
        break;
      case 'adjust_out':
        cur.adjustedOut += qty;
        break;
      default:
        // ประเภทที่ยังไม่มีช่องของตัวเอง — ให้ไปรวมอยู่ในฝั่งที่ถูกต้องตามเครื่องหมาย
        if (row.inQty != null) cur.adjustedIn += qty;
        else cur.adjustedOut += qty;
    }
  }

  return byBlock.map((b) => ({
    ...b,
    received: round3(b.received),
    receivedValue: round2(b.receivedValue),
    consumed: round3(b.consumed),
    returned: round3(b.returned),
    wasted: round3(b.wasted),
    adjustedIn: round3(b.adjustedIn),
    adjustedOut: round3(b.adjustedOut),
    totalIn: round3(b.received + b.returned + b.adjustedIn),
    totalOut: round3(b.consumed + b.wasted + b.adjustedOut),
    orderCount: b.orderNumbers.size,
    orderList: [...b.orderNumbers].join(' · '),
    // ราคารับเข้าเฉลี่ยในช่วง — ว่างเมื่อช่วงนี้ไม่มีของเข้าเลย
    avgInCost: b.received > 0 ? round2(b.receivedValue / b.received) : null,
    closingValue: b.lastCost == null ? null : round2(b.closing * b.lastCost),
  }));
}

/**
 * รวมสองมุมมองไว้ในไฟล์เดียว — วัตถุดิบละหนึ่งก้อน เรียงลงมาต่อกัน
 *
 * แต่ละก้อนขึ้นด้วยบรรทัด "สรุปรวม" ของวัตถุดิบตัวนั้น แล้วตามด้วยไทม์ไลน์ของมัน
 * ปิดท้ายด้วยบรรทัดว่างคั่น — เปิดใน Excel แล้วกวาดตาลงมาทีเดียวเห็นทั้งภาพรวม
 * และที่มาของตัวเลข โดยไม่ต้องสลับไฟล์หรือสลับชีต
 *
 * ยอดในบรรทัดสรุปมาจากไทม์ไลน์ก้อนเดียวกันที่พิมพ์อยู่ข้างใต้เสมอ — ไม่มีทางที่
 * สองส่วนในไฟล์เดียวกันจะขัดกันเอง
 */
export function combineTimeline(rows) {
  const summaries = summariseTimeline(rows);
  const out = [];
  let index = -1;

  for (const row of rows) {
    if (row.kind === 'opening') {
      index += 1;
      const s = summaries[index];
      if (s) {
        out.push({
          ...row,
          kind: 'summary',
          inQty: s.totalIn,
          outQty: s.totalOut,
          balance: s.closing,
          unitCost: s.avgInCost,
          value: s.receivedValue || null,
          orderNumber: s.orderList,
          orderCustomer: s.orderCount > 0 ? `${s.orderCount} ออเดอร์` : '',
          lotNumber: '',
          expiryDate: null,
          performedBy: '',
          // แจกแจงให้ครบในบรรทัดเดียว โดยไม่ต้องเพิ่มคอลัมน์ให้ทุกแถวต้องแบกไปด้วย
          notes:
            `ยกมา ${s.opening} · รับเข้า ${s.received} · คืนจากออเดอร์ ${s.returned} · ปรับเพิ่ม ${s.adjustedIn}` +
            ` · เบิกใช้ ${s.consumed} · ของเสีย ${s.wasted} · ปรับลด ${s.adjustedOut} · ยกไป ${s.closing}`,
        });
      }
    }

    out.push(row);

    // คั่นก้อนด้วยบรรทัดว่าง — ก้อนละวัตถุดิบจะได้ไม่ติดกันจนอ่านยาก
    if (row.kind === 'closing') out.push({ kind: 'spacer' });
  }

  return out;
}
