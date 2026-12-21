/**
 * GET  /api/purchases?status=unpaid|all&q=&page= — เอกสารรับสินค้า
 * POST /api/purchases — บันทึกรับสินค้าจากผู้จำหน่าย
 *
 * body: {
 *   supplierId, supplierInvoiceNo?, supplierInvoiceDate?, issueDate?,
 *   paymentTerm: 'cash'|'credit', creditDays?, dueDate? (YYYY-MM-DD ทับค่าที่คิดจากเครดิต),
 *   payToAccount? (บัญชีที่ต้องโอนจ่าย), vatMode: 'inclusive'|'exclusive'|'none',
 *   discountAmount?, note?, payment?: { method, reference },
 *   lines: [{ itemId, quantity, unitPrice, discountAmount? }]
 * }
 *
 * ในทรานแซกชันเดียว: ออกเลข GR → บันทึกเอกสาร → สต็อกเข้า + คิดต้นทุนเฉลี่ยใหม่
 * → (ซื้อเงินสด) บันทึกจ่ายเงิน
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { round2 } from '@/lib/tax';
import { PRODUCT_TYPE } from '@/lib/shop';
import { postStock } from '@/lib/stock-ledger';
import { summarisePurchase, nextPurchaseNumber, PURCHASE_PAY_METHODS } from '@/lib/goods-receipt';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, readJson, routeError, isUuid } from '@/lib/json';

const PAGE_SIZE = 50;
const dateOnly = (v) => {
  const s = String(v ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00.000Z`) : null;
};
const todayTh = () => new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date())}T00:00:00.000Z`);

export async function GET(request) {
  const { session, response } = await authorize(request, 'receiving.view');
  if (response) return response;
  const { searchParams } = new URL(request.url);
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const q = searchParams.get('q')?.trim();
  const where = {
    companyId: session.companyId,
    ...(searchParams.get('status') === 'unpaid' ? { status: { in: ['received', 'partial'] } } : {}),
    ...(q ? { OR: [{ docNumber: { contains: q, mode: 'insensitive' } }, { supplierName: { contains: q, mode: 'insensitive' } }, { supplierInvoiceNo: { contains: q, mode: 'insensitive' } }] } : {}),
  };
  try {
    const [docs, total] = await Promise.all([
      prisma.purchaseDocument.findMany({ where, orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
      prisma.purchaseDocument.count({ where }),
    ]);
    return ok({ docs, total, page, pageSize: PAGE_SIZE });
  } catch (err) {
    return routeError('[api/purchases GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'receiving.manage');
  if (response) return response;
  const body = await readJson(request);
  if (!isUuid(body?.supplierId)) return badRequest('เลือกผู้จำหน่ายก่อน');
  const raw = Array.isArray(body?.lines) ? body.lines : [];
  if (!raw.length) return badRequest('ยังไม่มีสินค้าในใบรับ');

  const lines = [];
  for (const [i, l] of raw.entries()) {
    const quantity = Number(l?.quantity);
    const unitPrice = Number(l?.unitPrice);
    const discountAmount = Number(l?.discountAmount ?? 0);
    if (!isUuid(l?.itemId)) return badRequest(`รายการที่ ${i + 1}: ไม่ได้ระบุสินค้า`);
    if (!(quantity > 0)) return badRequest(`รายการที่ ${i + 1}: จำนวนต้องมากกว่า 0`);
    if (!(unitPrice >= 0)) return badRequest(`รายการที่ ${i + 1}: ราคาไม่ถูกต้อง`);
    if (!(discountAmount >= 0) || discountAmount > quantity * unitPrice) return badRequest(`รายการที่ ${i + 1}: ส่วนลดไม่ถูกต้อง`);
    lines.push({ itemId: l.itemId, quantity: round2(quantity), unitPrice: round2(unitPrice), discountAmount: round2(discountAmount), prItemId: isUuid(l?.prItemId) ? l.prItemId : null });
  }
  const paymentTerm = body?.paymentTerm === 'cash' ? 'cash' : 'credit';
  const vatMode = ['inclusive', 'exclusive', 'none'].includes(body?.vatMode) ? body.vatMode : 'none';
  const companyId = session.companyId;

  try {
    const [company, supplier, items] = await Promise.all([
      prisma.company.findUnique({ where: { id: companyId } }),
      prisma.partner.findFirst({ where: { id: body.supplierId, companyId } }),
      prisma.inventoryItem.findMany({
        where: { companyId, id: { in: [...new Set(lines.map((l) => l.itemId))] }, itemType: PRODUCT_TYPE },
        select: { id: true, sku: true, name: true, unit: true },
      }),
    ]);
    if (!supplier) return badRequest('ไม่พบผู้จำหน่ายที่เลือก');
    const byId = new Map(items.map((i) => [i.id, i]));
    if (lines.some((l) => !byId.has(l.itemId))) return badRequest('มีสินค้าที่ไม่พบในระบบ');

    const vatRate = vatMode === 'none' ? 0 : Number(company.vatRate ?? 7);
    const sum = summarisePurchase(
      { items: lines, discountAmount: Number(body?.discountAmount ?? 0) || 0, vatMode, vatRate },
      { vatRecoverable: Boolean(company.vatRegistered) }
    );
    const issueDate = dateOnly(body?.issueDate) ?? todayTh();
    const creditDays = Number.isInteger(Number(body?.creditDays)) ? Number(body.creditDays) : supplier.creditDays ?? 30;
    // วันครบกำหนดที่กรอกตามบิลผู้จำหน่าย ชนะค่าที่คิดจากเครดิต — ต้องไม่ก่อนวันรับของ
    const explicitDue = paymentTerm === 'credit' ? dateOnly(body?.dueDate) : null;
    if (explicitDue && explicitDue < issueDate) return badRequest('วันครบกำหนดชำระต้องไม่ก่อนวันที่รับของ');
    const payToAccount = String(body?.payToAccount ?? '').trim().slice(0, 200) || null;
    const method = PURCHASE_PAY_METHODS[body?.payment?.method] ? body.payment.method : 'transfer';

    const doc = await prisma.$transaction(async (tx) => {
      const docNumber = await nextPurchaseNumber(tx, companyId);
      const saved = await tx.purchaseDocument.create({
        data: {
          companyId,
          supplierId: supplier.id,
          docNumber,
          status: paymentTerm === 'cash' ? 'paid' : 'received',
          paymentTerm,
          issueDate,
          dueDate: paymentTerm === 'credit' ? (explicitDue ?? new Date(issueDate.getTime() + creditDays * 86_400_000)) : null,
          payToAccount,
          supplierName: supplier.name,
          supplierTaxId: supplier.taxId,
          supplierBranch: supplier.taxBranch,
          supplierInvoiceNo: String(body?.supplierInvoiceNo ?? '').trim().slice(0, 60) || null,
          supplierInvoiceDate: dateOnly(body?.supplierInvoiceDate),
          subtotal: sum.subtotal,
          discountAmount: sum.discountAmount,
          vatMode,
          vatRate,
          vatBase: sum.vatBase,
          vatAmount: sum.vatAmount,
          grandTotal: sum.grandTotal,
          paidAmount: paymentTerm === 'cash' ? sum.grandTotal : 0,
          stockPosted: true,
          note: String(body?.note ?? '').trim().slice(0, 2000) || null,
          createdById: session.sub,
          items: {
            create: sum.lines.map((l, i) => ({
              sortOrder: i,
              itemId: l.itemId,
              name: byId.get(l.itemId).name,
              quantity: l.quantity,
              unitLabel: String(byId.get(l.itemId).unit || 'ชิ้น').slice(0, 32),
              unitPrice: l.unitPrice,
              discountAmount: l.discountAmount,
              lineTotal: l.lineTotal,
              unitCost: l.unitCost,
            })),
          },
        },
      });
      if (paymentTerm === 'cash') {
        await tx.purchasePayment.create({
          data: { companyId, documentId: saved.id, amount: sum.grandTotal, method, reference: String(body?.payment?.reference ?? '').trim().slice(0, 120) || null, paidAt: new Date(), recordedById: session.sub },
        });
      }
      await postStock(tx, {
        companyId,
        sourceDocType: 'purchase_document',
        sourceDocId: saved.id,
        reference: saved.docNumber,
        note: `รับจาก ${supplier.name}${saved.supplierInvoiceNo ? ` (บิล ${saved.supplierInvoiceNo})` : ''}`.slice(0, 500),
        createdById: session.sub,
        averageCost: true,
        lines: sum.lines.map((l) => ({ itemId: l.itemId, delta: l.quantity, unitCost: l.unitCost, movement: 'receive' })),
      });
      // สินค้าใหม่จากใบขอซื้อที่เพิ่งได้รหัส — ผูกกลับไปที่รายการในใบขอซื้อ (เฉพาะที่ยังไม่ผูก)
      // เปิดใบขอซื้อทีหลังจะเห็นรหัสสินค้า และสร้างใบรับรอบถัดไปไม่ต้องทำซ้ำ
      if (isUuid(body?.fromPrId)) {
        for (const l of lines) {
          if (!l.prItemId) continue;
          await tx.purchaseRequestItem.updateMany({
            where: { id: l.prItemId, requestId: body.fromPrId, inventoryItemId: null, request: { companyId } },
            data: { inventoryItemId: l.itemId },
          });
        }
      }
      return saved;
    });

    await writeAudit({ session, action: 'purchase.receive', entityType: 'purchase_document', entityId: doc.id, after: { docNumber: doc.docNumber, total: sum.grandTotal, supplier: supplier.name }, companyId, request });
    return created({ doc });
  } catch (err) {
    return routeError('[api/purchases POST]', err);
  }
}
