import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, TriangleAlert } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession, crossCompany } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import { PageHeader } from '@/components/ui';
import { editability } from '@/lib/sales-edit';
import SalesForm from '../../new/SalesForm';
import { listBankAccounts } from '@/lib/company-banks';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'แก้ไขเอกสารขาย' };

/**
 * แก้ไขใบเสนอราคา — ใช้ฟอร์มตัวเดียวกับตอนออกเอกสาร
 *
 * กติกาว่าใบไหนแก้ได้อยู่ที่ editability() ใน lib/sales-edit.js ตัวเดียวกับที่ API
 * ใช้ตรวจซ้ำ — หน้านี้จึงไม่มีทางเปิดฟอร์มให้แก้ใบที่เซิร์ฟเวอร์จะปฏิเสธทีหลัง
 */
export default async function EditSalesDocPage({ params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const session = await getSession();

  const doc = await prisma.salesDocument.findUnique({
    where: { id },
    include: {
      items: { orderBy: { sortOrder: 'asc' }, include: { item: { select: { sku: true } } } },
      convertedTo: { select: { id: true } },
    },
  });
  if (!doc || doc.deletedAt) notFound();

  // เปิดใบของบริษัทอื่นได้ตามขอบเขตของสิทธิ์ "แก้เอกสารขาย" ไม่ใช่ตามตำแหน่ง
  if (!crossCompany(session, 'sales.edit') && doc.companyId !== session.companyId) notFound();

  const gate = editability(doc, {
    edit: can(session, 'sales.edit'),
    issue: can(session, 'sales.issue'),
  });

  if (!gate.ok) {
    return (
      <div className="max-w-2xl">
        <Link
          href={`/sales/${doc.id}`}
          className="inline-flex items-center gap-1.5 text-sm text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-4"
        >
          <ArrowLeft size={15} /> กลับไปหน้าเอกสาร
        </Link>
        <div className="card">
          <div className="card-body flex gap-3">
            <TriangleAlert size={18} className="shrink-0 mt-0.5 text-[var(--color-warn)]" />
            <div>
              <p className="font-semibold">แก้ไขเอกสารนี้ไม่ได้</p>
              <p className="text-sm text-[var(--color-ink-soft)] mt-1">{gate.reason}</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const companies = await prisma.company.findMany({
    where: crossCompany(session, 'sales.create') ? { isActive: true } : { id: session.companyId },
    orderBy: { code: 'asc' },
  });

  return (
    <div className="max-w-6xl">
      <Link
        href={`/sales/${doc.id}`}
        className="inline-flex items-center gap-1.5 text-sm text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-4"
      >
        <ArrowLeft size={15} /> กลับไปหน้าเอกสาร
      </Link>
      <PageHeader
        title={`แก้ไข ${doc.docNumber}`}
        description={
          gate.committed
            ? 'ใบนี้ลูกค้ายืนยันแล้ว การแก้ไขต้องระบุเหตุผล และจะถูกบันทึกไว้ในประวัติการเปลี่ยนแปลง'
            : 'แก้ไขได้ทุกช่อง ยกเว้นบริษัทผู้ออกและชนิดเอกสารซึ่งผูกกับเลขที่เอกสารไปแล้ว'
        }
      />
      <SalesForm
        companies={serialise(await withBankAccounts(companies))}
        defaultCompanyId={doc.companyId}
        defaultType={doc.docType}
        initialDoc={serialise(doc)}
        needsReason={gate.needsReason}
      />
    </div>
  );
}

/** แนบบัญชีรับโอนที่ใช้งานอยู่ของแต่ละบริษัท — ให้ฟอร์มเลือกได้ว่าใบนี้ให้โอนเข้าบัญชีไหน */
async function withBankAccounts(companies) {
  return Promise.all(
    companies.map(async (c) => ({
      ...c,
      bankAccounts: (await listBankAccounts(c.id)).filter((a) => a.isActive),
    }))
  );
}
