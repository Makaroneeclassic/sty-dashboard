import { serialise } from '@/lib/json';
import DocumentView from '@/components/DocumentView';
import { inlineImage } from '@/lib/storage';
import PrintButton from '@/components/PrintButton';
import { findApprovalDoc } from '@/app/api/public/approval/[token]/route';
import SignPanel from './SignPanel';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'ลงนามอนุมัติเอกสาร',
  robots: { index: false, follow: false }, // ลิงก์ภายใน ไม่ต้องให้ค้นเจอ
};

/**
 * หน้าที่ผู้บริหารเปิดจากลิงก์เพื่อเซ็นอนุมัติ — ไม่ต้องล็อกอิน
 *
 * แยกจากหน้า /q/[token] ของลูกค้าโดยตั้งใจ แม้จะแสดงเอกสารใบเดียวกัน:
 * ที่นี่เซ็นในนาม "ผู้มีอำนาจลงนาม" ของบริษัท ส่วนที่โน่นเซ็นในนาม "ผู้สั่งซื้อ"
 * คนละช่อง คนละความหมาย และคนละ token — ลูกค้าที่ได้ลิงก์ของตัวเองจึงเซ็นแทน
 * บริษัทไม่ได้
 */
export default async function ApprovalSignPage({ params }) {
  const { token } = await params;
  const doc = await findApprovalDoc(token);

  if (!doc) {
    return (
      <main className="min-h-dvh grid place-items-center p-6 bg-[var(--color-page)]">
        <div className="card max-w-md w-full">
          <div className="card-body text-center space-y-2">
            <h1 className="text-lg font-bold">เปิดลิงก์นี้ไม่ได้</h1>
            <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
              ลิงก์อาจหมดอายุ ถูกปิดไปแล้ว หรือเอกสารถูกยกเลิก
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

  return (
    <main className="min-h-dvh bg-[var(--color-page)]">
      <div className="no-print bg-[var(--color-surface)] border-b border-[var(--color-line)]">
        <div className="max-w-4xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">ขออนุมัติลงนาม · {issuer.name ?? 'เอกสาร'}</p>
            <p className="text-xs text-[var(--color-ink-muted)] tnum">เลขที่ {doc.docNumber}</p>
          </div>
          <PrintButton />
        </div>
      </div>

      {/* เห็นเอกสารเต็มใบก่อนเซ็นเสมอ — เซ็นอนุมัติสิ่งที่ยังไม่ได้อ่านไม่ควรทำได้ */}
      <div className="doc-stage">
        <DocumentView
          doc={serialise({ ...doc, issuer, companySignatureSrc })}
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
        <SignPanel
          token={token}
          docNumber={doc.docNumber}
          docType={doc.docType}
          customerName={doc.customerName}
          amount={Number(doc.netPayable)}
          signedAt={doc.internalSignedAt}
          signerName={doc.internalSignerName}
          defaultSignerName={issuer.authorizedSigner ?? ''}
          defaultSignerPosition={issuer.signerPosition ?? ''}
        />
      </div>
    </main>
  );
}
