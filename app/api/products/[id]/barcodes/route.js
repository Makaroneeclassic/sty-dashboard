/**
 * POST   /api/products/:id/barcodes           — เพิ่มบาร์โค้ดให้สินค้า { barcode, unitLabel?, qtyPerScan? }
 * DELETE /api/products/:id/barcodes?id=<uuid> — เอาบาร์โค้ดออก
 *
 * บาร์โค้ดหนึ่งชี้สินค้าได้ตัวเดียวในบริษัท (unique) — ยิงแล้วต้องได้คำตอบเดียว
 * สินค้าหนึ่งตัวมีได้หลายบาร์โค้ด เช่น บาร์โค้ดของผู้ผลิต + รหัสที่ร้านพิมพ์ติดเอง
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { PRODUCT_TYPE, normaliseBarcode } from '@/lib/shop';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, notFound, forbidden, conflict, readJson, routeError, isUuid } from '@/lib/json';

async function loadItem(session, id) {
  if (!isUuid(id)) return { error: notFound('ไม่พบสินค้านี้') };
  const item = await prisma.inventoryItem.findFirst({ where: { id, itemType: PRODUCT_TYPE } });
  if (!item) return { error: notFound('ไม่พบสินค้านี้') };
  if (!ownsCompany(session, item.companyId, 'product.manage')) return { error: forbidden() };
  return { item };
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'product.manage');
  if (response) return response;
  const { id } = await params;
  const body = await readJson(request);

  const barcode = normaliseBarcode(body?.barcode);
  if (!barcode) return badRequest('กรุณายิงหรือกรอกบาร์โค้ด');
  if (barcode.length > 64) return badRequest('บาร์โค้ดยาวเกิน 64 ตัวอักษร');
  const qtyPerScan = body?.qtyPerScan == null || body.qtyPerScan === '' ? 1 : Number(body.qtyPerScan);
  if (!Number.isFinite(qtyPerScan) || qtyPerScan <= 0) return badRequest('จำนวนต่อการยิงต้องมากกว่า 0');

  try {
    const { item, error } = await loadItem(session, id);
    if (error) return error;

    const taken = await prisma.itemBarcode.findUnique({
      where: { companyId_barcode: { companyId: item.companyId, barcode } },
      include: { item: { select: { sku: true, name: true } } },
    });
    if (taken) {
      return conflict(
        taken.itemId === item.id
          ? 'สินค้านี้มีบาร์โค้ดนี้อยู่แล้ว'
          : `บาร์โค้ดนี้เป็นของสินค้า ${taken.item.sku} ${taken.item.name} อยู่แล้ว`
      );
    }

    const row = await prisma.itemBarcode.create({
      data: {
        companyId: item.companyId,
        itemId: item.id,
        barcode,
        unitLabel: String(body?.unitLabel ?? '').trim().slice(0, 40) || null,
        qtyPerScan,
      },
    });
    await writeAudit({
      session,
      action: 'product.barcode.add',
      entityType: 'inventory_item',
      entityId: item.id,
      after: { barcode },
      companyId: item.companyId,
      request,
    });
    return created({ barcode: row });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('บาร์โค้ดนี้ถูกใช้แล้ว');
    return routeError('[api/products/:id/barcodes POST]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'product.manage');
  if (response) return response;
  const { id } = await params;
  const barcodeId = new URL(request.url).searchParams.get('id');
  if (!isUuid(barcodeId)) return badRequest('ไม่ได้ระบุบาร์โค้ดที่จะเอาออก');

  try {
    const { item, error } = await loadItem(session, id);
    if (error) return error;
    const row = await prisma.itemBarcode.findFirst({ where: { id: barcodeId, itemId: item.id } });
    if (!row) return notFound('ไม่พบบาร์โค้ดนี้');

    await prisma.itemBarcode.delete({ where: { id: row.id } });
    await writeAudit({
      session,
      action: 'product.barcode.remove',
      entityType: 'inventory_item',
      entityId: item.id,
      before: { barcode: row.barcode },
      companyId: item.companyId,
      request,
    });
    return ok({ removed: row.id });
  } catch (err) {
    return routeError('[api/products/:id/barcodes DELETE]', err);
  }
}
