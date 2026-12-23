import { notFound } from 'next/navigation';
import { autoApproveSmallDocs } from '@/lib/sales-auto-approve';
import { prisma } from '@/lib/db';
import { warrantyQr } from '@/lib/warranty';
import { getSession, crossCompany } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import DocumentView from '@/components/DocumentView';
import { presentForPrint, POS_BUSINESS_LINE } from '@/lib/pos';
import { receivedPaymentsOf } from '@/lib/sales-received';
import PrintButton from '@/components/PrintButton';
import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { executiveSignatureGate } from '@/lib/sales-approval';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'พิมพ์เอกสาร' };

/**
 * หน้าพิมพ์ล้วน — ไม่มีเมนู ไม่มีแถบด้านข้าง
 *
 * "Export เป็น PDF" ทำผ่านกล่องพิมพ์ของเบราว์เซอร์ (เลือกปลายทาง Save as PDF)
 * ซึ่งให้ผลลัพธ์ภาษาไทยถูกต้องกว่าการเรนเดอร์ PDF ฝั่งเซิร์ฟเวอร์ และไม่ต้อง
 * ติดตั้ง headless browser เพิ่มบนเครื่องที่รันระบบ
 */
export default async function PrintSalesDocPage({ params }) {
  const { id } = await params;
  // id ที่ไม่ใช่รูปแบบ uuid แปลว่าไม่มีของชิ้นนี้ — ต้องเป็น 404 ไม่ใช่ 500 จาก PostgreSQL
  if (!isUuid(id)) notFound();
  const session = await getSession();

  // เก็บตกใบยอดไม่เกินวงเงินที่ยังค้างอนุมัติ (ออกก่อนมีกติกา / ลายเซ็นมาทีหลัง)
  await autoApproveSmallDocs({ id }).catch(() => 0);
  const doc = await prisma.salesDocument.findUnique({
    where: { id },
    include: {
      items: { orderBy: { sortOrder: 'asc' } },
      company: { select: { cashReceiptPlain: true, lineOfficialId: true } },
      payments: { orderBy: { paidAt: 'asc' } },
      convertedFrom: { select: { payments: { orderBy: { paidAt: 'asc' } } } },
    },
  });

  if (!doc || doc.deletedAt) notFound();
  // QR หน้ารับประกันบนเอกสาร A4 — เฉพาะบิลขายที่ออกแล้ว (ใบเสนอราคา/ร่าง/ยกเลิกได้ null)
  const warranty = await warrantyQr(doc, { onlyWithPhotos: true }).catch(() => null);
  if (!crossCompany(session, 'sales.view') && doc.companyId !== session.companyId) notFound();
  // พนักงานขายหน้าร้าน (ไม่มีสิทธิ์ดูเอกสารขาย) เปิดได้เฉพาะบิล POS — proxy ปล่อยมาด้วย pos.sell
  const posOnly = !can(session, 'sales.view');
  if (posOnly && doc.businessLine !== POS_BUSINESS_LINE) notFound();

  /**
   * ใบใหญ่ที่ผู้บริหารยังไม่เซ็น — ไม่ให้เอกสารออกจากระบบทางหน้าพิมพ์
   *
   * หน้านี้คือทาง "Save as PDF" ของเบราว์เซอร์ ซึ่งเป็นอีกช่องที่เอกสารถึงมือลูกค้าได้
   * จริง ๆ การกันไว้แต่ลิงก์ ปุ่มยืนยัน และไฟล์ JPG จึงยังไม่พอ
   *
   * ไม่ 404 ทิ้ง — คนที่เปิดมาถึงตรงนี้มีสิทธิ์ดูใบนี้อยู่แล้ว การซ่อนทั้งหน้าจะทำให้
   * เขาไม่รู้ว่าติดอะไร ยังให้ดูเอกสารได้แต่ตัดปุ่มพิมพ์ออกและบอกเหตุผลแทน
   * (มีลายน้ำทับด้วย เผื่อมีคนกด Ctrl+P ของเบราว์เซอร์เอง)
   */
  const gate = executiveSignatureGate(doc, 'พิมพ์หรือบันทึกเป็น PDF');

  return (
    <div className="-m-4 sm:-m-6">
      <div className="no-print flex items-center justify-between gap-3 px-4 py-3 bg-[var(--color-surface)] border-b border-[var(--color-line)]">
        <p className="text-sm">
          <span className="font-semibold tnum">{doc.docNumber}</span>
          <span className="text-[var(--color-ink-muted)]"> · {doc.customerName}</span>
        </p>
        {gate.ok ? <PrintButton className="btn btn-primary btn-sm" /> : null}
      </div>

      {!gate.ok ? (
        <p className="no-print flex items-start gap-2 px-4 py-3 text-sm text-[var(--color-warn)] bg-[var(--color-warn-soft)] border-b border-[var(--color-line)]">
          <TriangleAlert size={16} className="shrink-0 mt-0.5" />
          <span>
            {gate.reason}
            <Link href={`/sales/${doc.id}`} className="ms-1 underline">
              กลับไปหน้าเอกสาร
            </Link>
          </span>
        </p>
      ) : null}

      <div className={`doc-stage${gate.ok ? '' : ' doc-locked'}`}>
        <DocumentView
          doc={serialise(presentForPrint({ ...doc, issuer: doc.issuerSnapshot, receivedPayments: receivedPaymentsOf(doc) }, doc.company))}
          warranty={warranty}
          signature={
            doc.acceptedSignature
              ? { customer: doc.acceptedSignature, customerName: doc.acceptedByName, customerDate: doc.acceptedAt }
              : undefined
          }
        />
      </div>
    </div>
  );
}
