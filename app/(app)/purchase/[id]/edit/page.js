import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import { listBusinessLines } from '@/lib/business/registry';
import { resolveRequesterId } from '@/lib/purchase-input';
import PurchaseCreate from '../../PurchaseCreate';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'แก้ไขร่างใบขอซื้อ' };

const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

/**
 * แก้ร่างใบขอซื้อ — เฉพาะผู้ขอที่สร้างใบ และเฉพาะตอนยังเป็นร่าง
 * ใช้ฟอร์มตัวเดียวกับหน้าสร้างใหม่ (PurchaseCreate mode="edit") ช่องและกติกาจึงตรงกัน
 */
export default async function PurchaseEditPage({ params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const session = await getSession();

  const row = await prisma.purchaseRequest.findUnique({
    where: { id },
    include: {
      company: { select: { id: true, code: true, name: true, colorHex: true, vatRegistered: true, vatRate: true } },
      items: { orderBy: { sortOrder: 'asc' } },
    },
  });
  if (!row || row.deletedAt) notFound();

  const me = await resolveRequesterId(session);
  // ร่างของคนอื่นทำเหมือนไม่มีอยู่ (ตรงกับหน้ารายละเอียดและ API)
  if (me !== row.requesterId) notFound();
  // ส่งขออนุมัติไปแล้ว — แก้ไม่ได้ พากลับไปหน้าใบ
  if (row.status !== 'draft') redirect(`/purchase/${id}`);

  // รหัสสินค้าและยอดคงเหลือของรายการที่ผูกคลังไว้ — โชว์ป้ายเหมือนตอนเลือกจากคลังครั้งแรก
  const linkedIds = row.items.map((i) => i.inventoryItemId).filter(Boolean);
  const stock = new Map(
    linkedIds.length
      ? (
          await prisma.inventoryItem.findMany({
            where: { id: { in: linkedIds } },
            select: { id: true, sku: true, quantity: true },
          })
        ).map((s) => [s.id, s])
      : []
  );

  const costLines = (await listBusinessLines().catch(() => [])).map((l) => l.slug);

  const initial = {
    id: row.id,
    prNumber: row.prNumber,
    form: {
      companyId: row.companyId,
      title: row.title,
      category: row.category ?? '',
      justification: row.justification ?? '',
      priority: row.priority ?? 'normal',
      neededBy: iso(row.neededBy),
      paymentDueDate: iso(row.paymentDueDate),
      suggestedSupplier: row.suggestedSupplier ?? '',
      note: row.note ?? '',
      businessLine: row.businessLine ?? '',
      vatMode: row.vatMode ?? null,
    },
    items: row.items.map((i) => ({
      name: i.name,
      spec: i.spec ?? '',
      quantity: String(Number(i.quantity)),
      unitLabel: i.unitLabel,
      unitPrice: String(Number(i.unitPrice)),
      note: i.note ?? '',
      inventoryItemId: i.inventoryItemId,
      sku: stock.get(i.inventoryItemId)?.sku ?? null,
      onHand: stock.has(i.inventoryItemId) ? Number(stock.get(i.inventoryItemId).quantity) : null,
    })),
  };

  return (
    <div className="max-w-5xl">
      <Link
        href={`/purchase/${id}`}
        className="inline-flex items-center gap-1.5 text-sm text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-4"
      >
        <ArrowLeft size={15} /> กลับไปหน้าใบ {row.prNumber}
      </Link>
      <PurchaseCreate
        mode="edit"
        initial={serialise(initial)}
        companies={serialise([row.company])}
        costLines={costLines}
        canApprove={can(session, 'purchase.approve')}
      />
    </div>
  );
}
