import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TriangleAlert } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { isUuid } from '@/lib/json';
import { formatBaht, formatDateTh } from '@/lib/thai';
import { bahtText, buildIssuerSnapshot } from '@/lib/tax';
import { photoUrl } from '@/lib/photos';
import PrintButton from '@/components/PrintButton';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ใบสั่งซื้อ' };

/** ส่งให้ผู้ขายได้เฉพาะใบที่อนุมัติแล้ว — ใบร่าง/รออนุมัติ/ไม่อนุมัติ ยังไม่ใช่คำสั่งซื้อของบริษัท */
const SENDABLE = ['approved', 'ordered', 'received'];

/**
 * ใบสั่งซื้อ (Purchase Order) จากใบขอซื้อที่อนุมัติแล้ว — สำหรับบันทึกเป็น PDF ส่งให้ผู้ขาย
 *
 * ใช้หน้าตา A4 ชุดเดียวกับเอกสารขาย (.doc-sheet) · เลขที่ใช้เลขใบขอซื้อ ไม่ออกเลขชุดใหม่
 * ไม่แสดงเหตุผลการขอซื้อ/บันทึกภายใน — เป็นเรื่องในบริษัท ผู้ขายไม่ต้องเห็น
 */
export default async function PurchaseOrderPrintPage({ params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const session = await getSession();

  const row = await prisma.purchaseRequest.findUnique({
    where: { id },
    include: {
      company: true,
      approvedBy: { select: { fullName: true } },
      items: { orderBy: { sortOrder: 'asc' } },
    },
  });
  if (!row || row.deletedAt) notFound();
  // สิทธิ์เดียวกับหน้ารายละเอียดใบขอซื้อ
  const crossCompany = session.role === 'owner' || session.role === 'management';
  const isRequester = session.employeeId === row.requesterId;
  if (!crossCompany && !isRequester && row.companyId !== session.companyId) notFound();
  if (!crossCompany && !can(session, 'purchase.approve') && !isRequester) notFound();

  const sendable = SENDABLE.includes(row.status);
  const issuer = buildIssuerSnapshot(row.company) ?? {};
  const signSrc = sendable && issuer.signatureKey ? photoUrl(issuer.signatureKey) : null;
  const showVat = row.vatMode && row.vatMode !== 'none' && Number(row.vatAmount) > 0;

  return (
    <div className="-m-4 sm:-m-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[var(--color-surface)] border-b border-[var(--color-line)]">
        <p className="text-sm">
          <span className="font-semibold tnum">{row.prNumber}</span>
          <span className="text-[var(--color-ink-muted)]"> · {row.suggestedSupplier || 'ยังไม่ระบุผู้ขาย'}</span>
        </p>
        <div className="flex items-center gap-2">
          <Link href={`/purchase/${row.id}`} className="btn btn-ghost btn-sm">
            กลับ
          </Link>
          {sendable ? <PrintButton label="บันทึกเป็น PDF / พิมพ์" className="btn btn-primary btn-sm" /> : null}
        </div>
      </div>

      {!sendable ? (
        <p className="no-print flex items-start gap-2 px-4 py-3 text-sm text-[var(--color-warn)] bg-[var(--color-warn-soft)] border-b border-[var(--color-line)]">
          <TriangleAlert size={16} className="shrink-0 mt-0.5" />
          ใบขอซื้อนี้ยังไม่ได้รับการอนุมัติ — ส่งให้ผู้ขายได้เมื่ออนุมัติแล้ว
        </p>
      ) : (
        <p className="no-print px-4 py-2 text-xs text-[var(--color-ink-muted)] border-b border-[var(--color-line)]">
          กด &ldquo;บันทึกเป็น PDF / พิมพ์&rdquo; แล้วเลือกปลายทาง &ldquo;บันทึกเป็น PDF&rdquo; (Save as PDF) ได้ไฟล์ส่งให้ผู้ขายทาง LINE/อีเมล
        </p>
      )}

      <div className={`doc-stage${sendable ? '' : ' doc-locked'}`}>
        <article className="doc-sheet">
          <header className="doc-head">
            <div className="doc-issuer">
              <h1>{issuer.name ?? '-'}</h1>
              {issuer.address ? <p>{issuer.address}</p> : null}
              <p>
                {issuer.phone ? <>โทร. {issuer.phone}</> : null}
                {issuer.email ? <> · {issuer.email}</> : null}
                {row.company.lineOfficialId ? <> · LINE {row.company.lineOfficialId}</> : null}
              </p>
              {issuer.taxId ? (
                <p>
                  เลขประจำตัวผู้เสียภาษี {issuer.taxId}
                  {issuer.branchName ? ` (${issuer.branchName})` : ''}
                </p>
              ) : null}
            </div>
            <div className="doc-title">
              <h2>ใบสั่งซื้อ</h2>
              <p className="doc-title-en">Purchase Order</p>
              <dl>
                <div>
                  <dt>เลขที่</dt>
                  <dd className="tnum">{row.prNumber}</dd>
                </div>
                <div>
                  <dt>วันที่</dt>
                  <dd>{formatDateTh(row.orderedAt ?? row.approvedAt ?? row.createdAt)}</dd>
                </div>
                {row.neededBy ? (
                  <div>
                    <dt>ต้องการภายใน</dt>
                    <dd>{formatDateTh(row.neededBy)}</dd>
                  </div>
                ) : null}
              </dl>
            </div>
          </header>

          <section className="doc-customer">
            <p className="doc-label">ผู้ขาย</p>
            <p className="doc-customer-name">{row.suggestedSupplier || '................................................'}</p>
            {issuer.address ? <p>ส่งของที่: {issuer.address}</p> : null}
          </section>

          <div className="doc-table-wrap">
            <table className="doc-table">
              <thead>
                <tr>
                  <th style={{ width: '2.5rem' }}>#</th>
                  <th>รายการ</th>
                  <th style={{ width: '5rem' }} className="num">จำนวน</th>
                  <th style={{ width: '4.5rem' }}>หน่วย</th>
                  <th style={{ width: '7rem' }} className="num">ราคา/หน่วย</th>
                  <th style={{ width: '7.5rem' }} className="num">จำนวนเงิน</th>
                </tr>
              </thead>
              <tbody>
                {row.items.map((item, index) => (
                  <tr key={item.id}>
                    <td className="tnum">{index + 1}</td>
                    <td>
                      <span className="doc-item-name">{item.name}</span>
                      {item.spec ? <span className="doc-item-desc">{item.spec}</span> : null}
                      {item.note ? <span className="doc-item-desc">{item.note}</span> : null}
                    </td>
                    <td className="num tnum">{Number(item.quantity).toLocaleString('th-TH')}</td>
                    <td>{item.unitLabel}</td>
                    <td className="num tnum">{Number(item.unitPrice) > 0 ? formatBaht(item.unitPrice, { symbol: false }) : '-'}</td>
                    <td className="num tnum">{Number(item.lineTotal) > 0 ? formatBaht(item.lineTotal, { symbol: false }) : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <section className="doc-summary">
            <div className="doc-summary-left">
              {Number(row.totalAmount) > 0 ? (
                <>
                  <p className="doc-label">จำนวนเงินเป็นตัวอักษร</p>
                  <p className="doc-bahttext">({bahtText(row.totalAmount)})</p>
                </>
              ) : null}
              {row.paymentDueDate ? (
                <>
                  <p className="doc-label doc-mt">กำหนดชำระเงิน</p>
                  <p className="doc-note">{formatDateTh(row.paymentDueDate)}</p>
                </>
              ) : null}
            </div>
            <dl className="doc-totals">
              {showVat ? (
                <>
                  <div>
                    <dt>รวมเป็นเงิน</dt>
                    <dd className="tnum">{formatBaht(row.subtotal, { symbol: false })}</dd>
                  </div>
                  <div>
                    <dt>ภาษีมูลค่าเพิ่ม 7%{row.vatMode === 'inclusive' ? ' (รวมในราคาแล้ว)' : ''}</dt>
                    <dd className="tnum">{formatBaht(row.vatAmount, { symbol: false })}</dd>
                  </div>
                </>
              ) : null}
              <div className="doc-total-row">
                <dt>จำนวนเงินรวมทั้งสิ้น</dt>
                <dd className="tnum">{formatBaht(row.totalAmount, { symbol: false })}</dd>
              </div>
            </dl>
          </section>

          <footer className="doc-signs">
            <div className="doc-sign">
              <div className="doc-sign-box" />
              <p className="doc-sign-line">
                ผู้ขาย (รับคำสั่งซื้อ)
                <span className="doc-sign-date">วันที่ ........................</span>
              </p>
            </div>
            <div className="doc-sign">
              <div className="doc-sign-box">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {signSrc ? <img src={signSrc} alt="ลายเซ็นผู้มีอำนาจ" /> : null}
              </div>
              <p className="doc-sign-line">
                ผู้มีอำนาจสั่งซื้อ
                {issuer.authorizedSigner ? <span className="doc-sign-name">{issuer.authorizedSigner}</span> : null}
                {issuer.signerPosition ? <span className="doc-sign-date">{issuer.signerPosition}</span> : null}
              </p>
            </div>
          </footer>
        </article>
      </div>
    </div>
  );
}
