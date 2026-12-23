import Link from 'next/link';
import { autoApproveSmallDocs } from '@/lib/sales-auto-approve';
import { notFound } from 'next/navigation';
import { ArrowLeft, ExternalLink, PenLine } from 'lucide-react';
import { prisma } from '@/lib/db';
import { warrantyQr } from '@/lib/warranty';
import { getSession, crossCompany } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import { Card, StatusBadge } from '@/components/ui';
import DocumentView from '@/components/DocumentView';
import { presentForPrint, POS_BUSINESS_LINE } from '@/lib/pos';
import PrintButton from '@/components/PrintButton';
import SaveJpgButton from '@/components/SaveJpgButton';
import { executiveSignatureGate } from '@/lib/sales-approval';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import { canDeleteRecords } from '@/lib/record-delete';
import SalesActions from './SalesActions';
import PaymentPanel from './PaymentPanel';
import WhtCertificatePanel from './WhtCertificatePanel';
import SalesAgentPanel from './SalesAgentPanel';
import FollowUpPanel from './FollowUpPanel';
import HistoryPanel from './HistoryPanel';
import WarrantyPanel from '@/components/WarrantyPanel';
import { hasWarrantyPage } from '@/lib/warranty';
import { editability } from '@/lib/sales-edit';
import { buildTimeline } from '@/lib/sales-timeline';
import { formatDateTimeTh, formatBaht } from '@/lib/thai';
import { SALES_DOC_TYPES, SALES_STATUS_LABEL } from '@/lib/tax';
import { BUSINESS_LINES } from '@/lib/business-line';
import { jobDatesOf, jobServiceDateOf, recognitionOf, RECOGNITION_BASIS_LABEL } from '@/lib/revenue';
import { formatDateTh } from '@/lib/thai';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'รายละเอียดเอกสาร' };

const STATUS_TONE = {
  draft: 'draft',
  sent: 'confirmed',
  accepted: 'approved',
  rejected: 'rejected',
  expired: 'cancelled',
  converted: 'completed',
  paid: 'paid',
  partial: 'pending',
  cancelled: 'cancelled',
};

export default async function SalesDetailPage({ params }) {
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
      company: { select: { name: true, code: true, vatRegistered: true, signatureKey: true, cashReceiptPlain: true, lineOfficialId: true } },
      createdBy: { select: { fullName: true } },
      payments: { orderBy: { paidAt: 'asc' } },
      whtCertificates: { orderBy: { createdAt: 'asc' } },
      followUps: {
        include: { createdBy: { select: { fullName: true } } },
        orderBy: { createdAt: 'desc' },
      },
      convertedTo: { select: { id: true, docNumber: true, docType: true, issueDate: true, createdAt: true } },
      convertedFrom: { select: { id: true, docNumber: true, salesAgentId: true, commissionPercent: true, commissionMode: true } },
      salesAgent: { select: { id: true, name: true, type: true } },
    },
  });

  if (!doc || doc.deletedAt) notFound();
  // QR หน้ารับประกันบนเอกสาร A4 — เฉพาะบิลขายที่ออกแล้ว (ใบเสนอราคา/ร่าง/ยกเลิกได้ null)
  // QR บน A4 เฉพาะบิลที่แนบรูปใบรับประกันแล้ว (แผงแนบรูปด้านล่างยังเห็นลิงก์เสมอ)
  const warranty = await warrantyQr(doc, { onlyWithPhotos: true }).catch(() => null);
  // หน้าตาที่พิมพ์ให้ลูกค้า — ใบเสร็จเงินสดอาจไม่มีหัวบริษัท (ตั้งที่หน้าข้อมูลบริษัท)
  // เห็นใบของบริษัทอื่นได้เมื่อสิทธิ์ "ดูเอกสารขาย" มีขอบเขตทุกบริษัท
  if (!crossCompany(session, 'sales.view') && doc.companyId !== session.companyId) notFound();
  // พนักงานขายหน้าร้าน (ไม่มีสิทธิ์ดูเอกสารขาย) เปิดได้เฉพาะบิล POS — proxy ปล่อยมาด้วย pos.sell
  const posOnly = !can(session, 'sales.view');
  if (posOnly && doc.businessLine !== POS_BUSINESS_LINE) notFound();

  // วันรับรู้รายได้ตามเกณฑ์คงค้าง — สูตรเดียวกับรายงานการเงิน (lib/revenue.js)
  const jobDates = await jobDatesOf([doc.id, doc.convertedFromId]);
  // วันที่ให้บริการตามทริป/งานที่เปิดจากใบนี้ — ค่าตั้งต้นของช่องวันที่ให้บริการ
  const jobServiceDate = jobServiceDateOf(doc, jobDates);
  const recognition = (() => {
    if (doc.docType === 'quotation' && doc.status !== 'accepted') return null;
    if (['draft', 'cancelled'].includes(doc.status)) return null;
    const r = recognitionOf(doc, jobDates);
    return { dateLabel: formatDateTh(r.date), basisLabel: RECOGNITION_BASIS_LABEL[r.basis] };
  })();

  /**
   * ใบเสร็จที่แปลงมาจากใบเสนอราคา ไม่มีแถวรับเงินของตัวเอง
   *
   * เงินถูกรับและบันทึกไว้ที่ใบเสนอราคาต้นทาง ใบเสร็จเป็นเอกสารที่ออกตามหลัง —
   * ถ้าไม่ดึงมาแสดง หน้าใบเสร็จจะขึ้นว่า "เก็บแล้ว ฿0" ทั้งที่เก็บครบไปแล้ว
   *
   * ดึงมาแสดงอย่างเดียว ไม่คัดลอกลงเป็นแถวใหม่ — เงินก้อนเดียวต้องมีบันทึกเดียว
   * ไม่งั้นรายงานที่รวมยอดจากตารางรับเงินจะนับซ้ำ
   */
  const inherited =
    doc.payments.length === 0 && doc.convertedFromId
      ? await prisma.salesPayment.findMany({
          where: { documentId: doc.convertedFromId },
          orderBy: { paidAt: 'asc' },
        })
      : [];

  const payments = doc.payments.length > 0 ? doc.payments : inherited;
  // เอกสารที่พิมพ์/บันทึก JPG — แนบเงินที่รับแล้วพร้อมวันที่ (lib/sales-received.js)
  const printDoc = serialise(
    presentForPrint(
      { ...doc, issuer: doc.issuerSnapshot, receivedPayments: payments.map((p) => ({ amount: Number(p.amount), paidAt: p.paidAt, kind: p.kind })) },
      doc.company
    )
  );

  // ยอดที่ยังเก็บไม่ได้ — ใช้ตัดสินว่าต้องมีแผงติดตามหนี้ไหม
  const paidTotal = payments.reduce((sum, p) => sum + Number(p.amount), 0);
  const outstanding = Number(doc.netPayable) - paidTotal;

  /**
   * เซลผู้ขาย — ใบที่ยังไม่ผูกเซลเองแต่ใบต้นทางผูกไว้ ถือว่าเป็นของเซลคนเดียวกัน
   * (lib/commission.js นับแบบเดียวกัน) · ค่าคอมที่ตัดจ่ายแล้วของงานนี้ล็อกการเปลี่ยนเซล
   */
  const canEditAgent = can(session, 'sales.edit');
  /**
   * เลือกเซลได้เฉพาะใบสายฟิล์มดอทคอม — ธุรกิจอื่นไม่มีระบบค่าคอมเซล
   * ใบที่ผูกเซลไว้แล้ว (เช่น เปลี่ยนสายธุรกิจทีหลัง) ยังแสดงอยู่ เพื่อให้เห็นและเอาเซลออกได้
   */
  const hasAgent = Boolean(doc.salesAgentId || doc.convertedFrom?.salesAgentId);
  const showAgentPanel = doc.docType !== 'credit_note' && (hasAgent || (canEditAgent && doc.businessLine === 'film'));
  const [salesAgents, commissionSettled] = showAgentPanel
    ? await Promise.all([
        prisma.salesAgent.findMany({
          where: { OR: [{ isActive: true }, { id: { in: [doc.salesAgentId, doc.convertedFrom?.salesAgentId].filter(Boolean) } }] },
          select: { id: true, name: true, type: true, ratePercent: true, closedRatePercent: true, isActive: true, company: { select: { code: true, commissionInternalPercent: true, commissionExternalPercent: true, commissionExternalClosedPercent: true, commissionInternalTiers: true } } },
          orderBy: [{ type: 'asc' }, { name: 'asc' }],
        }),
        prisma.salesCommission.findFirst({
          where: {
            OR: [
              { documentId: { in: [doc.id, doc.convertedFromId].filter(Boolean) } },
              { chainRootId: { in: [doc.id, doc.convertedFromId].filter(Boolean) } },
            ],
          },
          select: { amount: true, ratePercent: true, paidAt: true, payslip: { select: { period: { select: { period: true } } } }, document: { select: { docNumber: true } } },
        }),
      ])
    : [[], null];

  const meta = SALES_DOC_TYPES[doc.docType];
  // ใบใหญ่ที่ผู้บริหารยังไม่เซ็น — กติกาเดียวกับที่ปุ่มยืนยันและปุ่มแชร์ลิงก์ใช้
  const jpgGate = executiveSignatureGate(doc, 'บันทึกไฟล์ JPG');
  const backHref = posOnly
    ? '/pos'
    : doc.docType === 'quotation' ? '/sales/quotations' : doc.docType === 'invoice' ? '/sales/billing' : '/sales/invoices';

  // กติกาเดียวกับที่ API ใช้ ปุ่มจึงไม่มีทางโผล่บนใบที่แก้ไม่ได้
  const editGate = editability(doc, {
    edit: can(session, 'sales.edit'),
    issue: can(session, 'sales.issue'),
  });

  // เจ้าของระบบลบใบที่ออกผิดทิ้งได้ — ใบที่รับเงินมาแล้วถูกกันไว้ที่ทะเบียนใน
  // lib/record-delete.js ซึ่งจะตอบกลับมาว่าลบไม่ได้พร้อมเหตุผลในกล่องยืนยัน
  const canDelete = await canDeleteRecords(session);

  return (
    <div className="max-w-6xl">
      <div className="no-print">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-sm text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-4"
        >
          <ArrowLeft size={15} /> กลับไปหน้ารายการ
        </Link>

        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-xl font-bold tracking-tight tnum">{doc.docNumber}</h2>
              <span className="badge badge-brand">{meta?.labelTh}</span>
              <StatusBadge status={STATUS_TONE[doc.status]} label={SALES_STATUS_LABEL[doc.status]} />
              {/* สายธุรกิจ — บอกว่าใบนี้เปิดงานได้ที่โมดูลไหน */}
              {doc.businessLine ? (
                <span className={`badge ${BUSINESS_LINES[doc.businessLine]?.tone ?? 'badge-neutral'}`}>
                  {BUSINESS_LINES[doc.businessLine]?.short ?? doc.businessLine}
                </span>
              ) : (
                <span className="badge badge-neutral">ยังไม่ระบุธุรกิจ</span>
              )}
            </div>
            <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
              {doc.customerName} · ออกในนาม {doc.company?.name}
              {doc.convertedFrom ? (
                <>
                  {' '}
                  · แปลงจาก{' '}
                  <Link href={`/sales/${doc.convertedFrom.id}`} className="text-[var(--color-brand)]">
                    {doc.convertedFrom.docNumber}
                  </Link>
                </>
              ) : null}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {editGate.ok ? (
              <Link href={`/sales/${doc.id}/edit`} className="btn btn-secondary btn-sm">
                <PenLine size={15} /> แก้ไข
              </Link>
            ) : null}
            <PrintButton />
            <Link href={`/sales/${doc.id}/print`} className="btn btn-secondary btn-sm" target="_blank">
              <ExternalLink size={15} /> เปิดหน้าพิมพ์
            </Link>
            <SaveJpgButton
              doc={printDoc}
              typeLabel={meta?.labelTh ?? 'เอกสาร'}
              /* ใบใหญ่ที่ผู้บริหารยังไม่เซ็น ออกไฟล์ไม่ได้ — ไฟล์ JPG คือช่องทางที่
                 เอกสารถึงมือลูกค้าจริง การกันแต่ลิงก์กับปุ่มยืนยันจึงยังไม่พอ */
              blockedReason={jpgGate.ok ? null : jpgGate.reason}
            />
            {canDelete ? (
              <DeleteRecordButton
                type="sales_document"
                id={doc.id}
                name={doc.docNumber}
                redirectTo={backHref}
                className="ms-1"
              />
            ) : null}
          </div>
        </div>

        <SalesActions
          id={doc.id}
          serviceDate={doc.serviceDate ? doc.serviceDate.toISOString() : null}
          jobServiceDate={jobServiceDate}
          recognition={recognition}
          docType={doc.docType}
          status={doc.status}
          shareEnabled={doc.shareEnabled}
          accepted={Boolean(doc.acceptedAt)}
          vatRegistered={doc.company?.vatRegistered}
          netPayable={Number(doc.netPayable)}
          // ยอดที่ใช้ตัดสินว่าต้องให้ผู้บริหารเซ็นไหม — ใช้ยอดสุทธิของดีล ไม่ใช่ยอดหลังหัก ณ ที่จ่าย
          grandTotal={Number(doc.grandTotal)}
          canIssue={can(session, 'sales.issue')}
          canShare={can(session, 'sales.share')}
          canVoid={can(session, 'sales.void')}
          canEdit={can(session, 'sales.edit')}
          useDigitalSignature={doc.useDigitalSignature}
          // มีไฟล์ลายเซ็นให้ใช้ไหม — ดูจาก snapshot ของใบนี้ก่อน แล้วค่อยดูค่าปัจจุบัน
          // ของบริษัท (ใบเก่าที่ snapshot ไว้ตอนยังไม่มีลายเซ็นจะเติมให้ตอนติ๊ก)
          hasCompanySignature={Boolean(doc.issuerSnapshot?.signatureKey || doc.company?.signatureKey)}
          approvalEnabled={doc.approvalEnabled}
          internalSignedAt={doc.internalSignedAt ? doc.internalSignedAt.toISOString() : null}
          internalSignerName={doc.internalSignerName}
          internalSignerNote={doc.internalSignerNote}
          stockPosted={Boolean(doc.stockPosted)}
          canApprove={can(session, 'sales.approve')}
          convertedTo={serialise(doc.convertedTo)}
          businessLine={doc.businessLine}
          // ใบเสนอราคาที่จะเปิดบิลต่อใน POS — นับรายการที่ยังไม่ได้ผูกสินค้า (จะไม่ถูกโหลดเข้า POS)
          unlinkedCount={doc.items.filter((i) => !i.itemId).length}
          itemCount={doc.items.length}
          canSell={can(session, 'pos.sell')}
        />

        {/* ---- ติดตามหนี้ — ขึ้นเฉพาะใบที่ยังเก็บเงินไม่ครบ ---- */}
        {outstanding > 0.01 && doc.docType !== 'quotation' && can(session, 'sales.view') ? (
          <FollowUpPanel
            documentId={doc.id}
            outstanding={outstanding}
            initial={serialise(doc.followUps)}
          />
        ) : null}

        {/* ---- ไทม์ไลน์ + การรับชำระเป็นงวด ---- */}
        <PaymentPanel
          document={serialise({
            id: doc.id,
            docType: doc.docType,
            status: doc.status,
            netPayable: Number(doc.netPayable),
            depositAmount: Number(doc.depositAmount),
            depositPercent: doc.depositPercent == null ? null : Number(doc.depositPercent),
          })}
          payments={serialise(payments)}
          timeline={serialise(buildTimeline({ ...doc, payments }, payments))}
          canIssue={can(session, 'sales.issue')}
          // เจ้าของระบบถอนยอดรับเงินออกได้แม้ใบถูกยกเลิกแล้ว — ไม่งั้นใบที่รับเงิน
          // มาแล้วจะถูกทะเบียนลบกันไว้ตลอดไปโดยไม่มีทางเคลียร์
          canDeleteRecords={canDelete}
          // รับเงินเพิ่มได้เฉพาะบนเอกสารที่เป็นเจ้าของบันทึกนั้นจริง
          inheritedFrom={inherited.length > 0 ? serialise(doc.convertedFrom) : null}
        />

        {/* ---- 50 ทวิ — เฉพาะใบที่ลูกค้าหักภาษีไว้ หรือมีใบแนบอยู่แล้ว ---- */}
        {Number(doc.withholdingAmount) > 0 || doc.whtCertificates.length > 0 ? (
          <WhtCertificatePanel
            document={{
              id: doc.id,
              companyId: doc.companyId,
              withholdingAmount: Number(doc.withholdingAmount),
            }}
            certificates={serialise(doc.whtCertificates)}
            drafts={serialise(
              await prisma.whtCertificate.findMany({
                where: { sourceType: 'sales_document', sourceId: doc.id, status: 'issued' },
                select: { id: true, bookNo: true, runNo: true, status: true, direction: true, createdAt: true },
                orderBy: { createdAt: 'desc' },
              })
            )}
            canIssue={can(session, 'sales.issue') && doc.status !== 'draft'}
          />
        ) : null}

        {showAgentPanel ? (
          <SalesAgentPanel
            document={serialise({
              id: doc.id,
              docType: doc.docType,
              status: doc.status,
              salesAgentId: doc.salesAgentId,
              commissionPercent: doc.commissionPercent == null ? null : Number(doc.commissionPercent),
              commissionMode: doc.commissionMode ?? null,
              inheritedMode: doc.salesAgentId ? null : (doc.convertedFrom?.commissionMode ?? null),
              inheritedAgentId: doc.salesAgentId ? null : (doc.convertedFrom?.salesAgentId ?? null),
              inheritedPercent:
                doc.salesAgentId || doc.convertedFrom?.commissionPercent == null ? null : Number(doc.convertedFrom.commissionPercent),
              baseAmount: Math.round((Number(doc.grandTotal) - Number(doc.vatAmount)) * 100) / 100,
            })}
            agents={serialise(salesAgents)}
            settled={serialise(commissionSettled)}
            canEdit={canEditAgent}
          />
        ) : null}

        {/* ---- สถานะการตอบกลับจากลูกค้า ---- */}
        {doc.acceptedAt || doc.rejectedAt || doc.viewedAt ? (
          <Card title="การตอบกลับจากลูกค้า" className="mt-5">
            <dl className="grid gap-3 sm:grid-cols-3 text-sm">
              <Meta label="เปิดดูครั้งแรก" value={doc.viewedAt ? formatDateTimeTh(doc.viewedAt) : 'ยังไม่เปิด'} />
              {doc.acceptedAt ? (
                <>
                  <Meta label="ยืนยันเมื่อ" value={formatDateTimeTh(doc.acceptedAt)} />
                  <Meta label="ผู้ยืนยัน" value={doc.acceptedByName} />
                  {doc.acceptedNote ? <Meta label="หมายเหตุจากลูกค้า" value={doc.acceptedNote} full /> : null}
                  {doc.acceptedSignature ? (
                    <div className="sm:col-span-3">
                      <dt className="text-xs text-[var(--color-ink-muted)] mb-1">ลายเซ็น</dt>
                      <dd className="inline-block rounded-lg border border-[var(--color-line)] bg-white p-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={doc.acceptedSignature} alt="ลายเซ็นลูกค้า" className="h-20" />
                      </dd>
                    </div>
                  ) : null}
                  <Meta label="IP ผู้ยืนยัน" value={doc.acceptedIp ?? '-'} />
                </>
              ) : null}
              {doc.rejectedAt ? (
                <>
                  <Meta label="ปฏิเสธเมื่อ" value={formatDateTimeTh(doc.rejectedAt)} />
                  <Meta label="เหตุผล" value={doc.rejectReason ?? '-'} full />
                </>
              ) : null}
            </dl>
          </Card>
        ) : null}

        {/* ---- ใบรับประกัน (บิลขายที่ออกแล้ว) — ลูกค้าสแกน QR บนใบเสร็จมาดูได้ ---- */}
        {hasWarrantyPage(doc) ? (
          <div className="mt-5">
            <WarrantyPanel documentId={doc.id} items={doc.items.map((i) => ({ id: i.id, name: i.name }))} />
          </div>
        ) : null}

        {/* ---- ประวัติการเปลี่ยนแปลง — โหลดเมื่อกางเท่านั้น ---- */}
        <HistoryPanel documentId={doc.id} />

        {doc.paidAt ? (
          <Card title="การชำระเงิน" className="mt-5">
            <dl className="grid gap-3 sm:grid-cols-3 text-sm">
              <Meta label="ชำระแล้ว" value={formatBaht(doc.paidAmount)} />
              <Meta label="คงเหลือ" value={formatBaht(Number(doc.netPayable) - Number(doc.paidAmount))} />
              <Meta label="วันที่ชำระ" value={formatDateTimeTh(doc.paidAt)} />
              <Meta label="วิธีชำระ" value={doc.paymentMethod ?? '-'} />
              <Meta label="อ้างอิง" value={doc.paymentRef ?? '-'} />
            </dl>
          </Card>
        ) : null}
      </div>

      {/* ---- ตัวเอกสาร ---- */}
      <div className="doc-stage mt-5 rounded-xl">
        <DocumentView
          doc={printDoc}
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

function Meta({ label, value, full }) {
  return (
    <div className={full ? 'sm:col-span-3' : ''}>
      <dt className="text-xs text-[var(--color-ink-muted)]">{label}</dt>
      <dd className="mt-0.5">{value ?? '-'}</dd>
    </div>
  );
}
