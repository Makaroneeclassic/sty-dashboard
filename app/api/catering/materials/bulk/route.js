/**
 * POST /api/catering/materials/bulk — เพิ่มวัตถุดิบเข้าคลังทีละหลายรายการ
 *
 *   { action: 'analyze', text }   → แกะบรรทัด + จับคู่กับของที่มีอยู่ (ยังไม่บันทึกอะไร)
 *   { action: 'commit', lines }   → สร้างวัตถุดิบที่ยังไม่มี แล้วรับของเข้าคลัง
 *
 * แยกสองขั้นเพราะการเดาของ AI ต้องผ่านสายตาคนก่อนเสมอ — จับคู่ผิดรายการทำให้
 * ต้นทุนของทั้งสองรายการเพี้ยนโดยไม่มีใครสังเกต ต่างจากสร้างรายการซ้ำซึ่งเห็นได้ชัด
 * และแก้ทีหลังได้ ขั้น analyze จึงไม่เขียนอะไรลงฐานข้อมูลเลย
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { completeChat } from '@/lib/ai/providers';
import {
  BULK_UNITS,
  buildMatchSystem,
  guessNewMaterial,
  matchByName,
  parseLines,
  parseMatchReply,
} from '@/lib/ai/materials';
import { receiveStock, CateringError } from '@/lib/catering-ops';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, fail, readJson, routeError } from '@/lib/json';
import { cateringCompanyId } from '@/lib/catering-company';

const MAX_LINES = 60;

/**
 * รหัสวัตถุดิบถัดไป — ชุดเดียวกับที่ POST /api/catering/materials ใช้
 *
 * เรียกใหม่ทุกครั้งที่จะสร้าง ไม่ได้คิดล่วงหน้าทั้งชุด เพราะแต่ละรายการถูกสร้าง
 * ต่อกันทีละตัว ตัวถัดไปจึงเห็นรหัสที่เพิ่งสร้างเสมอและไม่ชนกันเอง
 */
async function nextSku(companyId) {
  const last = await prisma.ctrMaterial.findFirst({
    where: { companyId, sku: { startsWith: 'MAT-' } },
    orderBy: { sku: 'desc' },
    select: { sku: true },
  });
  const seq = (last ? Number(last.sku.slice(4)) || 0 : 0) + 1;
  return `MAT-${String(seq).padStart(4, '0')}`;
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const body = await readJson(request);
  try {
    const companyId = await cateringCompanyId(session);
    if (body?.action === 'commit') return commit({ session, companyId, body, request });
    return analyze({ session, companyId, body });
  } catch (err) {
    if (err instanceof CateringError) return fail(err.userMessage, err.status);
    return routeError('[api/catering/materials/bulk POST]', err);
  }
}

// ---------- ขั้นที่ 1: อ่านและจับคู่ ------------------------------------------

async function analyze({ session, companyId, body }) {
  const parsed = parseLines(body?.text);
  if (parsed.length === 0) return badRequest('ยังไม่ได้พิมพ์รายการวัตถุดิบ');
  if (parsed.length > MAX_LINES) {
    return badRequest(`ใส่ได้ครั้งละไม่เกิน ${MAX_LINES} บรรทัด — แบ่งเป็นหลายรอบแทน`);
  }

  const [materials, categories] = await Promise.all([
    prisma.ctrMaterial.findMany({
      where: { companyId, isActive: true },
      select: { id: true, sku: true, name: true, baseUnit: true, categoryId: true },
      orderBy: { name: 'asc' },
    }),
    prisma.ctrMaterialCategory.findMany({
      where: { companyId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ]);

  const usable = parsed.filter((l) => l.ok);
  const byId = new Map(materials.map((m) => [m.id, m]));

  /**
   * ให้ AI จับคู่ก่อน ถ้าใช้ไม่ได้ค่อยถอยไปเทียบชื่อเอง
   *
   * ล้มเหลวตรงนี้ไม่ควรทำให้ทั้งฟีเจอร์ใช้ไม่ได้ — ผู้ใช้ยังเลือกวัตถุดิบเองได้
   * ในหน้ายืนยันอยู่แล้ว AI แค่ช่วยให้ไม่ต้องเลือกทีละรายการ
   */
  let aiLines = null;
  let aiError = null;
  if (usable.length > 0) {
    try {
      const { text, error } = await completeChat({
        task: 'materials',
        system: buildMatchSystem({ materials, categories }),
        messages: [
          {
            role: 'user',
            content: JSON.stringify(
              usable.map((l) => ({ index: l.index, name: l.name, unit: l.unit, quantity: l.quantity }))
            ),
          },
        ],
      });
      if (error) aiError = error;
      else aiLines = parseMatchReply(text);
    } catch (err) {
      aiError = err?.message ?? 'เรียกผู้ช่วย AI ไม่สำเร็จ';
    }
  }

  const aiByIndex = new Map((aiLines ?? []).map((l) => [Number(l.index), l]));

  const lines = parsed.map((line) => {
    if (!line.ok) return line;

    const hint = aiByIndex.get(line.index);
    let matched = null;
    let confidence = null;
    let reason = null;

    if (hint?.materialId != null && byId.has(Number(hint.materialId))) {
      matched = byId.get(Number(hint.materialId));
      confidence = ['exact', 'likely', 'maybe'].includes(hint.confidence) ? hint.confidence : 'likely';
      reason = typeof hint.reason === 'string' ? hint.reason.slice(0, 120) : null;
    } else if (!aiLines) {
      // ไม่มี AI — เทียบชื่อเอง
      const fallback = matchByName(line.name, materials);
      if (fallback) {
        matched = fallback.material;
        confidence = fallback.confidence;
        reason = 'จับคู่จากชื่อที่คล้ายกัน';
      }
    }

    // ของใหม่ — ใช้ข้อเสนอของ AI ถ้ามี ไม่งั้นเดาจากชื่อ
    const raw = hint?.suggestion ?? null;
    const guess = guessNewMaterial(line);
    const suggestion = matched
      ? null
      : {
          name: String(raw?.name ?? guess.name).trim().slice(0, 128) || line.name,
          baseUnit: BULK_UNITS.includes(raw?.baseUnit) ? raw.baseUnit : guess.baseUnit,
          categoryId:
            raw?.categoryId != null && categories.some((c) => c.id === Number(raw.categoryId))
              ? Number(raw.categoryId)
              : guess.categoryId,
          isPerishable: typeof raw?.isPerishable === 'boolean' ? raw.isPerishable : guess.isPerishable,
        };

    return {
      ...line,
      match: matched
        ? { id: matched.id, sku: matched.sku, name: matched.name, baseUnit: matched.baseUnit }
        : null,
      confidence,
      reason,
      suggestion,
      /**
       * หน่วยที่พิมพ์มาไม่ตรงกับหน่วยฐานของรายการที่จับคู่ได้
       *
       * ไม่แปลงหน่วยให้อัตโนมัติ (กก.→กรัม) เพราะการเดาผิดทำให้ตัวเลขคลาดเป็นพันเท่า
       * — เตือนไว้ให้คนตัดสินใจแทน
       */
      unitMismatch: Boolean(matched && line.unit && line.unit !== matched.baseUnit),
    };
  });

  return ok({
    lines,
    categories,
    units: BULK_UNITS,
    ai: { used: Boolean(aiLines), error: aiError },
  });
}

// ---------- ขั้นที่ 2: บันทึกจริง --------------------------------------------

async function commit({ session, companyId, body, request }) {
  const input = Array.isArray(body?.lines) ? body.lines : [];
  if (input.length === 0) return badRequest('ไม่มีรายการให้บันทึก');
  if (input.length > MAX_LINES) return badRequest(`บันทึกได้ครั้งละไม่เกิน ${MAX_LINES} รายการ`);

  const receivedDate = body?.receivedDate || null;
  const expiryDate = body?.expiryDate || null;

  const created = [];
  const received = [];
  const failed = [];

  for (const [i, line] of input.entries()) {
    const quantity = Number(line?.quantity);
    const unitCost = Number(line?.unitCost);
    const label = String(line?.name ?? `บรรทัดที่ ${i + 1}`);

    if (!(quantity > 0) || !(unitCost >= 0)) {
      failed.push({ name: label, error: 'จำนวนหรือราคาไม่ถูกต้อง' });
      continue;
    }

    try {
      let materialId = line?.materialId ? Number(line.materialId) : null;

      // ---- สร้างวัตถุดิบใหม่เมื่อยังไม่มี ----
      if (!materialId) {
        const name = String(line?.newName ?? line?.name ?? '').trim();
        const baseUnit = BULK_UNITS.includes(line?.baseUnit) ? line.baseUnit : null;
        if (!name) throw new CateringError('ไม่ได้ระบุชื่อวัตถุดิบใหม่');
        if (!baseUnit) throw new CateringError(`${label}: ยังไม่ได้เลือกหน่วยนับ`);

        const categoryId = line?.categoryId ? Number(line.categoryId) : null;
        if (categoryId) {
          const exists = await prisma.ctrMaterialCategory.findFirst({
            where: { id: categoryId, companyId },
            select: { id: true },
          });
          if (!exists) throw new CateringError(`${label}: ไม่พบหมวดหมู่ที่เลือก`);
        }

        /**
         * ชื่อซ้ำถือว่าเป็นตัวเดิม
         *
         * คนกดยืนยันทีละหลายบรรทัดอาจเผลอปล่อยให้สองบรรทัดสร้างชื่อเดียวกัน
         * หรือกดส่งซ้ำเพราะเน็ตช้า — ใช้ของเดิมแทนการสร้างซ้ำ แล้วรับของเข้าล็อตใหม่
         */
        const existing = await prisma.ctrMaterial.findFirst({
          where: { companyId, name },
          select: { id: true },
        });

        if (existing) {
          materialId = existing.id;
        } else {
          const material = await prisma.ctrMaterial.create({
            data: {
              companyId,
              sku: String(line?.sku ?? '').trim().slice(0, 32) || (await nextSku(companyId)),
              name,
              categoryId,
              baseUnit,
              isPerishable: line?.isPerishable !== false,
            },
          });
          materialId = material.id;
          created.push({ id: material.id, sku: material.sku, name: material.name });
        }
      }

      const result = await receiveStock({
        companyId,
        materialId,
        input: {
          quantity,
          unitCost,
          receivedDate,
          expiryDate: line?.expiryDate || expiryDate,
          notes: line?.raw ? `เพิ่มแบบหลายรายการ: ${String(line.raw).slice(0, 180)}` : null,
        },
        actor: session,
      });
      received.push({ name: label, quantity, unitCost, lotNumber: result?.lot?.lotNumber ?? null });
    } catch (err) {
      failed.push({ name: label, error: err?.userMessage ?? err?.message ?? 'บันทึกไม่สำเร็จ' });
    }
  }

  await writeAudit({
    session,
    action: 'catering.material.bulk',
    entityType: 'ctr_material',
    after: { created: created.length, received: received.length, failed: failed.length },
    companyId,
    request,
  });

  return ok({
    created,
    received,
    failed,
    message:
      failed.length === 0
        ? `เพิ่มเข้าคลังแล้ว ${received.length} รายการ${created.length ? ` (สร้างวัตถุดิบใหม่ ${created.length} รายการ)` : ''}`
        : `สำเร็จ ${received.length} รายการ · ไม่สำเร็จ ${failed.length} รายการ`,
  });
}

export const maxDuration = 60;
