/**
 * POST  /api/catering/materials — เพิ่มวัตถุดิบชนิดใหม่เข้าคลังหม้อโปรด
 * PATCH /api/catering/materials — แก้ข้อมูลวัตถุดิบ (ส่ง id มาด้วย)
 *
 * เดิมคลังวัตถุดิบทำได้แค่รับเข้า–เบิกออก–ตัดของเสียกับรายการที่ยกมาจากระบบเดิม
 * ซื้อของใหม่ที่ไม่เคยมีในระบบจึงบันทึกไม่ได้เลย ต้องไปเพิ่มในฐานข้อมูลเอง
 *
 * ไม่มี DELETE — วัตถุดิบถูกอ้างจากล็อต การเบิกใช้ และต้นทุนของออเดอร์ที่ปิดไปแล้ว
 * การลบทิ้งจะทำให้ต้นทุนย้อนหลังอ่านไม่ออก ปิดการใช้งาน (isActive=false) แทน
 * ซึ่งทำให้ไม่ถูกเสนอให้เลือกในงานใหม่ แต่ประวัติยังครบ
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, conflict, forbidden, notFound, readJson, routeError } from '@/lib/json';
import { cateringCompanyId } from '@/lib/catering-company';

/** หน่วยนับที่คลังรองรับ — ต้องตรงกับที่ใช้คิดต้นทุนต่อหน่วยในสูตรอาหาร */
export const BASE_UNITS = ['g', 'kg', 'ml', 'l', 'pcs', 'pack'];

const num = (value, fallback = 0) => {
  if (value === '' || value == null) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/** ตรวจข้อมูลที่กรอกมา คืนข้อความภาษาไทยถ้าไม่ผ่าน */
function validate(body, { partial = false } = {}) {
  const name = String(body?.name ?? '').trim();
  if (!partial || 'name' in body) {
    if (!name) return 'กรุณากรอกชื่อวัตถุดิบ';
    if (name.length > 128) return 'ชื่อวัตถุดิบยาวเกินไป (สูงสุด 128 ตัวอักษร)';
  }
  if (!partial || 'baseUnit' in body) {
    if (!BASE_UNITS.includes(String(body?.baseUnit ?? ''))) {
      return `หน่วยนับต้องเป็นอย่างใดอย่างหนึ่ง: ${BASE_UNITS.join(' · ')}`;
    }
  }
  if (num(body?.reorderPoint, 0) < 0) return 'จุดสั่งซื้อต้องไม่ติดลบ';
  if (num(body?.reorderQuantity, 0) < 0) return 'จำนวนที่สั่งต่อครั้งต้องไม่ติดลบ';
  const alert = num(body?.expiryAlertDays, 3);
  if (alert < 0 || alert > 365) return 'จำนวนวันเตือนก่อนหมดอายุต้องอยู่ระหว่าง 0–365';
  return null;
}

/**
 * รหัสวัตถุดิบถัดไป เช่น MAT-0096
 *
 * ให้ระบบตั้งให้เองเมื่อผู้ใช้ไม่ได้กรอก — คนกรอกเองมักตั้งซ้ำกับของเดิมแล้วติด
 * unique constraint โดยไม่รู้ว่าต้องแก้อะไร
 */
async function nextSku(companyId) {
  const last = await prisma.ctrMaterial.findFirst({
    where: { companyId, sku: { startsWith: 'MAT-' } },
    orderBy: { sku: 'desc' },
    select: { sku: true },
  });
  const seq = last ? Number(last.sku.slice(4)) + 1 : 1;
  return `MAT-${String(Number.isFinite(seq) ? seq : 1).padStart(4, '0')}`;
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const body = await readJson(request);
  const problem = validate(body);
  if (problem) return badRequest(problem);

  try {
    const companyId = await cateringCompanyId(session, { hint: body?.companyId ?? null });
    // หมวดหมู่ต้องเป็นของบริษัทเดียวกัน ไม่งั้นจะกลายเป็นช่องมองข้อมูลข้ามบริษัท
    const categoryId = body?.categoryId ? Number(body.categoryId) : null;
    if (categoryId) {
      const category = await prisma.ctrMaterialCategory.findFirst({
        where: { id: categoryId, companyId },
        select: { id: true },
      });
      if (!category) return badRequest('ไม่พบหมวดหมู่ที่เลือก');
    }

    const sku = String(body?.sku ?? '').trim().slice(0, 32) || (await nextSku(companyId));

    const material = await prisma.ctrMaterial.create({
      data: {
        companyId,
        sku,
        name: String(body.name).trim(),
        categoryId,
        baseUnit: body.baseUnit,
        reorderPoint: num(body?.reorderPoint, 0),
        reorderQuantity: num(body?.reorderQuantity, 0),
        expiryAlertDays: Math.trunc(num(body?.expiryAlertDays, 3)),
        defaultShelfLifeDays: body?.defaultShelfLifeDays
          ? Math.trunc(num(body.defaultShelfLifeDays, 0))
          : null,
        // ของสดต้องเตือนวันหมดอายุ ของแห้งไม่ต้อง — ตั้งค่าเริ่มต้นเป็นของสดไว้ก่อน
        isPerishable: body?.isPerishable !== false,
        notes: String(body?.notes ?? '').trim() || null,
      },
      include: { category: { select: { id: true, name: true } } },
    });

    await writeAudit({
      session,
      action: 'catering.material.create',
      entityType: 'ctr_material',
      entityId: material.id,
      after: { sku: material.sku, name: material.name, baseUnit: material.baseUnit },
      companyId,
      request,
    });

    return created({ material });
  } catch (err) {
    if (err?.code === 'P2002') {
      return conflict('รหัสวัตถุดิบนี้มีอยู่แล้ว — เว้นช่องรหัสไว้ให้ระบบตั้งให้เองได้');
    }
    return routeError('[api/catering/materials POST]', err);
  }
}

/**
 * แก้ข้อมูลวัตถุดิบ — เฉพาะ owner
 *
 * ต่างจากการรับเข้า–เบิกออกซึ่งเป็นงานประจำวันของครัว (catering.manage) การแก้
 * ทะเบียนวัตถุดิบย้อนกลับไปกระทบของเก่าทั้งหมด: เปลี่ยนหน่วยนับทำให้ต้นทุนต่อหน่วย
 * ของสูตรอาหารและของออเดอร์ที่ปิดไปแล้วเปลี่ยนความหมายทันที จึงจำกัดไว้ที่คนเดียว
 * ที่รับผิดชอบตัวเลขทั้งระบบ
 */
export async function PATCH(request) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;
  if (session.role !== 'owner') {
    return forbidden('แก้ไขทะเบียนวัตถุดิบได้เฉพาะเจ้าของระบบ');
  }

  const body = await readJson(request);
  const id = Number(body?.id);
  if (!Number.isInteger(id)) return badRequest('ไม่พบวัตถุดิบที่จะแก้ไข');

  const problem = validate(body, { partial: true });
  if (problem) return badRequest(problem);

  try {
    const existing = await prisma.ctrMaterial.findFirst({
      where: { id, ...companyScope(session, 'catering.view') },
    });
    if (!existing) return notFound('ไม่พบวัตถุดิบนี้');

    const data = {};
    if ('name' in body) data.name = String(body.name).trim();

    /**
     * เปลี่ยนหน่วยนับทั้งที่ยังมีของค้างอยู่ ต้องยืนยันก่อน
     *
     * ตัวเลขคงเหลือไม่ได้ถูกแปลงตามหน่วยที่เปลี่ยน — "4000 g" จะกลายเป็น "4000 kg"
     * ทันทีโดยไม่มีอะไรเตือน แล้วมูลค่าคลังกับต้นทุนของทุกสูตรที่ใช้ของตัวนี้
     * เพี้ยนไปพันเท่าแบบที่ไม่มีใครสังเกต — ให้คนตัดสินใจแทนการแปลงให้เอง
     * เพราะเจตนาจริงมีได้สองแบบ (พิมพ์หน่วยผิดตั้งแต่แรก vs ตั้งใจเปลี่ยนหน่วย)
     */
    if ('baseUnit' in body && body.baseUnit !== existing.baseUnit) {
      if (Number(existing.totalStock) > 0 && body.confirmUnitChange !== true) {
        return conflict(
          `"${existing.name}" ยังมีของค้าง ${Number(existing.totalStock)} ${existing.baseUnit} — ` +
            `เปลี่ยนหน่วยเป็น ${body.baseUnit} แล้วตัวเลขคงเหลือจะไม่ถูกแปลงให้ ` +
            'ถ้าตั้งใจเปลี่ยนจริงให้ยืนยันอีกครั้ง'
        );
      }
      data.baseUnit = body.baseUnit;
    }

    // รหัสซ้ำกันในบริษัทเดียวไม่ได้ — ดักไว้ก่อนให้ข้อความอ่านออก แทน unique constraint
    if ('sku' in body) {
      const sku = String(body.sku ?? '').trim();
      if (!sku) return badRequest('กรุณากรอกรหัสวัตถุดิบ');
      if (sku.length > 32) return badRequest('รหัสวัตถุดิบยาวเกินไป (สูงสุด 32 ตัวอักษร)');
      if (sku !== existing.sku) {
        const taken = await prisma.ctrMaterial.findFirst({
          where: { companyId: existing.companyId, sku, NOT: { id } },
          select: { name: true },
        });
        if (taken) return conflict(`รหัส ${sku} ถูกใช้กับ "${taken.name}" อยู่แล้ว`);
        data.sku = sku;
      }
    }
    if ('reorderPoint' in body) data.reorderPoint = num(body.reorderPoint, 0);
    if ('reorderQuantity' in body) data.reorderQuantity = num(body.reorderQuantity, 0);
    if ('expiryAlertDays' in body) data.expiryAlertDays = Math.trunc(num(body.expiryAlertDays, 3));
    if ('isPerishable' in body) data.isPerishable = Boolean(body.isPerishable);
    if ('isActive' in body) data.isActive = Boolean(body.isActive);
    if ('notes' in body) data.notes = String(body.notes ?? '').trim() || null;
    if ('categoryId' in body) {
      const categoryId = body.categoryId ? Number(body.categoryId) : null;
      if (categoryId) {
        const category = await prisma.ctrMaterialCategory.findFirst({
          where: { id: categoryId, companyId: existing.companyId },
          select: { id: true },
        });
        if (!category) return badRequest('ไม่พบหมวดหมู่ที่เลือก');
      }
      data.categoryId = categoryId;
    }

    const material = await prisma.ctrMaterial.update({
      where: { id },
      data,
      include: { category: { select: { id: true, name: true } } },
    });

    await writeAudit({
      session,
      action: 'catering.material.update',
      entityType: 'ctr_material',
      entityId: id,
      before: {
        sku: existing.sku,
        name: existing.name,
        baseUnit: existing.baseUnit,
        categoryId: existing.categoryId,
        isActive: existing.isActive,
      },
      after: {
        sku: material.sku,
        name: material.name,
        baseUnit: material.baseUnit,
        categoryId: material.categoryId,
        isActive: material.isActive,
      },
      companyId: existing.companyId,
      request,
    });

    return ok({ material });
  } catch (err) {
    return routeError('[api/catering/materials PATCH]', err);
  }
}
