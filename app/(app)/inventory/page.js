import { prisma } from '@/lib/db';
import { getSession, companyScope } from '@/lib/session';
import { can, scopeOf } from '@/lib/rbac';
import { canDeleteRecords } from '@/lib/record-delete';
import { serialise } from '@/lib/json';
import { isLowStock, stockValue } from '@/lib/inventory';
import { resolveCompanyFilter } from '@/lib/company-filter';
import CompanyFilter from '@/components/CompanyFilter';
import ExportButton from '@/components/ExportButton';
import { PageHeader, Stat } from '@/components/ui';
import { formatBaht } from '@/lib/thai';
import InventoryBoard from './InventoryBoard';
import MovementList from './MovementList';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'คลังสินค้า' };

export default async function InventoryPage({ searchParams }) {
  const session = await getSession();
  const canManage = can(session, 'inventory.manage');
  const canDelete = await canDeleteRecords(session);
  const filter = await resolveCompanyFilter(session, 'inventory.view', await searchParams);
  const scope = { ...companyScope(session, 'inventory.view'), ...filter.where };

  const [items, movements] = await Promise.all([
    prisma.inventoryItem.findMany({
      where: { ...scope, isActive: true },
      include: { company: { select: { code: true, colorHex: true } } },
      orderBy: { sku: 'asc' },
    }),
    prisma.stockMovement.findMany({
      where: scope,
      include: { item: { select: { sku: true, name: true, unit: true } } },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
  ]);

  /**
   * บริษัทที่ "บันทึกทรัพย์สินให้ได้" — คนละชุดกับตัวกรองด้านบนซึ่งใช้ inventory.view
   *
   * ดูได้ทุกบริษัทแต่แก้ได้เฉพาะของตัวเองเป็นการตั้งสิทธิ์ที่เกิดขึ้นจริง ถ้าเอา
   * รายชื่อจากสิทธิ์ดูมาใส่ช่องเลือก คนกลุ่มนั้นจะเลือกบริษัทที่บันทึกไม่ได้แล้วโดน
   * เซิร์ฟเวอร์ปฏิเสธตอนกดบันทึก
   */
  const writableCompanies =
    canManage && scopeOf(session, 'inventory.manage') === 'all'
      ? await prisma.company.findMany({
          where: { isActive: true },
          select: { id: true, name: true, code: true },
          orderBy: { code: 'asc' },
        })
      : [];

  const lowStock = items.filter(isLowStock);
  const totalValue = stockValue(items);
  // คอลัมน์บริษัทขึ้นเฉพาะตอนดูรวมทุกบริษัท — เลือกบริษัทเดียวแล้วรู้อยู่แล้วว่าของใคร
  const crossCompany = filter.companies.length > 1 && !filter.companyId;

  return (
    <div className="space-y-5">
      <PageHeader
        title="คลังสินค้า"
        description="อุปกรณ์ วัสดุ และทรัพย์สินของบริษัท พร้อมจุดสั่งซื้อซ้ำ"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <CompanyFilter companies={serialise(filter.companies)} value={filter.companyId} />
            <ExportButton type="inventory" />
          </div>
        }
      />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-3">
        <Stat label="รายการทั้งหมด" value={items.length} icon="Package" />
        <Stat
          label="ต่ำกว่าจุดสั่งซื้อ"
          value={lowStock.length}
          icon="TriangleAlert"
          tone={lowStock.length > 0 ? 'danger' : 'ok'}
        />
        <Stat label="มูลค่ารวม" value={formatBaht(totalValue, { decimals: 0 })} icon="Coins" tone="brand" />
      </div>

      {/* ตารางรายการอยู่ในคอมโพเนนต์นี้ เพราะการกดแถวคือวิธีเลือกรายการที่จะบันทึกของเข้า–ออก */}
      <InventoryBoard
        items={serialise(items)}
        canManage={canManage}
        canDelete={canDelete}
        crossCompany={crossCompany}
        companies={serialise(writableCompanies)}
        // ถ้ากำลังกรองดูบริษัทเดียวอยู่ ให้ฟอร์มตั้งต้นที่บริษัทนั้น — ตรงกับที่กำลังดู
        defaultCompanyId={filter.companyId ?? session.companyId ?? ''}
      />

      <MovementList movements={serialise(movements)} />
    </div>
  );
}
