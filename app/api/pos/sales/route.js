/**
 * GET  /api/pos/sales — บิลที่ออกจากหน้า POS วันนี้ (ล่าสุด 30 ใบ) สำหรับพิมพ์ซ้ำ
 * POST /api/pos/sales — ออกบิลขายหน้าร้าน
 *
 * body: {
 *   billType: 'ORNM' | 'ORVM' | 'ORNC' | 'ORVC',
 *   partnerId?: uuid,
 *   customer?: { name, taxId, branch, address, phone }   // ทับข้อมูลจากคู่ค้าได้ (ใบกำกับภาษี)
 *   lines: [{ itemId, quantity, unitPrice, discountAmount? }],
 *   discountAmount?: number,                              // ส่วนลดท้ายบิล
 *   payment?: { method: 'cash'|'transfer'|'promptpay'|'card', received?: number, reference? }
 *   note?: string
 * }
 *
 * ทุกอย่างอยู่ในทรานแซกชันเดียว: ออกเลขใบ (แบบ ProMaxx รายเดือน) → บันทึกบิล + รายการ
 * → บันทึกรับเงิน (บิลเงินสด) → ตัดสต็อกทุกบรรทัดที่เป็นสินค้าตัดสต็อก → ราคาล่าสุดของลูกค้า
 * ถ้าขั้นใดล้ม ไม่มีอะไรถูกบันทึกเลย เลขใบไม่ถูกกิน
 *
 * ราคาและต้นทุนรับจากหน้าเว็บเฉพาะราคาขาย (พนักงานต่อราคาได้) ส่วนชื่อ หน่วย ต้นทุน อ่านจาก
 * ฐานข้อมูลเสมอ — ไม่เชื่อสิ่งที่หน้าเว็บส่งมา
 *
 * สต็อกติดลบได้ตั้งใจ: ยอดใน ProMaxx ติดลบอยู่หลายร้อยรายการ และยอดยกมาจะถูกนับใหม่วันตัดระบบ
 * การห้ามขายตอนสต็อกไม่พอจะทำให้หน้าร้านขายของที่มีอยู่จริงไม่ได้
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { nextDocNumber, summariseDocument, buildIssuerSnapshot, round2 } from '@/lib/tax';
import { POS_BILL_TYPES, PAYMENT_METHODS, WALK_IN_NAME, taxInvoiceMissing } from '@/lib/pos';
import { PRODUCT_TYPE } from '@/lib/shop';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, forbidden, readJson, routeError, isUuid } from '@/lib/json';

const MAX_LINES = 200;

export async function GET(request) {
  const { session, response } = await authorize(request, 'pos.sell');
  if (response) return response;
  const start = new Date();
  start.setTime(start.getTime() - 24 * 3_600_000);
  try {
    const docs = await prisma.salesDocument.findMany({
      where: { companyId: session.companyId, docPrefix: { in: Object.keys(POS_BILL_TYPES) }, createdAt: { gte: start } },
      select: { id: true, docNumber: true, docPrefix: true, customerName: true, grandTotal: true, status: true, paymentMethod: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return ok({ docs });
  } catch (err) {
    return routeError('[api/pos/sales GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'pos.sell');
  if (response) return response;
  const body = await readJson(request);

  const bill = POS_BILL_TYPES[body?.billType];
  if (!bill) return badRequest('เลือกชนิดบิลก่อน');
  const rawLines = Array.isArray(body?.lines) ? body.lines : [];
  if (!rawLines.length) return badRequest('ยังไม่มีสินค้าในบิล');
  if (rawLines.length > MAX_LINES) return badRequest(`บิลหนึ่งมีได้ไม่เกิน ${MAX_LINES} รายการ`);

  // ---- ตรวจบรรทัด ---------------------------------------------------------
  const lines = [];
  for (const [i, l] of rawLines.entries()) {
    const quantity = Number(l?.quantity);
    const unitPrice = Number(l?.unitPrice);
    const discountAmount = Number(l?.discountAmount ?? 0);
    if (!isUuid(l?.itemId)) return badRequest(`รายการที่ ${i + 1}: ไม่ได้ระบุสินค้า`);
    if (!Number.isFinite(quantity) || quantity <= 0) return badRequest(`รายการที่ ${i + 1}: จำนวนต้องมากกว่า 0`);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) return badRequest(`รายการที่ ${i + 1}: กรุณากรอกราคาขาย`);
    if (!Number.isFinite(discountAmount) || discountAmount < 0 || discountAmount > quantity * unitPrice) {
      return badRequest(`รายการที่ ${i + 1}: ส่วนลดไม่ถูกต้อง`);
    }
    lines.push({ itemId: l.itemId, quantity: round2(quantity), unitPrice: round2(unitPrice), discountAmount: round2(discountAmount) });
  }

  const companyId = session.companyId;
  try {
    const [company, items, partner] = await Promise.all([
      prisma.company.findUnique({ where: { id: companyId } }),
      prisma.inventoryItem.findMany({
        where: { companyId, id: { in: [...new Set(lines.map((l) => l.itemId))] }, itemType: PRODUCT_TYPE },
        select: { id: true, sku: true, name: true, unit: true, unitCost: true, taxType: true, tracksStock: true },
      }),
      isUuid(body?.partnerId)
        ? prisma.partner.findFirst({
            where: { id: body.partnerId, companyId, isActive: true },
            include: { addresses: { where: { isDefault: true }, take: 1 } },
          })
        : null,
    ]);
    if (!company) return forbidden();
    if (!company.posLive) {
      return badRequest('ยังไม่เปิดขายจริงในระบบนี้ (ช่วงใช้คู่กับ ProMaxx) — ออกบิลที่ ProMaxx หรือให้ผู้ดูแลเปิดโหมดขายจริง');
    }
    if (bill.tax && !company.vatRegistered) return badRequest('บริษัทยังไม่ได้ตั้งเป็นผู้จด VAT จึงออกใบกำกับภาษีไม่ได้');
    const byId = new Map(items.map((it) => [it.id, it]));
    const missingItem = lines.find((l) => !byId.has(l.itemId));
    if (missingItem) return badRequest('มีสินค้าในบิลที่ไม่พบหรือถูกลบไปแล้ว — ยิงใหม่อีกครั้ง');
    if (body?.partnerId && !partner) return badRequest('ไม่พบลูกค้าที่เลือก');
    if (bill.credit && !partner) return badRequest('ขายเชื่อต้องเลือกลูกค้าก่อน');

    // ---- ข้อมูลลูกค้าบนบิล (snapshot) -------------------------------------
    const c = body?.customer ?? {};
    const addr = partner?.addresses?.[0];
    const customer = {
      customerName: String(c.name ?? '').trim() || partner?.name || WALK_IN_NAME,
      customerTaxId: String(c.taxId ?? partner?.taxId ?? '').replace(/\D/g, '') || null,
      customerBranch: String(c.branch ?? partner?.taxBranch ?? '').trim() || null,
      customerAddress: String(c.address ?? '').trim() || [addr?.addressLine, addr?.province, addr?.postalCode].filter(Boolean).join(' ') || null,
      customerPhone: String(c.phone ?? '').trim() || partner?.mobile || partner?.phone || null,
    };
    if (bill.tax) {
      const missing = taxInvoiceMissing(customer);
      if (missing.length) return badRequest(`ใบกำกับภาษีต้องมี ${missing.join(' · ')}`);
    }

    // ---- ยอดเงิน -------------------------------------------------------------
    const docItems = lines.map((l, i) => {
      const it = byId.get(l.itemId);
      return {
        sortOrder: i,
        itemId: it.id,
        name: it.name,
        description: it.sku,
        quantity: l.quantity,
        unitLabel: String(it.unit || 'ชิ้น').slice(0, 32),
        unitPrice: l.unitPrice,
        discountAmount: l.discountAmount,
        isVatExempt: it.taxType === 'N',
        unitCostAtSale: it.unitCost,
      };
    });
    const sum = summariseDocument({
      items: docItems,
      discountAmount: Number(body?.discountAmount ?? 0) || 0,
      vatMode: company.vatRegistered ? 'inclusive' : 'none',
      vatRate: company.vatRegistered ? Number(company.vatRate ?? 7) : 0,
    });
    if (sum.grandTotal <= 0) return badRequest('ยอดสุทธิต้องมากกว่า 0');

    // ---- การชำระ (บิลเงินสด) -----------------------------------------------
    let method = null;
    let received = null;
    let change = 0;
    if (!bill.credit) {
      method = PAYMENT_METHODS[body?.payment?.method] ? body.payment.method : 'cash';
      received = method === 'cash' && body?.payment?.received != null && body.payment.received !== '' ? round2(Number(body.payment.received)) : sum.grandTotal;
      if (!Number.isFinite(received) || received < sum.grandTotal) {
        return badRequest(`รับเงินไม่พอ — ยอดสุทธิ ${sum.grandTotal.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท`);
      }
      change = round2(received - sum.grandTotal);
    }

    const now = new Date();
    const issueDate = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(now)}T00:00:00.000Z`);
    const creditDays = partner?.creditDays ?? 30;
    const note = String(body?.note ?? '').trim().slice(0, 500) || null;

    const doc = await prisma.$transaction(async (tx) => {
      const docNumber = await nextDocNumber(tx, { company, docType: bill.docType, issueDate: now, prefix: bill.prefix });
      const saved = await tx.salesDocument.create({
        data: {
          companyId,
          docType: bill.docType,
          docNumber,
          docPrefix: bill.prefix,
          status: bill.credit ? 'sent' : 'paid',
          issueDate,
          dueDate: bill.credit ? new Date(issueDate.getTime() + creditDays * 86_400_000) : null,
          issuerSnapshot: buildIssuerSnapshot(company),
          ...customer,
          partnerId: partner?.id ?? null,
          subtotal: sum.subtotal,
          discountAmount: sum.discountAmount,
          vatMode: sum.vatMode,
          vatRate: sum.vatRate,
          vatBase: sum.vatBase,
          vatAmount: sum.vatAmount,
          grandTotal: sum.grandTotal,
          netPayable: sum.netPayable,
          paidAmount: bill.credit ? 0 : sum.grandTotal,
          paymentMethod: bill.credit ? 'credit' : method,
          paymentRef: String(body?.payment?.reference ?? '').trim().slice(0, 120) || null,
          paidAt: bill.credit ? null : now,
          notes: company.paymentNote ?? null,
          internalNotes: note,
          businessLine: 'shop',
          stockPosted: true,
          createdById: session.sub,
          items: {
            create: sum.lines.map((l) => ({
              sortOrder: l.sortOrder,
              itemId: l.itemId,
              name: l.name,
              description: l.description,
              quantity: l.quantity,
              unitLabel: l.unitLabel,
              unitPrice: l.unitPrice,
              discountAmount: l.discountAmount,
              lineTotal: l.lineTotal,
              isVatExempt: l.isVatExempt,
              unitCostAtSale: l.unitCostAtSale,
            })),
          },
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });

      if (!bill.credit) {
        await tx.salesPayment.create({
          data: { companyId, documentId: saved.id, kind: 'full', amount: sum.grandTotal, method, reference: saved.paymentRef, paidAt: now, recordedById: session.sub },
        });
      }

      // ตัดสต็อก — รวมจำนวนต่อสินค้าก่อน (ยิงสินค้าเดียวกันหลายบรรทัด)
      const perItem = new Map();
      for (const l of sum.lines) {
        const it = byId.get(l.itemId);
        if (!it.tracksStock) continue;
        perItem.set(it.id, round2((perItem.get(it.id) ?? 0) + l.quantity));
      }
      for (const [itemId, qty] of perItem) {
        const it = byId.get(itemId);
        await tx.stockMovement.create({
          data: {
            companyId,
            itemId,
            movement: 'issue',
            quantity: qty,
            unitCostAtMove: it.unitCost,
            reference: saved.docNumber,
            note: `ขาย ${customer.customerName}`.slice(0, 500),
            createdById: session.sub,
            sourceDocType: 'sales_document',
            sourceDocId: saved.id,
          },
        });
        await tx.inventoryItem.update({ where: { id: itemId }, data: { quantity: { decrement: qty } } });
      }

      // ราคาล่าสุดต่อลูกค้า — ครั้งหน้าขายลูกค้ารายนี้จะเสนอราคานี้
      if (partner) {
        for (const l of sum.lines) {
          await tx.partnerLastPrice.upsert({
            where: { partnerId_itemId: { partnerId: partner.id, itemId: l.itemId } },
            update: { lastPrice: l.unitPrice, lastDate: now, sourceRef: saved.docNumber },
            create: { companyId, partnerId: partner.id, itemId: l.itemId, lastPrice: l.unitPrice, lastDate: now, sourceRef: saved.docNumber },
          });
        }
      }
      return saved;
    });

    await writeAudit({
      session,
      action: 'pos.sale',
      entityType: 'sales_document',
      entityId: doc.id,
      after: { docNumber: doc.docNumber, grandTotal: sum.grandTotal, lines: lines.length },
      companyId,
      request,
    });

    return created({ doc, received, change });
  } catch (err) {
    return routeError('[api/pos/sales POST]', err);
  }
}
