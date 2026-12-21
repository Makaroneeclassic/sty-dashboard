import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { canSeeCost } from '@/lib/shop';
import { isUuid, serialise } from '@/lib/json';
import { isNewPurchaseItem } from '@/lib/purchase';
import { PageHeader } from '@/components/ui';
import ReceiveForm from './ReceiveForm';

export const metadata = { title: 'รับสินค้า' };

/**
 * ?fromPr=<id> — เปิดจากปุ่ม "สร้างใบรับสินค้า" ในใบขอซื้อ: เติมรายการที่ผูกสินค้าในคลังไว้แล้ว
 * และรายการ "สินค้าใหม่" (ยังไม่มีรหัสในระบบ) ที่ต้องสร้างหรือผูกสินค้าก่อนบันทึก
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
    const fresh = (pr?.items ?? []).filter((i) => isNewPurchaseItem(pr.category, i));
    if (pr && (ids.length || fresh.length)) {
      const stock = new Map(
        (await prisma.inventoryItem.findMany({ where: { id: { in: ids }, companyId: session.companyId }, select: { id: true, sku: true, name: true, unit: true } })).map((s) => [s.id, s])
      );
      prefill = {
        prNumber: pr.prNumber,
        note: [`อ้างอิงใบขอซื้อ ${pr.prNumber}`, pr.suggestedSupplier ? `ผู้ขายที่แนะนำ: ${pr.suggestedSupplier}` : null].filter(Boolean).join(' · '),
        prId: pr.id,
        // เรียงตามใบขอซื้อ — สินค้าใหม่ยังไม่มี itemId (ฟอร์มบังคับให้สร้าง/ผูกก่อนบันทึก)
        lines: pr.items
          .filter((i) => stock.has(i.inventoryItemId) || fresh.includes(i))
          .map((i) => {
            const s = stock.get(i.inventoryItemId);
            return s
              ? { prItemId: i.id, itemId: s.id, sku: s.sku, name: s.name, unit: s.unit, quantity: Number(i.quantity), unitPrice: Number(i.unitPrice) }
              : { prItemId: i.id, itemId: null, isNew: true, sku: '', name: i.name, spec: i.spec ?? '', unit: i.unitLabel, quantity: Number(i.quantity), unitPrice: Number(i.unitPrice) };
          }),
        newCount: fresh.length,
      };
    }
  }

  // กลุ่มสินค้าสำหรับกล่องเพิ่มสินค้าใหม่ — โหลดเฉพาะเมื่อมีสินค้าใหม่ให้สร้าง
  const groups = prefill?.newCount
    ? await prisma.itemGroup.findMany({
        where: { companyId: session.companyId, parentId: null },
        select: { id: true, name: true, codePrefix: true, children: { select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } } },
        orderBy: { name: 'asc' },
      })
    : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="รับสินค้าจากผู้จำหน่าย"
        description={
          prefill
            ? `เติมรายการจากใบขอซื้อ ${prefill.prNumber} แล้ว — ${prefill.newCount ? `มีสินค้าใหม่ ${prefill.newCount} รายการ ต้องเพิ่มรหัสสินค้าก่อน · ` : ''}ตรวจจำนวนและราคาให้ตรงบิลผู้จำหน่าย เลือกผู้จำหน่าย แล้วบันทึก`
            : 'ยิงบาร์โค้ดหรือค้นสินค้าตามบิลผู้จำหน่าย — บันทึกแล้วสต็อกเข้าและต้นทุนเฉลี่ยคิดใหม่ทันที'
        }
      />
      <ReceiveForm
        vatRegistered={Boolean(company?.vatRegistered)}
        vatRate={Number(company?.vatRate ?? 7)}
        prefill={prefill}
        canCreateProduct={can(session, 'product.manage')}
        showCost={canSeeCost(session)}
        groups={serialise(groups)}
      />
    </div>
  );
}
