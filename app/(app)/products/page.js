import { prisma } from '@/lib/db';
import { getSession, companyScope } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { PRODUCT_TYPE, PAGE_SIZE, productSearchWhere, productForViewer, canSeeCost } from '@/lib/shop';
import { PageHeader, Stat } from '@/components/ui';
import ProductBrowser from './ProductBrowser';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'สินค้า / บาร์โค้ด' };

export default async function ProductsPage({ searchParams }) {
  const session = await getSession();
  const params = await searchParams;
  const q = typeof params.q === 'string' ? params.q : '';
  const groupId = typeof params.group === 'string' ? params.group : '';
  const page = Math.max(1, Number(params.page) || 1);

  const scope = companyScope(session, 'product.view');
  const base = { ...scope, itemType: PRODUCT_TYPE, isActive: true };
  const where = {
    ...base,
    ...productSearchWhere(q),
    ...(groupId ? { group: { OR: [{ id: groupId }, { parentId: groupId }] } } : {}),
  };

  const [items, total, allCount, noPrice, groups, lastSync] = await Promise.all([
    prisma.inventoryItem.findMany({
      where,
      include: {
        group: { select: { id: true, name: true, parent: { select: { name: true } } } },
        barcodes: { select: { barcode: true }, take: 3 },
      },
      orderBy: { sku: 'asc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.inventoryItem.count({ where }),
    prisma.inventoryItem.count({ where: base }),
    prisma.inventoryItem.count({ where: { ...base, OR: [{ salePrice: null }, { salePrice: 0 }] } }),
    // กลุ่มแม่ (ผู้จำหน่าย/แบรนด์) พร้อมกลุ่มย่อย สำหรับตัวกรองและฟอร์มแก้ไข
    prisma.itemGroup.findMany({
      where: { ...scope, parentId: null },
      select: { id: true, name: true, codePrefix: true, children: { select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } } },
      orderBy: { name: 'asc' },
    }),
    prisma.externalSystem.findFirst({
      where: { ...scope, slug: 'promaxx' },
      select: { lastSyncAt: true, lastSyncStatus: true },
    }),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="สินค้า / บาร์โค้ด"
        description="ยิงบาร์โค้ดหรือพิมพ์ชื่อ/รหัสเพื่อค้นสินค้า — ข้อมูลซิงค์จาก ProMaxx"
      />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-3">
        <Stat label="สินค้าที่ขายได้" value={allCount.toLocaleString('th-TH')} icon="Package" />
        <Stat
          label="ยังไม่ตั้งราคาขาย"
          value={noPrice.toLocaleString('th-TH')}
          sub="กรอกราคาตอนขาย"
          icon="TriangleAlert"
          tone={noPrice > 0 ? 'warn' : 'ok'}
        />
        <Stat
          label="ซิงค์ ProMaxx ล่าสุด"
          value={lastSync?.lastSyncAt ? new Date(lastSync.lastSyncAt).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }) : 'ยังไม่เคย'}
          sub={lastSync?.lastSyncStatus === 'failed' ? 'รอบล่าสุดล้มเหลว' : undefined}
          icon="RefreshCw"
          tone={lastSync?.lastSyncStatus === 'failed' ? 'danger' : 'brand'}
        />
      </div>

      <ProductBrowser
        items={serialise(items.map((i) => productForViewer(i, session)))}
        total={total}
        page={page}
        pageSize={PAGE_SIZE}
        q={q}
        groupId={groupId}
        groups={serialise(groups)}
        canManage={can(session, 'product.manage')}
        showCost={canSeeCost(session)}
      />
    </div>
  );
}
