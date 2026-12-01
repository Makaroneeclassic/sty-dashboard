/**
 * POST   /api/cash-advance/:id/items          — เพิ่มบิลเข้ารายการเคลียร์
 * DELETE /api/cash-advance/:id/items?itemId=… — เอาบิลออก
 *
 * รองรับการทยอยเคลียร์ (partial clearing): เงินหนึ่งก้อนแตกเป็นหลายบิลได้ ผู้เบิก
 * เพิ่มทีละใบตอนที่ซื้อของแต่ละร้าน ไม่ต้องรอให้ครบแล้วมากรอกทีเดียว
 *
 * ยอดใช้จ่ายจริง (spentAmount) คำนวณใหม่จากผลรวมของบิลทุกครั้งที่บิลเปลี่ยน
 * — ไม่มีที่ไหนให้พิมพ์ยอดรวมเอง ยอดจึงตรงกับบิลที่แนบมาเสมอ
 */

import { prisma } from '@/lib/db';
import {
  EVIDENCE_TYPES,
  normaliseCashItems,
  splitWithholding,
  sumCashItems,
} from '@/lib/expense';
import { authorize, can, crossCompany } from '@/lib/session';
import { validateItem, reconcile, validateReview, REVIEW_STATUS } from '@/lib/advance';
import { mergeReceiptsToPdf } from '@/lib/receipt-merge';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

/** สถานะที่ยังแก้บิลได้ — หลังอนุมัติการเคลียร์แล้วห้ามแตะ */
const EDITABLE = ['advance_paid', 'pending_clearing_approval'];


/**
 * แปลงค่าจากฟอร์มเป็นคอลัมน์ภาษีหัก ณ ที่จ่าย
 *
 * เก็บ amount เป็น "ยอดก่อนหัก" เสมอ — รายงานค่าใช้จ่ายและยอดที่นำส่งสรรพากร
 * จึงอ่านจากคอลัมน์เดียวกันได้โดยไม่ต้องรู้ว่ากรอกมาในโหมดไหน
 */
/**
 * รายการย่อยของบิลที่จ่ายสดโดยไม่มีบิล
 *
 * ยอดของบิลคิดจากผลรวมรายการที่นี่ ไม่ใช่จากช่องที่ผู้ใช้พิมพ์ — ยอดกับรายการที่
 * ลงไว้จึงตรงกันเสมอ ไม่ว่าจะยิงเข้ามาจากหน้าจอหรือจากที่อื่น
 *
 * คืน null เมื่อชนิดหลักฐานไม่ได้ใช้รายการย่อย เพื่อล้างของเก่าทิ้งเมื่อเปลี่ยนชนิด
 */
function cashItemColumns(body) {
  const evidence = EVIDENCE_TYPES[body.evidenceType];
  if (!evidence?.requiresItems) return { cashItems: null };
  const rows = normaliseCashItems(body.cashItems);
  return { cashItems: rows, amount: sumCashItems(rows) };
}

function whtColumns(body) {
  const rate = Number(body.whtRate);
  if (!Number.isFinite(rate) || rate <= 0) {
    return { whtRate: null, whtAmount: null, whtBorneByCompany: false };
  }
  const split = splitWithholding({
    amount: Number(body.amount),
    whtRate: body.whtRate,
    whtAmount: body.whtAmount,
    whtBorneByCompany: Boolean(body.whtBorneByCompany),
  });
  return {
    amount: split.gross,
    whtRate: rate,
    whtAmount: split.wht,
    whtBorneByCompany: Boolean(body.whtBorneByCompany),
  };
}

/**
 * ชุดไฟล์บิลที่ส่งมาจากฟอร์ม
 *
 * คืน null เมื่อฟอร์มไม่ได้ส่ง receipts มาเลย — แปลว่า "ไม่ได้ยุ่งกับไฟล์" ต่างจาก
 * การส่งอาเรย์ว่างซึ่งแปลว่า "ลบไฟล์ออกให้หมด" ถ้าแยกสองอย่างนี้ไม่ออก การแก้
 * เฉพาะยอดเงินจะลบไฟล์แนบทิ้งไปด้วยโดยไม่มีใครสั่ง
 */
/**
 * รวมไฟล์แนบหลายไฟล์เป็น PDF เล่มเดียว
 *
 * บิลใบเดียวมักมีหลายแผ่น (ใบกำกับภาษีสองหน้า · บิลกับสลิปคู่กัน) การเปิดดูทีละไฟล์
 * ทำให้คนตรวจต้องกดวนไปมา และส่งต่อให้บัญชีก็ต้องแนบหลายไฟล์
 *
 * รวมไม่ได้ก็คืนของเดิมไป — ไฟล์ชนิดที่ฝังลง PDF ไม่ได้ (HEIC) หรือไฟล์เสีย ไม่ควร
 * ทำให้บันทึกบิลไม่ผ่านทั้งใบ
 */
async function mergeIfMany(receipts, companyId) {
  if (!receipts || receipts.length < 2) return receipts;
  const merged = await mergeReceiptsToPdf(receipts, { companyId });
  return merged ? [merged] : receipts;
}

function readReceipts(body) {
  if (!Array.isArray(body?.receipts)) return null;
  return body.receipts
    .filter((r) => r?.fileKey)
    .slice(0, 20)
    .map((r) => ({
      id: r.id ?? null,
      fileKey: String(r.fileKey).slice(0, 500),
      fileName: r.fileName ? String(r.fileName).slice(0, 255) : null,
      mimeType: r.mimeType ? String(r.mimeType).slice(0, 100) : null,
      sizeBytes: Number.isFinite(Number(r.sizeBytes)) ? Number(r.sizeBytes) : null,
    }));
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'advance.create');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  /**
   * ไฟล์แรกของชุดคือค่าที่ไปอยู่ในคอลัมน์เดิม — ตัวตรวจ "ต้องแนบไฟล์ไหม" อ่านช่องนั้น
   * ฟอร์มรุ่นเก่าที่ส่ง receiptKey มาเดี่ยว ๆ จึงยังทำงานได้เหมือนเดิม
   */
  const receipts = await mergeIfMany(readReceipts(body), session.companyId);
  const first = receipts?.[0] ?? null;
  if (first) {
    body.receiptKey = first.fileKey;
    body.receiptName = first.fileName;
  }

  // ยอดต้องมาจากผลรวมรายการย่อยก่อนตรวจ ไม่งั้นตัวตรวจจะทักยอดที่ผู้ใช้ไม่ได้พิมพ์เอง
  const cash = cashItemColumns(body);
  if (cash.amount != null) body.amount = cash.amount;

  const invalid = validateItem(body);
  if (invalid) return badRequest(invalid);

  try {
    const advance = await prisma.cashAdvance.findUnique({ where: { id } });
    if (!advance) return notFound('ไม่พบรายการเงินทดรองจ่ายนี้');
    if (!canEdit(session, advance)) return forbidden();

    if (!EDITABLE.includes(advance.status)) {
      return badRequest('เพิ่มบิลได้เฉพาะช่วงที่ยังไม่ได้อนุมัติการเคลียร์ยอด');
    }

    const result = await prisma.$transaction(async (tx) => {
      const item = await tx.cashAdvanceItem.create({
        data: {
          advanceId: id,
          category: body.category,
          title: body.title.trim(),
          amount: Number(body.amount),
          spentDate: new Date(`${body.spentDate}T00:00:00.000Z`),
          vendorName: body.vendorName?.trim() || null,
          taxInvoiceNo: body.taxInvoiceNo?.trim() || null,
          receiptKey: body.receiptKey || null,
          receiptName: body.receiptName?.trim() || null,
          ...(receipts?.length
            ? {
                receipts: {
                  create: receipts.map((r, index) => ({
                    fileKey: r.fileKey,
                    fileName: r.fileName,
                    mimeType: r.mimeType,
                    sizeBytes: r.sizeBytes,
                    sortOrder: index,
                    uploadedById: session.sub,
                  })),
                },
              }
            : {}),
          ...cash,
          ocrAmount: body.ocrAmount != null && body.ocrAmount !== '' ? Number(body.ocrAmount) : null,
          note: body.note?.trim() || null,

          // ---- หลักฐานการจ่าย (ดู EVIDENCE_TYPES ใน lib/expense.js) ----
          evidenceType: EVIDENCE_TYPES[body.evidenceType] ? body.evidenceType : 'cash_receipt',

          // ---- จ่ายบุคคลธรรมดา ----
          payeeIsIndividual: Boolean(body.payeeIsIndividual),
          payeeCitizenId: body.payeeIsIndividual
            ? String(body.payeeCitizenId ?? '').replace(/\D/g, '') || null
            : null,
          payeeIdCardKey: body.payeeIdCardKey || null,

          /**
           * ยอดที่เก็บใน amount คือ "ค่าใช้จ่ายของบริษัท" เสมอ
           *
           * โหมดบริษัทออกภาษีให้ ผู้ใช้กรอกยอดที่ผู้รับได้ — ต้องแปลงเป็นยอดก่อนหัก
           * ก่อนบันทึก ไม่งั้นค่าใช้จ่ายกับภาษีที่นำส่งจะไม่สอดคล้องกัน
           */
          ...whtColumns(body),
        },
      });

      const updated = await recalcSpent(tx, id);
      return { item, advance: updated };
    });

    await writeAudit({
      session,
      action: 'advance.item.add',
      entityType: 'cash_advance',
      entityId: id,
      after: { title: result.item.title, amount: Number(result.item.amount) },
      companyId: advance.companyId,
      request,
    });

    return created({
      item: result.item,
      advance: result.advance,
      reconciliation: reconcile(result.advance),
    });
  } catch (err) {
    return routeError('[api/cash-advance/:id/items POST]', err);
  }
}


/**
 * แก้บิลที่บันทึกไปแล้ว
 *
 * ของจริงมีกรอกยอดผิดหลัก เลือกหมวดผิด หรือลืมติ๊กหัก ณ ที่จ่าย — เดิมต้องลบทิ้ง
 * แล้วเพิ่มใหม่ ซึ่งทำให้ไฟล์บิลที่อัปโหลดไว้หลุดและไม่เหลือร่องรอยว่าเคยมีใบนั้น
 *
 * ทุกการแก้ถูกบันทึกลง CashAdvanceItemEdit ว่าใครแก้ช่องไหน จากอะไรเป็นอะไร —
 * ยอดหักล้างเงินทดรองอ้างอิงบิลพวกนี้ การเปลี่ยนยอดจึงต้องตรวจย้อนได้เสมอ
 */
/**
 * PUT /api/cash-advance/:id/items — บันทึกผลตรวจบิลใบหนึ่ง { itemId, decision, note }
 *
 * แยก verb ออกจาก PATCH (ที่ใช้แก้เนื้อบิล) เพราะเป็นคนละสิทธิ์และคนละคนทำ:
 * ผู้เบิกแก้บิลของตัวเอง ส่วนคนตรวจไม่ควรไปแก้ตัวเลขในบิลที่ตัวเองกำลังตรวจ
 */
export async function PUT(request, { params }) {
  const { session, response } = await authorize(request, 'advance.review');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  const itemId = body?.itemId;
  if (!itemId) return badRequest('ไม่ได้ระบุบิลที่จะตรวจ');

  const decision = body?.decision;
  const note = body?.note?.trim() || null;
  const invalid = validateReview({ decision, note });
  if (invalid) return badRequest(invalid);

  try {
    const advance = await prisma.cashAdvance.findUnique({ where: { id } });
    if (!advance) return notFound('ไม่พบรายการเงินทดรองจ่ายนี้');

    const item = await prisma.cashAdvanceItem.findUnique({ where: { id: itemId } });
    if (!item || item.advanceId !== id) return notFound('ไม่พบบิลใบนี้');

    const saved = await prisma.cashAdvanceItem.update({
      where: { id: itemId },
      data: {
        reviewStatus: decision,
        // เก็บเหตุผลไว้เฉพาะตอนไม่ผ่าน — ผ่านแล้วยังค้างข้อความเก่าไว้จะอ่านสับสน
        reviewNote: decision === 'rejected' ? note : null,
        reviewedById: session.sub,
        reviewedByName: session.fullName ?? session.name ?? null,
        reviewedAt: new Date(),
      },
    });

    await writeAudit({
      session,
      action: 'advance.item.review',
      entityType: 'cash_advance',
      entityId: id,
      before: { title: item.title, reviewStatus: item.reviewStatus },
      after: { reviewStatus: decision, note },
      companyId: advance.companyId,
      request,
    });

    return ok({
      item: saved,
      message: decision === 'approved' ? `ตรวจผ่าน: ${item.title}` : `ตีกลับให้แก้: ${item.title}`,
    });
  } catch (err) {
    return routeError('[api/cash-advance/:id/items PUT]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'advance.create');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  const itemId = body?.itemId;
  if (!itemId) return badRequest('ไม่ได้ระบุบิลที่จะแก้');

  try {
    const advance = await prisma.cashAdvance.findUnique({ where: { id } });
    if (!advance) return notFound('ไม่พบรายการเงินทดรองจ่ายนี้');
    if (!canEdit(session, advance)) return forbidden();
    if (!EDITABLE.includes(advance.status)) {
      return badRequest('แก้บิลได้เฉพาะช่วงที่ยังไม่ได้อนุมัติการเคลียร์ยอด');
    }

    const item = await prisma.cashAdvanceItem.findUnique({
      where: { id: itemId },
      include: { receipts: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
    });
    if (!item || item.advanceId !== id) return notFound('ไม่พบบิลใบนี้');

    /** ชุดไฟล์ที่จะเหลือหลังบันทึก — ไม่ได้ส่งมาแปลว่าไม่แตะของเดิม */
    const incoming = await mergeIfMany(readReceipts(body), advance.companyId);
    if (incoming) {
      body.receiptKey = incoming[0]?.fileKey ?? null;
      body.receiptName = incoming[0]?.fileName ?? null;
    }

    // ตรวจด้วยกติกาเดียวกับตอนเพิ่ม โดยเอาค่าเดิมมาเติมช่องที่ไม่ได้ส่งมา
    const merged = {
      category: body.category ?? item.category,
      title: body.title ?? item.title,
      amount: body.amount ?? Number(item.amount),
      spentDate: body.spentDate ?? item.spentDate.toISOString().slice(0, 10),
      evidenceType: body.evidenceType ?? item.evidenceType,
      cashItems: 'cashItems' in body ? body.cashItems : item.cashItems,
      receiptKey: 'receiptKey' in body ? body.receiptKey : item.receiptKey,
      note: 'note' in body ? body.note : item.note,
      payeeIsIndividual: body.payeeIsIndividual ?? item.payeeIsIndividual,
      payeeCitizenId: body.payeeCitizenId ?? item.payeeCitizenId,
      whtRate: 'whtRate' in body ? body.whtRate : item.whtRate,
      whtAmount: 'whtAmount' in body ? body.whtAmount : item.whtAmount,
      whtBorneByCompany: body.whtBorneByCompany ?? item.whtBorneByCompany,
    };
    const mergedCash = cashItemColumns(merged);
    if (mergedCash.amount != null) merged.amount = mergedCash.amount;

    const problem = validateItem(merged);
    if (problem) return badRequest(problem);

    const data = {
      category: merged.category,
      title: String(merged.title).trim(),
      spentDate: new Date(`${merged.spentDate}T00:00:00.000Z`),
      vendorName: 'vendorName' in body ? body.vendorName?.trim() || null : item.vendorName,
      taxInvoiceNo: 'taxInvoiceNo' in body ? body.taxInvoiceNo?.trim() || null : item.taxInvoiceNo,
      receiptKey: merged.receiptKey || null,
      receiptName:
        'receiptName' in body ? body.receiptName?.trim() || null : item.receiptName,
      note: merged.note?.trim() || null,
      evidenceType: EVIDENCE_TYPES[merged.evidenceType] ? merged.evidenceType : 'cash_receipt',
      payeeIsIndividual: Boolean(merged.payeeIsIndividual),
      payeeCitizenId: merged.payeeIsIndividual
        ? String(merged.payeeCitizenId ?? '').replace(/\D/g, '') || null
        : null,
      // สำเนาบัตรแก้/แนบเพิ่มได้ภายหลัง · ไม่ใช่บุคคลธรรมดาแล้วไม่ต้องเก็บ
      payeeIdCardKey: !merged.payeeIsIndividual
        ? null
        : 'payeeIdCardKey' in body
          ? (typeof body.payeeIdCardKey === 'string' && body.payeeIdCardKey.startsWith('company/') ? body.payeeIdCardKey : null)
          : item.payeeIdCardKey,
      amount: Number(merged.amount),
      ...mergedCash,
      ...whtColumns(merged),
    };

    /** เฉพาะช่องที่ค่าเปลี่ยนจริง — ประวัติที่บันทึกทุกช่องทุกครั้งอ่านไม่ออก */
    const changes = {};
    for (const [key, next] of Object.entries(data)) {
      /**
       * รายการย่อยเป็นอาเรย์ของอ็อบเจกต์ — เทียบด้วย String() ไม่ได้ (ได้ "[object Object]"
       * เท่ากันหมด) และเก็บทั้งก้อนลงประวัติก็อ่านไม่ออก จึงสรุปเป็นจำนวนรายการกับยอดรวม
       */
      if (key === 'cashItems') {
        const label = (rows) =>
          Array.isArray(rows) && rows.length > 0
            ? `${rows.length} รายการ · ${sumCashItems(rows).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท`
            : 'ไม่มี';
        const from = label(item.cashItems);
        const to = label(next);
        if (JSON.stringify(item.cashItems ?? null) !== JSON.stringify(next ?? null)) {
          changes.cashItems = { from, to };
        }
        continue;
      }

      const before = item[key];
      const a = before instanceof Date ? before.toISOString().slice(0, 10) : before;
      const b = next instanceof Date ? next.toISOString().slice(0, 10) : next;
      if (String(a ?? '') !== String(b ?? '')) changes[key] = { from: a ?? null, to: b ?? null };
    }
    /**
     * ไฟล์แนบนับเป็นการแก้ด้วย — บันทึกเป็นจำนวนไฟล์ ไม่ใช่รายชื่อ key
     * เพราะประวัติมีไว้ให้คนอ่านว่า "หลักฐานหายไปหรือเพิ่มขึ้น" ไม่ใช่ให้ไล่ path
     */
    if (incoming) {
      const before = item.receipts.length || (item.receiptKey ? 1 : 0);
      if (before !== incoming.length) {
        changes.receipts = { from: `${before} ไฟล์`, to: `${incoming.length} ไฟล์` };
      }
    }

    if (Object.keys(changes).length === 0) return badRequest('ยังไม่ได้แก้อะไร');

    /**
     * บิลที่ตรวจไปแล้ว พอถูกแก้ต้องกลับไปเข้าคิวตรวจใหม่
     *
     * ใบที่เคยถูกตีกลับจะได้ไม่กระพริบแดงค้างทั้งที่แก้ไปแล้ว และใบที่เคยตรวจผ่าน
     * แล้วถูกแก้ตัวเลขก็ต้องถูกตรวจซ้ำ — ไม่งั้นแก้ยอดหลังผ่านแล้วไม่มีใครเห็น
     */
    if (item.reviewStatus !== 'pending') {
      data.reviewStatus = 'pending';
      data.reviewNote = null;
      data.reviewedById = null;
      data.reviewedByName = null;
      data.reviewedAt = null;
      changes.reviewStatus = {
        from: REVIEW_STATUS[item.reviewStatus]?.short ?? item.reviewStatus,
        to: REVIEW_STATUS.pending.short,
      };
    }

    const result = await prisma.$transaction(async (tx) => {
      if (incoming) {
        const keep = incoming.filter((r) => r.id).map((r) => r.id);
        await tx.cashAdvanceItemReceipt.deleteMany({
          where: { itemId, ...(keep.length ? { id: { notIn: keep } } : {}) },
        });
        for (const [index, r] of incoming.entries()) {
          if (r.id) {
            await tx.cashAdvanceItemReceipt.update({ where: { id: r.id }, data: { sortOrder: index } });
          } else {
            await tx.cashAdvanceItemReceipt.create({
              data: {
                itemId,
                fileKey: r.fileKey,
                fileName: r.fileName,
                mimeType: r.mimeType,
                sizeBytes: r.sizeBytes,
                sortOrder: index,
                uploadedById: session.sub,
              },
            });
          }
        }
      }

      const saved = await tx.cashAdvanceItem.update({ where: { id: itemId }, data });
      await tx.cashAdvanceItemEdit.create({
        data: {
          itemId,
          changes,
          actorId: session.sub,
          actorName: session.fullName ?? session.name ?? null,
          reason: body.reason?.trim() || null,
        },
      });
      const updated = await recalcSpent(tx, id);
      return { item: saved, advance: updated };
    });

    await writeAudit({
      session,
      action: 'advance.item.update',
      entityType: 'cash_advance',
      entityId: id,
      before: { title: item.title, amount: Number(item.amount) },
      after: { title: result.item.title, amount: Number(result.item.amount), fields: Object.keys(changes) },
      companyId: advance.companyId,
      request,
    });

    return ok({
      item: result.item,
      advance: result.advance,
      reconciliation: reconcile(result.advance),
      message: 'บันทึกการแก้ไขแล้ว',
    });
  } catch (err) {
    return routeError('[api/cash-advance/:id/items PATCH]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'advance.create');
  if (response) return response;

  const { id } = await params;
  const itemId = new URL(request.url).searchParams.get('itemId');
  if (!itemId) return badRequest('ไม่ได้ระบุบิลที่จะลบ');

  try {
    const advance = await prisma.cashAdvance.findUnique({ where: { id } });
    if (!advance) return notFound('ไม่พบรายการเงินทดรองจ่ายนี้');
    if (!canEdit(session, advance)) return forbidden();

    if (!EDITABLE.includes(advance.status)) {
      return badRequest('ลบบิลได้เฉพาะช่วงที่ยังไม่ได้อนุมัติการเคลียร์ยอด');
    }

    const item = await prisma.cashAdvanceItem.findUnique({ where: { id: itemId } });
    if (!item || item.advanceId !== id) return notFound('ไม่พบบิลใบนี้');

    const updated = await prisma.$transaction(async (tx) => {
      await tx.cashAdvanceItem.delete({ where: { id: itemId } });
      return recalcSpent(tx, id);
    });

    await writeAudit({
      session,
      action: 'advance.item.remove',
      entityType: 'cash_advance',
      entityId: id,
      before: { title: item.title, amount: Number(item.amount) },
      companyId: advance.companyId,
      request,
    });

    return ok({ advance: updated, reconciliation: reconcile(updated) });
  } catch (err) {
    return routeError('[api/cash-advance/:id/items DELETE]', err);
  }
}

/**
 * คิดยอดใช้จ่ายจริงใหม่จากบิลทั้งหมด แล้วเก็บลงรายการ
 * ทำในทรานแซกชันเดียวกับที่บิลเปลี่ยนเสมอ ยอดรวมจึงไม่มีทางค้างเป็นค่าเก่า
 */
async function recalcSpent(tx, advanceId) {
  const agg = await tx.cashAdvanceItem.aggregate({
    where: { advanceId },
    _sum: { amount: true },
  });
  const spent = Number(agg._sum.amount ?? 0);

  return tx.cashAdvance.update({
    where: { id: advanceId },
    data: { spentAmount: spent },
    include: { items: { orderBy: { spentDate: 'asc' } } },
  });
}

/** ผู้เบิกแก้บิลของตัวเองได้ ผู้มีสิทธิ์ตรวจก็แก้ให้ได้ (เช่น การเงินช่วยคีย์แทน) */
function canEdit(session, advance) {
  // ผู้เบิกแก้ของตัวเองได้เสมอ ไม่ว่าจะอยู่บริษัทไหน — เป็นคำขอของเขาเอง
  if (session.employeeId === advance.requesterId) return true;
  // ส่วนคนอื่นดูจากขอบเขตของสิทธิ์ตรวจ/อนุมัติ ไม่ใช่ตำแหน่ง
  if (crossCompany(session, 'advance.approve')) return true;
  if (advance.companyId !== session.companyId) return false;
  return can(session, 'advance.approve');
}
