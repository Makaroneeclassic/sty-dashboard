import Link from 'next/link';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { scopeFor } from '@/lib/accounting';
import { serialise } from '@/lib/json';
import { executiveSignatureGate } from '@/lib/sales-approval';
import { parseAccountingRange, BILLING_DOC_TYPES } from '@/lib/accounting-shared';
import DocumentView from '@/components/DocumentView';
import PrintButton from '@/components/PrintButton';
import { EmptyState } from '@/components/ui';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'พิมพ์เอกสารขายทั้งชุด' };

/** ต่อครั้ง — หน้าเดียวที่มีเอกสาร A4 หลายร้อยแผ่นทำให้เบราว์เซอร์ค้างตอนสั่งพิมพ์ */
const MAX_DOCS = 300;

/**
 * เอกสารขายทั้งช่วงในหน้าเดียว แผ่นละใบ — สั่งพิมพ์ครั้งเดียวได้ PDF ทั้งชุด
 *
 * ใช้ DocumentView ตัวเดียวกับหน้าพิมพ์ทีละใบ เอกสารในชุดจึงหน้าตาตรงกับต้นฉบับเป๊ะ
 * (PDF ทำผ่าน "บันทึกเป็น PDF" ของเบราว์เซอร์ ด้วยเหตุผลเดียวกับหน้าพิมพ์เดิม —
 * ฟอนต์ไทยถูกต้องกว่าการเรนเดอร์ฝั่งเซิร์ฟเวอร์)
 *
 * ใบใหญ่ที่ผู้บริหารยังไม่เซ็นไม่ถูกพิมพ์ — กติกาเดียวกับหน้าพิมพ์ทีละใบ แต่บอกเลขที่
 * ไว้ด้านบน ผู้ตรวจจะได้รู้ว่าชุดนี้ขาดใบไหน ไม่ใช่เข้าใจว่าครบ
 */
export default async function AccountingPrintPage({ searchParams }) {
  const sp = await searchParams;
  const session = await getSession();

  if (!can(session, 'accounting.view') || !can(session, 'sales.view')) {
    return <EmptyState icon="Lock" title="ไม่มีสิทธิ์ดูเอกสารขาย" />;
  }

  const range = parseAccountingRange(sp ?? {});
  const where = {
    // ขอบเขตเดียวกับห้องผู้ตรวจบัญชี — ห้องระดับทุกบริษัทพิมพ์ได้ทุกบริษัท (ดู scopeFor)
    ...(await scopeFor(session, 'sales.view')),
    deletedAt: null,
    docType: { in: BILLING_DOC_TYPES },
    status: { not: 'draft' },
    issueDate: {
      gte: new Date(`${range.from}T00:00:00.000Z`),
      lte: new Date(`${range.to}T00:00:00.000Z`),
    },
  };

  const [total, docs] = await Promise.all([
    prisma.salesDocument.count({ where }),
    prisma.salesDocument.findMany({
      where,
      include: { items: { orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ issueDate: 'asc' }, { docNumber: 'asc' }],
      take: MAX_DOCS,
    }),
  ]);

  const printable = [];
  const blocked = [];
  for (const doc of docs) {
    if (executiveSignatureGate(doc, 'พิมพ์').ok) printable.push(doc);
    else blocked.push(doc);
  }

  return (
    <div className="-m-4 sm:-m-6">
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[var(--color-surface)] border-b border-[var(--color-line)]">
        <div className="text-sm">
          <p className="font-semibold">
            เอกสารขาย {range.from} ถึง {range.to} · {printable.length} ใบ
          </p>
          <p className="text-xs text-[var(--color-ink-muted)]">
            เลือก “บันทึกเป็น PDF” ในหน้าต่างพิมพ์เพื่อได้ไฟล์เดียวทั้งชุด · ตั้งกระดาษ A4 และปิด “หัวกระดาษและท้ายกระดาษ”
          </p>
          {total > MAX_DOCS ? (
            <p className="text-xs text-[var(--color-warn)]">
              ช่วงนี้มี {total} ใบ แสดง {MAX_DOCS} ใบแรก — แบ่งช่วงวันที่ให้สั้นลงเพื่อพิมพ์ส่วนที่เหลือ
            </p>
          ) : null}
          {blocked.length ? (
            <p className="text-xs text-[var(--color-warn)]">
              ไม่รวม {blocked.length} ใบที่รอผู้บริหารเซ็น: {blocked.map((d) => d.docNumber).join(', ')}
            </p>
          ) : null}
        </div>
        <span className="flex gap-2">
          <Link href={`/accounting?${new URLSearchParams(sp ?? {}).toString()}`} className="btn btn-ghost btn-sm">
            กลับ
          </Link>
          {printable.length ? <PrintButton className="btn btn-primary btn-sm" /> : null}
        </span>
      </div>

      {printable.length === 0 ? (
        <div className="p-6">
          <EmptyState icon="FileText" title="ไม่มีเอกสารขายที่พิมพ์ได้ในช่วงนี้" />
        </div>
      ) : (
        printable.map((doc) => (
          <div key={doc.id} className="doc-stage accounting-print-sheet">
            <DocumentView
              doc={serialise({ ...doc, issuer: doc.issuerSnapshot })}
              signature={
                doc.acceptedSignature
                  ? { customer: doc.acceptedSignature, customerName: doc.acceptedByName, customerDate: doc.acceptedAt }
                  : undefined
              }
            />
          </div>
        ))
      )}
    </div>
  );
}
