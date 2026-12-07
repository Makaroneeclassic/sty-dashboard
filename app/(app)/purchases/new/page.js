import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { isUuid } from '@/lib/json';
import { PageHeader } from '@/components/ui';
import ReceiveForm from './ReceiveForm';

export const metadata = { title: 'รับสินค้า' };

/**
 * ?fromPr=<id> — เปิดจากปุ่ม "สร้างใบรับสินค้า" ในใบขอซื้อ: เติมรายการที่ผูกสินค้าในคลังไว้แล้ว
 * จำนวนและราคาประเมินตามใบขอซื้อ (แก้ให้ตรงบิลจริงก่อนบันทึก) — สต็อกเพิ่มเมื่อบันทึกใบรับสินค้านี้
 * ทางเดียว ใบขอซื้อเองไม่ตัด/เพิ่มสต็อก จึงไม่มีทางนับซ้ำ
 */
export default async function NewPurchasePage({ searchParams }) {
  const session = await getSession();
  const { fromPr } = await searchParams;
  const company = await prisma.company.findUnique({ where: { id: session.companyId }, select: { vatRegistered: true, vatRate: true } });

  let prefill = null;
  if (isUuid(fromPr ?? '')) {
    const pr = await prisma.purchaseRequest.findFirst({
      where: { id: fromPr, companyId: session.companyId, deletedAt: null },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    const ids = (pr?.items ?? []).map((i) => i.inventoryItemId).filter(Boolean);
    if (pr && ids.length) {
      const stock = new Map(
        (await prisma.inventoryItem.findMany({ where: { id: { in: ids }, companyId: session.companyId }, select: { id: true, sku: true, name: true, unit: true } })).map((s) => [s.id, s])
      );
      prefill = {
        prNumber: pr.prNumber,
        note: [`อ้างอิงใบขอซื้อ ${pr.prNumber}`, pr.suggestedSupplier ? `ผู้ขายที่แนะนำ: ${pr.suggestedSupplier}` : null].filter(Boolean).join(' · '),
        lines: pr.items
          .filter((i) => stock.has(i.inventoryItemId))
          .map((i) => {
            const s = stock.get(i.inventoryItemId);
            return { itemId: s.id, sku: s.sku, name: s.name, unit: s.unit, quantity: Number(i.quantity), unitPrice: Number(i.unitPrice) };
          }),
      };
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="รับสินค้าจากผู้จำหน่าย"
        description={
          prefill
            ? `เติมรายการจากใบขอซื้อ ${prefill.prNumber} แล้ว — ตรวจจำนวนและราคาให้ตรงบิลผู้จำหน่าย เลือกผู้จำหน่าย แล้วบันทึก`
            : 'ยิงบาร์โค้ดหรือค้นสินค้าตามบิลผู้จำหน่าย — บันทึกแล้วสต็อกเข้าและต้นทุนเฉลี่ยคิดใหม่ทันที'
        }
      />
      <ReceiveForm vatRegistered={Boolean(company?.vatRegistered)} vatRate={Number(company?.vatRate ?? 7)} prefill={prefill} />
    </div>
  );
}
