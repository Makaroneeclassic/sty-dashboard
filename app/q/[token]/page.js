import { prisma } from '@/lib/db';
import { sha256 } from '@/lib/auth';
import { serialise } from '@/lib/json';
import DocumentView from '@/components/DocumentView';
import { inlineImage } from '@/lib/storage';
import PrintButton from '@/components/PrintButton';
import SaveJpgButton from '@/components/SaveJpgButton';
import { SALES_DOC_TYPES } from '@/lib/tax';
import AcceptPanel from './AcceptPanel';
import { receivedPaymentsOf } from '@/lib/sales-received';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'เอกสารจากผู้ขาย',
  robots: { index: false, follow: false }, // ลิงก์ส่วนตัว ไม่ต้องให้ค้นเจอ
};

/**
 * หน้าที่ลูกค้าเปิดจากลิงก์ที่เราส่งไป — ไม่ต้องล็อกอิน
 *
 * ค้นเอกสารจาก sha256 ของ token ที่อยู่ใน URL (ฐานข้อมูลเก็บแค่ hash)
 * ถ้าลิงก์ผิด หมดอายุ หรือถูกปิด จะเห็นหน้าแจ้งอย่างสุภาพ ไม่เปิดเผยว่ามีเอกสารอยู่จริงไหม
 */
export default async function PublicQuotationPage({ params }) {
  const { token } = await params;

  const doc =
    token && token.length >= 16
      ? await prisma.salesDocument.findUnique({
          where: { shareTokenHash: sha256(token) },
          include: {
            items: { orderBy: { sortOrder: 'asc' } },
            // เงินที่รับแล้วพร้อมวันที่ — ลูกค้าเห็นบนลิงก์ว่าจ่ายมัดจำไปแล้ว (เฉพาะยอด/วันที่/ประเภท)
            payments: { orderBy: { paidAt: 'asc' }, select: { amount: true, paidAt: true, kind: true } },
            convertedFrom: { select: { payments: { orderBy: { paidAt: 'asc' }, select: { amount: true, paidAt: true, kind: true } } } },
          },
        })
      : null;

  const usable =
    doc &&
    !doc.deletedAt &&
    doc.status !== 'cancelled' &&
    (doc.shareEnabled || doc.acceptedAt || doc.rejectedAt) &&
    (!doc.shareExpiresAt || doc.shareExpiresAt > new Date());

  if (!usable) {
    return (
      <main className="min-h-dvh grid place-items-center p-6 bg-[var(--color-page)]">
        <div className="card max-w-md w-full">
          <div className="card-body text-center space-y-2">
            <h1 className="text-lg font-bold">เปิดเอกสารนี้ไม่ได้</h1>
            <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
              ลิงก์นี้อาจหมดอายุ ถูกปิดไปแล้ว หรือไม่ถูกต้อง
              <br />
              กรุณาติดต่อผู้ที่ส่งลิงก์ให้คุณเพื่อขอลิงก์ใหม่
            </p>
          </div>
        </div>
      </main>
    );
  }

  const issuer = doc.issuerSnapshot ?? {};
  // ผู้เปิดลิงก์ไม่ได้ล็อกอิน — ฝังรูปลายเซ็นผู้มีอำนาจลงนามลงหน้า แทนลิงก์ /api/files ที่ต้องล็อกอิน
  const companySignatureSrc =
    doc.useDigitalSignature && !doc.internalSignature && issuer.signatureKey
      ? await inlineImage(issuer.signatureKey)
      : null;
  const decided = Boolean(doc.acceptedAt || doc.rejectedAt);

  return (
    <main className="min-h-dvh bg-[var(--color-page)]">
      {/* แถบหัวสำหรับลูกค้า — ไม่ใช่เมนูของระบบ */}
      <div className="no-print bg-[var(--color-surface)] border-b border-[var(--color-line)]">
        <div className="max-w-4xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">{issuer.name ?? 'เอกสาร'}</p>
            <p className="text-xs text-[var(--color-ink-muted)] tnum">เลขที่ {doc.docNumber}</p>
          </div>
          {/* ลูกค้าเก็บเอกสารไว้เองได้ — PDF ผ่านกล่องพิมพ์ของเบราว์เซอร์ · รูป JPG สำหรับส่งต่อทางแชท */}
          <div className="flex flex-wrap gap-2">
            <PrintButton label="พิมพ์ / บันทึก PDF" />
            <SaveJpgButton doc={jpgDoc(doc, issuer, companySignatureSrc)}
              typeLabel={SALES_DOC_TYPES[doc.docType]?.labelTh ?? 'เอกสาร'}
            />
          </div>
        </div>
      </div>

      <div className="doc-stage">
        <DocumentView
          doc={serialise({ ...doc, issuer, companySignatureSrc, receivedPayments: receivedPaymentsOf(doc) })}
          signature={
            doc.acceptedSignature
              ? {
                  customer: doc.acceptedSignature,
                  customerName: doc.acceptedByName,
                  customerDate: doc.acceptedAt,
                }
              : undefined
          }
        />
      </div>

      <div className="no-print max-w-4xl mx-auto px-4 pb-16">
        <AcceptPanel
          token={token}
          decided={decided}
          accepted={Boolean(doc.acceptedAt)}
          acceptedByName={doc.acceptedByName}
          rejectReason={doc.rejectReason}
          docNumber={doc.docNumber}
          docType={doc.docType}
          issuerName={issuer.name}
          issuerPhone={issuer.phone}
          issuerEmail={issuer.email}
        />
      </div>
    </main>
  );
}

/**
 * ข้อมูลที่ปุ่มบันทึก JPG ต้องใช้ — คัดเฉพาะฟิลด์ที่พิมพ์อยู่บนเอกสาร
 *
 * ปุ่มเป็น client component ทุกอย่างที่ส่งให้จะถูกฝังลง HTML ที่ลูกค้าเปิด
 * ห้ามส่งทั้งแถว (หมายเหตุภายใน · IP ผู้เซ็น · hash ของลิงก์ · ผู้สร้าง)
 */
const JPG_FIELDS = [
  'docType', 'docNumber', 'issueDate', 'hideIssueDate', 'dueDate', 'validUntil',
  'customerName', 'customerTaxId', 'customerBranch', 'customerAddress', 'customerPhone', 'contactPerson',
  'subtotal', 'discountAmount', 'vatMode', 'vatRate', 'vatBase', 'vatAmount', 'grandTotal',
  'withholdingAmount', 'netPayable', 'depositAmount', 'depositPercent', 'notes', 'terms',
  'useDigitalSignature', 'internalSignature', 'internalSignerName', 'acceptedByName', 'acceptedSignature',
];
function jpgDoc(doc, issuer, companySignatureSrc) {
  const out = Object.fromEntries(JPG_FIELDS.map((k) => [k, doc[k] ?? null]));
  out.items = doc.items.map(({ name, description, quantity, unitLabel, unitPrice, discountAmount, lineTotal, isVatExempt }) => ({
    name, description, quantity, unitLabel, unitPrice, discountAmount, lineTotal, isVatExempt,
  }));
  // หัวบริษัทคือของที่พิมพ์บนใบอยู่แล้ว — ตัด key ไฟล์ภายในออก ใช้รูปที่ฝังมาแทน
  const { signatureKey, stampKey, logoKey, ...publicIssuer } = issuer;
  out.issuer = publicIssuer;
  out.companySignatureSrc = companySignatureSrc;
  out.receivedPayments = receivedPaymentsOf(doc);
  return serialise(out);
}
