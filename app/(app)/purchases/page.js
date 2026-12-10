import Link from 'next/link';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { formatBaht } from '@/lib/thai';
import { PageHeader, Stat } from '@/components/ui';
import PurchaseList from './PurchaseList';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'รับสินค้า / เจ้าหนี้' };

const PAGE_SIZE = 50;

export default async function PurchasesPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  const tab = sp.tab === 'unpaid' ? 'unpaid' : 'all';
  const q = typeof sp.q === 'string' ? sp.q.trim() : '';
  const page = Math.max(1, Number(sp.page) || 1);
  const companyId = session.companyId;
  const today = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date())}T00:00:00.000Z`);

  const where = {
    companyId,
    ...(tab === 'unpaid' ? { status: { in: ['received', 'partial'] } } : {}),
    ...(q ? { OR: [{ docNumber: { contains: q, mode: 'insensitive' } }, { supplierName: { contains: q, mode: 'insensitive' } }, { supplierInvoiceNo: { contains: q, mode: 'insensitive' } }] } : {}),
  };
  const unpaidWhere = { companyId, status: { in: ['received', 'partial'] } };

  const [docs, total, unpaid, overdue] = await Promise.all([
    prisma.purchaseDocument.findMany({
      where,
      // นับไฟล์บิลที่แนบ — ใบที่ยังไม่มีบิลติดป้ายให้ตามเก็บ
      include: { _count: { select: { attachments: true } } },
      orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.purchaseDocument.count({ where }),
    prisma.purchaseDocument.aggregate({ where: unpaidWhere, _sum: { grandTotal: true, paidAmount: true }, _count: { _all: true } }),
    prisma.purchaseDocument.aggregate({ where: { ...unpaidWhere, dueDate: { lt: today } }, _sum: { grandTotal: true, paidAmount: true }, _count: { _all: true } }),
  ]);
  const owe = (a) => Number(a._sum.grandTotal ?? 0) - Number(a._sum.paidAmount ?? 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title="รับสินค้า / เจ้าหนี้"
        description="บันทึกรับของจากผู้จำหน่าย สต็อกเข้าและคิดต้นทุนเฉลี่ยให้อัตโนมัติ พร้อมติดตามยอดค้างจ่าย"
        actions={
          can(session, 'receiving.manage') ? (
            <Link href="/purchases/new" className="btn btn-primary btn-sm">
              + รับสินค้า
            </Link>
          ) : null
        }
      />
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-3">
        <Stat label="ค้างจ่ายผู้จำหน่าย" value={formatBaht(owe(unpaid), { decimals: 0 })} sub={`${unpaid._count._all} ใบ`} icon="Wallet" tone="warn" />
        <Stat label="เลยกำหนดจ่าย" value={formatBaht(owe(overdue), { decimals: 0 })} sub={`${overdue._count._all} ใบ`} icon="TriangleAlert" tone={overdue._count._all ? 'danger' : 'ok'} />
      </div>
      <PurchaseList docs={serialise(docs)} total={total} page={page} pageSize={PAGE_SIZE} tab={tab} q={q} today={today.toISOString()} />
    </div>
  );
}
