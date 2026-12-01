/**
 * GET  /api/catering/inventory — วัตถุดิบ ล็อต และของใกล้หมดอายุ
 * POST /api/catering/inventory — { action: 'receive' | 'waste' | 'adjust' }
 *
 * การเบิกใช้ (consume) ไม่มีที่นี่ — เกิดตอนปิดงานออเดอร์เท่านั้น
 * เพื่อให้ทุกการเบิกผูกกับออเดอร์และมีต้นทุนลงที่งานนั้นจริง ๆ
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { WASTE_TYPES, MOVEMENT_TYPES, ISSUE_REASONS } from '@/lib/catering-workflow';
import {
  CateringError,
  receiveStock,
  issueStock,
  logWaste,
  adjustLot,
  editStockMovement,
  extendLotExpiry,
  EXPIRY_EXTEND_DAYS,
} from '@/lib/catering-ops';
import { getExpiryAlerts } from '@/lib/catering';
import { formatDateTh } from '@/lib/thai';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, fail, readJson, routeError } from '@/lib/json';
import { cateringCompanyId } from '@/lib/catering-company';

/**
 * ลำดับการเรียงตารางวัตถุดิบ
 *
 * ตัวแรกคือค่าเริ่มต้น — "คงเหลือมากไปน้อย" เพราะคำถามแรกเวลาเปิดคลังคือของอะไร
 * กองอยู่เยอะจนต้องรีบใช้ ไม่ใช่ของอะไรชื่อขึ้นต้นด้วย ก.
 *
 * เก็บไว้ฝั่งเซิร์ฟเวอร์และส่งไปให้หน้าจอวาดปุ่ม เพราะการเรียงต้องเกิดก่อนแบ่งหน้า —
 * ถ้าให้เบราว์เซอร์เรียงเอง มันจะเรียงได้แค่ 20 แถวของหน้าที่กำลังดูอยู่
 */
export const INVENTORY_SORTS = [
  { key: 'stock', label: 'คงเหลือมากไปน้อย' },
  { key: 'value', label: 'มูลค่าสูงสุด' },
  { key: 'expiry', label: 'ใกล้หมดอายุ' },
  { key: 'name', label: 'ชื่อ ก–ฮ' },
];

function sortMaterials(rows, sort) {
  const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'th');

  if (sort === 'value') {
    return [...rows].sort(
      (a, b) => Number(b.totalStockValue ?? 0) - Number(a.totalStockValue ?? 0) || byName(a, b)
    );
  }

  if (sort === 'expiry') {
    /**
     * ของที่ไม่มีวันหมดอายุไปอยู่ท้ายเสมอ ไม่ใช่ต้นแถว
     *
     * ค่าว่างแปลว่า "ไม่เน่า" ซึ่งเป็นเรื่องดี — ถ้าปล่อยให้ถูกเรียงเหมือนวันที่ 0
     * ของแห้งทั้งคลังจะไปกองอยู่บนสุดของหน้าที่ตั้งใจเปิดมาดูของที่ใกล้เสีย
     */
    return [...rows].sort((a, b) => {
      const x = a.nearestExpiry ? new Date(a.nearestExpiry).getTime() : Infinity;
      const y = b.nearestExpiry ? new Date(b.nearestExpiry).getTime() : Infinity;
      return x - y || byName(a, b);
    });
  }

  if (sort === 'name') return [...rows].sort(byName);

  return [...rows].sort(
    (a, b) => Number(b.totalStock ?? 0) - Number(a.totalStock ?? 0) || byName(a, b)
  );
}

export async function GET(request) {
  const { session, response } = await authorize(request, 'catering.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const materialId = searchParams.get('materialId');
  const scope = await viewScope(session, 'catering.view');
  const companyIds = scope.companyId ? [scope.companyId] : undefined;

  try {
    // ดูล็อตและประวัติของวัตถุดิบตัวเดียว
    if (materialId) {
      const id = Number(materialId);
      const [material, lots, movements] = await Promise.all([
        prisma.ctrMaterial.findFirst({
          where: { id, ...scope },
          include: { category: { select: { name: true } } },
        }),
        prisma.ctrInventoryLot.findMany({
          where: { materialId: id, ...scope, deletedAt: null },
          include: { supplier: { select: { name: true } } },
          orderBy: [{ expiryDate: { sort: 'asc', nulls: 'last' } }, { receivedDate: 'asc' }],
        }),
        prisma.ctrStockMovement.findMany({
          where: { materialId: id, ...scope },
          include: { lot: { select: { lotNumber: true } } },
          orderBy: { createdAt: 'desc' },
          take: 100,
        }),
      ]);

      if (!material) return badRequest('ไม่พบวัตถุดิบนี้');
      // expiryExtendDays — กล่องนี้มีปุ่มต่ออายุล็อต ตัวเลือกจำนวนวันต้องมาจาก
      // ค่าเดียวกับที่ฝั่งเซิร์ฟเวอร์ใช้ตรวจ ไม่ใช่ลิสต์ที่หน้าจอเขียนเองแยกกัน
      return ok({
        material,
        lots,
        movements,
        movementTypes: MOVEMENT_TYPES,
        expiryExtendDays: EXPIRY_EXTEND_DAYS,
      });
    }

    // ค้นหาและแบ่งหน้าทำที่ฐานข้อมูล — วัตถุดิบมีเกือบร้อยรายการและจะเพิ่มขึ้นเรื่อย ๆ
    // การส่งมาทั้งหมดแล้วให้เบราว์เซอร์กรองเองจะโตไม่ไหวเมื่อของเยอะขึ้น
    const q = searchParams.get('q')?.trim();
    const page = Math.max(1, Number(searchParams.get('page')) || 1);
    const perPage = Math.min(100, Math.max(5, Number(searchParams.get('perPage')) || 20));
    const filter = searchParams.get('filter'); // low = เฉพาะที่ถึงจุดสั่งซื้อ
    const sort = INVENTORY_SORTS.some((s) => s.key === searchParams.get('sort'))
      ? searchParams.get('sort')
      : INVENTORY_SORTS[0].key;

    const where = {
      ...scope,
      deletedAt: null,
      isActive: true,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { sku: { contains: q, mode: 'insensitive' } },
              { category: { name: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    /**
     * วันที่ใช้ตัดสินว่าของหมดอายุหรือยัง
     *
     * กล่องตัดสต๊อกของออเดอร์ส่งวันงานมาด้วย เพราะของที่ยังดีอยู่ ณ วันทำอาหาร
     * เบิกได้แม้วันนี้จะเลยวันหมดอายุไปแล้ว (กติกาเดียวกับ consumeFefo) —
     * ตัวเลขบนหน้าจอจึงต้องคิดด้วยวันเดียวกัน ไม่งั้นจะขึ้นว่าใช้ไม่ได้ทั้งที่ตัดผ่าน
     */
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const asOfParam = searchParams.get('asOf');
    const asOfDate = asOfParam ? new Date(`${asOfParam}T00:00:00.000Z`) : null;
    const asOf = asOfDate && !Number.isNaN(asOfDate.getTime()) && asOfDate < today ? asOfDate : today;

    const [allMaterials, expiring, nearestLots, expiredLots] = await Promise.all([
      // ดึงทั้งชุดที่ตรงเงื่อนไขก่อน เพราะ "ถึงจุดสั่งซื้อ" ต้องเทียบคอลัมน์กับคอลัมน์
      // ซึ่ง Prisma ทำใน where ไม่ได้ — กรองแล้วค่อยแบ่งหน้าเอง
      prisma.ctrMaterial.findMany({
        where,
        include: { category: { select: { name: true } } },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      getExpiryAlerts({ companyIds, days: 14, limit: 30 }),
      /**
       * วันหมดอายุที่ใกล้ที่สุดของแต่ละวัตถุดิบ
       *
       * ต่างจาก getExpiryAlerts ที่มองแค่ 14 วันข้างหน้าและตัดที่ 30 รายการ —
       * ตัวนี้ต้องครอบทุกรายการที่ยังมีของเหลือ เพราะใช้เป็นลำดับการเรียงทั้งตาราง
       * ไม่ใช่แค่รายการเตือน นับเฉพาะล็อตที่ยังมีของ (ล็อตหมดแล้วไม่มีความหมาย
       * ต่อการวางแผนใช้ของ) และเฉพาะที่ระบุวันหมดอายุ (ของแห้งไม่มี)
       */
      prisma.ctrInventoryLot.groupBy({
        by: ['materialId'],
        where: {
          ...scope,
          deletedAt: null,
          status: 'active',
          remainingQuantity: { gt: 0 },
          expiryDate: { not: null },
        },
        _min: { expiryDate: true },
      }),
      /**
       * ของที่ยังนับเป็นสต๊อกอยู่แต่หมดอายุแล้ว — เบิกไปทำอาหารไม่ได้
       *
       * totalStock ของวัตถุดิบนับทุกล็อตที่ยังไม่ถูกใช้ รวมของที่หมดอายุด้วย
       * หน้าจอจึงเคยขึ้นว่า "เหลือ 434 g" แล้วพอกดตัดได้ error ว่าของไม่พอ
       * แยกก้อนนี้ออกมาเพื่อให้บอกได้ว่าใช้ได้จริงเท่าไร
       */
      prisma.ctrInventoryLot.groupBy({
        by: ['materialId'],
        where: {
          ...scope,
          deletedAt: null,
          status: 'active',
          remainingQuantity: { gt: 0 },
          expiryDate: { lt: asOf },
        },
        _sum: { remainingQuantity: true },
      }),
    ]);

    const nearestExpiry = new Map(
      nearestLots.map((r) => [r.materialId, r._min.expiryDate])
    );
    const expiredByMaterial = new Map(
      expiredLots.map((r) => [r.materialId, Number(r._sum.remainingQuantity ?? 0)])
    );

    const isLow = (m) => Number(m.totalStock) <= Number(m.reorderPoint) && Number(m.reorderPoint) > 0;
    const filtered = (filter === 'low' ? allMaterials.filter(isLow) : allMaterials).map((m) => {
      const expired = expiredByMaterial.get(m.id) ?? 0;
      return {
        ...m,
        nearestExpiry: nearestExpiry.get(m.id) ?? null,
        expiredStock: expired,
        // ของที่เบิกไปทำอาหารได้จริง — ไม่ติดลบแม้ตัวเลขสองก้อนจะคลาดกันเล็กน้อย
        usableStock: Math.max(0, Math.round((Number(m.totalStock) - expired) * 1000) / 1000),
      };
    });

    const materials = sortMaterials(filtered, sort).slice((page - 1) * perPage, page * perPage);

    const lowStock = allMaterials.filter(isLow);

    return ok({
      materials,
      expiring,
      lowStock: lowStock.map((m) => m.id),
      // สรุปคิดจากทั้งชุดที่ตรงเงื่อนไขค้นหา ไม่ใช่แค่หน้าที่กำลังดู
      summary: {
        total: filtered.length,
        lowStock: lowStock.length,
        stockValue: allMaterials.reduce((s, m) => s + Number(m.totalStockValue ?? 0), 0),
        expiringValue: expiring.reduce((s, e) => s + e.valueAtRisk, 0),
      },
      page: { current: page, perPage, total: filtered.length, pages: Math.max(1, Math.ceil(filtered.length / perPage)) },
      wasteTypes: WASTE_TYPES,
      issueReasons: ISSUE_REASONS,
      expiryExtendDays: EXPIRY_EXTEND_DAYS,
      sorts: INVENTORY_SORTS,
      sort,
      // ให้ฟอร์มเพิ่มวัตถุดิบเลือกหมวดได้โดยไม่ต้องยิงขออีกรอบ
      categories: await prisma.ctrMaterialCategory.findMany({
        where: { ...await viewScope(session, 'catering.view'), isActive: true },
        select: { id: true, name: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
    });
  } catch (err) {
    return routeError('[api/catering/inventory GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const body = await readJson(request);
  const action = body?.action;

  try {
    const companyId = await cateringCompanyId(session);

    if (action === 'receive') {
      const result = await receiveStock({
        companyId,
        materialId: Number(body.materialId),
        input: body,
        actor: session,
      });
      await writeAudit({
        session,
        action: 'catering.stock.receive',
        entityType: 'ctr_inventory_lot',
        after: {
          lot: result.lot.lotNumber,
          quantity: Number(result.lot.initialQuantity),
          cost: Number(result.lot.totalCost),
        },
        request,
      });
      return created({
        lot: result.lot,
        material: result.material,
        message: `รับเข้าล็อต ${result.lot.lotNumber} แล้ว`,
      });
    }

    if (action === 'issue') {
      const result = await issueStock({
        companyId,
        materialId: Number(body.materialId),
        input: body,
        actor: session,
      });
      await writeAudit({
        session,
        action: 'catering.stock.issue',
        entityType: 'ctr_material',
        entityId: String(body.materialId),
        after: {
          material: result.material.name,
          quantity: result.quantity,
          reason: result.reason,
          cost: result.totalCost,
        },
        request,
      });
      return created({
        material: result.material,
        message: `ตัดสต๊อก ${result.material.name} ${result.quantity} ${result.material.baseUnit} แล้ว (${result.reason})`,
      });
    }

    if (action === 'waste') {
      const result = await logWaste({
        companyId,
        lotId: Number(body.lotId),
        input: body,
        actor: session,
      });
      await writeAudit({
        session,
        action: 'catering.stock.waste',
        entityType: 'ctr_waste_log',
        after: {
          type: body.wasteType,
          quantity: Number(result.waste.quantity),
          cost: Number(result.waste.totalCost),
        },
        request,
      });
      return created({
        waste: result.waste,
        material: result.material,
        message: `ตัดของเสีย ${Number(result.waste.quantity)} แล้ว — เสียหาย ${Number(result.waste.totalCost).toLocaleString('th-TH')} บาท`,
      });
    }

    if (action === 'adjust') {
      const result = await adjustLot({
        companyId,
        lotId: Number(body.lotId),
        input: body,
        actor: session,
      });
      await writeAudit({
        session,
        action: 'catering.stock.adjust',
        entityType: 'ctr_inventory_lot',
        after: { direction: body.direction, quantity: Number(body.quantity), reason: body.reason },
        request,
      });
      return ok({
        material: result.material,
        message: result.wasteLogged
          ? 'ปรับยอดและบันทึกเป็นของเสียแล้ว'
          : 'ปรับยอดแล้ว',
      });
    }

    if (action === 'extendExpiry') {
      const result = await extendLotExpiry({
        companyId,
        lotId: Number(body.lotId),
        days: Number(body.days),
        reason: body.reason,
        actor: session,
      });

      // ยืดอายุของกิน — ต้องตรวจย้อนได้ว่าใครยืดล็อตไหนจากวันไหนเป็นวันไหน เพราะอะไร
      await writeAudit({
        session,
        action: 'catering.stock.expiry.extend',
        entityType: 'ctr_inventory_lot',
        entityId: String(body.lotId),
        before: { expiryDate: result.before },
        after: { expiryDate: result.after, days: result.days, reason: body.reason?.trim() },
        request,
      });

      return ok({
        lot: result.lot,
        material: result.material,
        message: `ต่ออายุล็อต ${result.lot.lotNumber} เป็น ${formatDateTh(result.after)} แล้ว`,
      });
    }

    if (action === 'editMovement') {
      const result = await editStockMovement({
        companyId,
        movementId: Number(body.movementId),
        input: body,
        actor: session,
      });

      /**
       * เขียนลง Audit Log ให้ครบทั้งค่าเดิมและค่าใหม่
       *
       * การแก้ประวัติสต๊อกย้อนหลังคือการเปลี่ยนตัวเลขที่เคยใช้ตัดสินใจไปแล้ว
       * ต้องตรวจย้อนได้เสมอว่าใครแก้อะไรจากเท่าไรเป็นเท่าไร และเพราะอะไร
       */
      await writeAudit({
        session,
        action: 'catering.stock.movement.edit',
        entityType: 'ctr_stock_movement',
        entityId: String(body.movementId),
        before: result.before,
        after: { ...result.after, reason: body.reason?.trim() },
        request,
      });

      return ok({
        movement: result.movement,
        material: result.material,
        message:
          result.syncedCostRows > 0
            ? `แก้รายการ${result.label}แล้ว — ปรับราคาของรายการปรับยอดในล็อตเดียวกันอีก ${result.syncedCostRows} รายการให้ตรงกัน`
            : `แก้รายการ${result.label}แล้ว`,
      });
    }

    return badRequest('การกระทำไม่ถูกต้อง');
  } catch (err) {
    if (err instanceof CateringError) return fail(err.userMessage, err.status);
    return routeError('[api/catering/inventory POST]', err);
  }
}
