import Link from 'next/link';
import { prisma } from '@/lib/db';
import { companyScope } from '@/lib/session';
import { applyCompanyView } from '@/lib/company-filter';
import { can } from '@/lib/rbac';
import { PageHeader, Card, Stat, StatusBadge, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTh } from '@/lib/thai';
import { SALES_DOC_TYPES, SALES_STATUS_LABEL, blankIssueDate } from '@/lib/tax';
import { BUSINESS_LINES } from '@/lib/business-line';
import ExportButton from '@/components/ExportButton';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import { canDeleteRecords } from '@/lib/record-delete';
import AiQuotationButton from './AiQuotationButton';
import { SALES_ISSUE_VIA_POS, POS_ONLY_MESSAGE } from '@/lib/pos';
import { AWAITING_APPROVAL_WHERE, awaitingApproval } from '@/lib/sales-approval';

/** แท็บพิเศษที่ไม่ใช่สถานะ — ใบที่รอเจ้าของ/ผู้บริหารอนุมัติ */
export const AWAITING_APPROVAL_TAB = 'awaiting_approval';

/** แถวต่อหน้า — แบ่งหน้าฝั่งเซิร์ฟเวอร์ ไม่ดึงทั้งหมดมาตัดบนจอ */
const PER_PAGE = 25;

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

/**
 * ตารางเอกสารขาย ใช้ร่วมกันระหว่างหน้าใบเสนอราคาและหน้าใบเสร็จ/ใบกำกับภาษี
 * ต่างกันแค่ชุด docType ที่กรอง จึงไม่ต้องมีสองไฟล์ที่เกือบเหมือนกัน
 */
export default async function SalesList({ session, group, title, description, tabs, status, page: pageParam }) {
  const typeFilter =
    group === 'quotation'
      ? { docType: 'quotation' }
      : group === 'invoice'
        ? { docType: 'invoice' }
        : { docType: { in: ['invoice', 'receipt', 'tax_invoice', 'receipt_tax_invoice', 'credit_note'] } };

  /**
   * ขอบเขตบริษัทเคารพตัวเลือกบนแถบบนสุด
   *
   * สำคัญกับเอกสารขายเป็นพิเศษ: บริษัทที่จด VAT ออกใบกำกับภาษี บริษัทที่ไม่จดออก
   * ใบเสร็จธรรมดา — รายการสองบริษัทปนกันในตารางเดียวทำให้นับยอดภาษีขายของบริษัท
   * ใดบริษัทหนึ่งผิด เพราะเลขที่เอกสารเดินแยกชุดกันอยู่แล้ว
   */
  const baseWhere = {
    ...(await applyCompanyView(session, 'sales.view', companyScope(session, 'sales.view'))),
    deletedAt: null,
    ...typeFilter,
  };

  // เจ้าของระบบลบใบที่ออกผิดทิ้งได้ (ลบแบบกู้คืนได้ · ใบที่รับเงินแล้วถูกกันไว้ที่
  // ทะเบียนใน lib/record-delete.js) — คนอื่นไม่เห็นปุ่มนี้เลย
  const canDelete = await canDeleteRecords(session);

  /**
   * จำนวนแถวของแท็บนี้ — ใช้หาจำนวนหน้า
   *
   * นับแยกด้วย count ไม่ใช่เอาจาก groupBy ข้างล่าง เพราะเลขหน้าที่ขอมาต้องถูกบีบ
   * ให้อยู่ในช่วงก่อน query แถว (ลิงก์เก่า ?page=9 ของแท็บที่เหลือ 2 หน้าต้องไม่ได้หน้าว่าง)
   */
  const { docType: _approvalTypes, ...approvalWhere } = AWAITING_APPROVAL_WHERE;
  const listWhere =
    status === AWAITING_APPROVAL_TAB
      ? { ...baseWhere, ...approvalWhere }
      : { ...baseWhere, ...(status && status !== 'all' ? { status } : {}) };
  const awaitingCount = group === 'billing' ? 0 : await prisma.salesDocument.count({ where: { ...baseWhere, ...approvalWhere } });
  const listTotal = await prisma.salesDocument.count({ where: listWhere });
  const pageCount = Math.max(1, Math.ceil(listTotal / PER_PAGE));
  const page = Math.min(Math.max(1, Math.floor(Number(pageParam) || 1)), pageCount);

  const [documents, counts] = await Promise.all([
    prisma.salesDocument.findMany({
      where: listWhere,
      include: {
        company: { select: { name: true, code: true, colorHex: true } },
        items: { select: { id: true } },
      },
      // createdAt เป็นตัวตัดสินรอง — ใบที่ออกวันเดียวกันต้องเรียงคงที่ ไม่งั้นแถวกระโดดข้ามหน้า
      orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * PER_PAGE,
      take: PER_PAGE,
    }),
    prisma.salesDocument.groupBy({
      by: ['status'],
      where: baseWhere,
      _count: { _all: true },
      // paidAmount = เงินที่รับมาจริง ต่างจาก depositAmount ซึ่งเป็นยอดที่ "ต้องจ่าย"
      _sum: { grandTotal: true, paidAmount: true },
    }),
  ]);

  const countBy = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
  const sumOf = (s) => Number(counts.find((c) => c.status === s)?._sum.grandTotal ?? 0);
  const total = counts.reduce((s, c) => s + c._count._all, 0);

  /**
   * มูลค่ารวม — นับเฉพาะใบที่ยังมีผลอยู่จริง
   *
   * เดิมบวกทุกสถานะรวมทั้งฉบับร่างและใบที่ยกเลิกแล้ว ตัวเลขที่ได้จึงไม่ตรงกับผลบวก
   * ของการ์ดที่แสดงอยู่ข้าง ๆ และไม่ใช่เงินที่เกิดขึ้นจริง (เจอจริง: รวม 54,101
   * ทั้งที่การ์ดสามใบรวมกันได้ 50,101 — ส่วนต่าง 4,000 คือใบที่ยกเลิกไปแล้ว)
   *
   * ใบเสร็จที่ชำระครบแล้วยังนับอยู่ เพราะเป็นรายได้ที่เกิดขึ้นจริงที่สุดในกลุ่ม
   */
  const COUNTED_STATUSES = ['sent', 'partial', 'paid', 'accepted', 'converted'];
  const totalValue = counts
    .filter((c) => COUNTED_STATUSES.includes(c.status))
    .reduce((s, c) => s + Number(c._sum.grandTotal ?? 0), 0);
  const countedDocs = counts
    .filter((c) => COUNTED_STATUSES.includes(c.status))
    .reduce((s, c) => s + c._count._all, 0);

  /**
   * มัดจำที่ลูกค้าจ่ายมาแล้วของงานที่ยืนยัน
   *
   * นับจาก paidAmount (เงินที่รับจริง) ไม่ใช่ depositAmount (ยอดที่ต้องจ่ายตามเงื่อนไข)
   * — ตัวหลังเป็นแค่ข้อตกลง ยังไม่ใช่เงินที่เข้ามา
   *
   * เอาเฉพาะสถานะ accepted: ใบที่ถูกแปลงเป็นใบเสร็จแล้ว (converted) เงินถูกติดตาม
   * ต่อที่เอกสารใบใหม่ การนับซ้ำที่นี่จะทำให้ยอดบวมโดยไม่มีเงินเพิ่มจริง
   */
  const acceptedRow = counts.find((c) => c.status === 'accepted');
  const depositPaid = Number(acceptedRow?._sum.paidAmount ?? 0);
  const acceptedJobs = acceptedRow?._count._all ?? 0;

  /**
   * เงินที่เก็บมาได้แล้วจากใบที่ยังเก็บไม่ครบ
   *
   * "รอชำระ" กับ "ชำระบางส่วน" คือใบที่ยังมีเงินค้างอยู่ทั้งคู่ — ตัวเลขที่คนตามเก็บ
   * เงินอยากรู้คือ "เก็บมาได้แล้วเท่าไร จากใบที่ยังไม่ปิดกี่ใบ" ซึ่งไม่มีการ์ดไหน
   * ตอบได้ เพราะการ์ดเดิมแยกกันคนละสถานะ
   */
  const partialRow = counts.find((c) => c.status === 'partial');
  const collectedOnOpen = Number(partialRow?._sum.paidAmount ?? 0);
  const openDocs = (countBy.sent ?? 0) + (countBy.partial ?? 0);

  return (
    <div>
      <PageHeader
        title={title}
        description={description}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            <ExportButton type="sales" />
            {can(session, 'sales.create') ? (
              <>
              {/* ผู้ช่วย AI มีเฉพาะใบเสนอราคา — ใบกำกับภาษีต้องตรงกับของจริงเป๊ะ
                  จึงไม่ควรเริ่มจากข้อความที่โมเดลตีความ */}
              {group === 'quotation' && can(session, 'ai.use') ? <AiQuotationButton /> : null}
              {/* ร้านที่ออกบิลที่ POS: หน้าใบเสร็จพาไป POS ตรง ๆ ไม่เปิดฟอร์มที่ไม่ตัดสต็อก */}
              {group === 'invoice' ? (
                <Link href="/sales/new?type=invoice" className="btn btn-primary btn-sm">
                  สร้างใบแจ้งหนี้
                </Link>
              ) : SALES_ISSUE_VIA_POS && group !== 'quotation' ? (
                <Link href="/pos" className="btn btn-primary btn-sm" title={POS_ONLY_MESSAGE}>
                  ขายหน้าร้าน (POS)
                </Link>
              ) : (
                <Link
                  href={`/sales/new?type=${group === 'quotation' ? 'quotation' : 'receipt_tax_invoice'}`}
                  className="btn btn-primary btn-sm"
                >
                  {group === 'quotation' ? 'สร้างใบเสนอราคา' : 'สร้างเอกสารใหม่'}
                </Link>
              )}
              </>
            ) : null}
          </span>
        }
      />

      {/* ใบเสนอราคามีสี่การ์ด ใบเสร็จมีห้า — จัดคอลัมน์ตามจำนวนจริง ไม่ให้เหลือช่องว่าง */}
      <div
        className={`grid gap-3 grid-cols-2 mb-5 ${
          group === 'quotation' ? 'lg:grid-cols-4' : 'lg:grid-cols-5'
        }`}
      >
        {group === 'quotation' ? (
          <>
            <Stat label="ส่งให้ลูกค้าแล้ว" value={countBy.sent ?? 0} sub={formatBaht(sumOf('sent'), { decimals: 0 })} icon="Send" tone="brand" />
            <Stat label="ลูกค้ายืนยันแล้ว" value={countBy.accepted ?? 0} sub={formatBaht(sumOf('accepted'), { decimals: 0 })} icon="FileCheck" tone="ok" />
            <Stat label={SALES_ISSUE_VIA_POS ? 'เปิดบิลแล้ว' : 'แปลงเป็นใบเสร็จแล้ว'} value={countBy.converted ?? 0} sub={formatBaht(sumOf('converted'), { decimals: 0 })} icon="ArrowRightLeft" tone="info" />
            {/* ไม่มีการ์ด "มูลค่ารวมทั้งหมด" ของใบเสนอราคาโดยตั้งใจ — ใบเสนอราคาคือ
                ราคาที่ "เสนอ" ยังไม่ใช่เงินที่เกิดขึ้นจริง การเอามาบวกรวมกันได้ตัวเลข
                ที่ดูเหมือนรายได้แต่ไม่ใช่ แล้วมีคนเอาไปอ้างต่อ

                แทนที่ด้วยเงินที่ "เข้ามาแล้วจริง" จากงานที่ลูกค้ายืนยัน ซึ่งเป็นตัวเลข
                ที่เอาไปใช้ต่อได้ */}
            <Stat
              label="ลูกค้าชำระมัดจำแล้ว"
              /* แสดงสตางค์เฉพาะตอนที่มีจริง — มัดจำมักคิดเป็นเปอร์เซ็นต์แล้วมีเศษ
                 (เช่น 23,122.50) การปัดทิ้งทำให้ยอดไม่ตรงกับที่รับมาจริง
                 ส่วนยอดที่ลงตัวยังแสดงแบบสั้นเหมือนการ์ดอื่น */
              value={formatBaht(depositPaid, { decimals: Number.isInteger(depositPaid) ? 0 : 2 })}
              sub={`${acceptedJobs} งานที่ยืนยัน`}
              icon="Wallet"
              tone="violet"
            />
          </>
        ) : (
          <>
            {/* เก็บมาได้แล้วเท่าไร จากใบที่ยังปิดไม่ได้กี่ใบ — ตัวเลขของคนตามเก็บเงิน */}
            <Stat
              label="เก็บมาได้แล้ว (ใบที่ยังค้าง)"
              value={formatBaht(collectedOnOpen, {
                decimals: Number.isInteger(collectedOnOpen) ? 0 : 2,
              })}
              sub={`จากใบที่ยังเก็บไม่ครบ ${openDocs} ใบ`}
              icon="HandCoins"
              tone="warn"
            />
            <Stat label="รอชำระ" value={countBy.sent ?? 0} sub={formatBaht(sumOf('sent'), { decimals: 0 })} icon="Clock" tone="warn" />
            <Stat label="ชำระบางส่วน" value={countBy.partial ?? 0} sub={formatBaht(sumOf('partial'), { decimals: 0 })} icon="CircleDashed" tone="info" />
            <Stat label="ชำระครบแล้ว" value={countBy.paid ?? 0} sub={formatBaht(sumOf('paid'), { decimals: 0 })} icon="CircleCheck" tone="ok" />
            <Stat
              label="มูลค่ารวมทั้งหมด"
              value={formatBaht(totalValue, { decimals: 0 })}
              sub={`${countedDocs} ใบ · รวมที่ชำระครบแล้ว`}
              icon="Coins"
              tone="violet"
            />
          </>
        )}
      </div>

      <Card bodyClass="">
        <div className="flex items-center gap-1 px-3 pt-3 border-b border-[var(--color-line)] overflow-x-auto">
          {tabs.map((tab) => {
            const active = status === tab.key;
            const n = tab.key === 'all' ? total : tab.key === AWAITING_APPROVAL_TAB ? awaitingCount : (countBy[tab.key] ?? 0);
            return (
              <Link
                key={tab.key}
                href={`?status=${tab.key}`}
                className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px whitespace-nowrap transition-colors ${
                  active
                    ? 'border-[var(--color-brand)] text-[var(--color-brand)]'
                    : 'border-transparent text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'
                }`}
              >
                {tab.label}
                <span className="ms-1.5 text-xs text-[var(--color-ink-muted)] tnum">{n}</span>
              </Link>
            );
          })}
        </div>

        {documents.length === 0 ? (
          <EmptyState
            icon="FileText"
            title="ยังไม่มีเอกสารในสถานะนี้"
            description="กดปุ่ม “สร้างเอกสารใหม่” เพื่อออกใบแรก — ระบบจะเติมหัวบริษัทให้อัตโนมัติ"
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>เลขที่</th>
                  <th>ชนิด</th>
                  <th>ธุรกิจ</th>
                  <th>ออกในนาม</th>
                  <th>ลูกค้า</th>
                  <th>วันที่</th>
                  <th className="num">รายการ</th>
                  <th className="num">ยอดสุทธิ</th>
                  <th>สถานะ</th>
                  {canDelete ? <th className="num">ลบ</th> : null}
                </tr>
              </thead>
              <tbody>
                {documents.map((doc) => (
                  <tr key={doc.id}>
                    <td className="tnum">
                      <Link href={`/sales/${doc.id}`} className="text-[var(--color-brand)] font-medium">
                        {doc.docNumber}
                      </Link>
                      {awaitingApproval(doc) ? (
                        <span className="block text-[0.6875rem] text-[var(--color-warn)]">รออนุมัติ</span>
                      ) : null}
                      {doc.acceptedAt ? (
                        <span className="block text-[0.6875rem] text-[var(--color-ok)]">
                          ✓ ลูกค้าเซ็นรับ {formatDateTh(doc.acceptedAt)}
                        </span>
                      ) : doc.shareEnabled ? (
                        <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">
                          แชร์ลิงก์อยู่{doc.viewedAt ? ' · ลูกค้าเปิดดูแล้ว' : ''}
                        </span>
                      ) : null}
                    </td>
                    <td className="text-xs">{SALES_DOC_TYPES[doc.docType]?.labelTh ?? doc.docType}</td>
                    <td>
                      {/* ใบที่ยังไม่ระบุธุรกิจจะถูกทุกโมดูลหยิบไปเปิดงานได้ — ติดป้ายไว้ให้เห็นว่าควรไปตั้ง */}
                      {doc.businessLine ? (
                        <span className={`badge ${BUSINESS_LINES[doc.businessLine]?.tone ?? 'badge-neutral'}`}>
                          {BUSINESS_LINES[doc.businessLine]?.short ?? doc.businessLine}
                        </span>
                      ) : (
                        <span className="text-xs text-[var(--color-ink-muted)]">ยังไม่ระบุ</span>
                      )}
                    </td>
                    <td>
                      <span className="inline-flex items-center gap-1.5 text-xs">
                        <span className="w-2 h-2 rounded-full" style={{ background: doc.company?.colorHex }} />
                        {doc.company?.code}
                      </span>
                    </td>
                    <td className="max-w-56">
                      <span className="block truncate">{doc.customerName}</span>
                    </td>
                    <td className="whitespace-nowrap">
                      {formatDateTh(doc.issueDate)}
                      {blankIssueDate(doc) ? (
                        <span className="block text-xs text-[var(--color-ink-muted)]">ไม่พิมพ์วันที่</span>
                      ) : null}
                    </td>
                    <td className="num tnum">{doc.items.length}</td>
                    <td className="num tnum font-medium">{formatBaht(doc.netPayable)}</td>
                    <td>
                      <StatusBadge status={STATUS_TONE[doc.status]} label={SALES_STATUS_LABEL[doc.status]} />
                    </td>
                    {canDelete ? (
                      <td className="text-end">
                        <DeleteRecordButton
                          type="sales_document"
                          id={doc.id}
                          name={doc.docNumber}
                        />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} pageCount={pageCount} total={listTotal} status={status} />
      </Card>
    </div>
  );
}

/**
 * แถบเปลี่ยนหน้า — เป็นลิงก์ธรรมดา (?status=…&page=…) ส่งต่อให้กันได้ และเปิดแท็บใหม่ได้
 * แท็บสถานะเป็นลิงก์ที่ไม่มี page อยู่แล้ว การสลับแท็บจึงกลับหน้าแรกเสมอ
 */
function Pagination({ page, pageCount, total, status }) {
  if (total === 0) return null;

  const from = (page - 1) * PER_PAGE + 1;
  const to = Math.min(page * PER_PAGE, total);
  const hrefFor = (target) => {
    const next = new URLSearchParams();
    if (status) next.set('status', status);
    if (target > 1) next.set('page', String(target));
    return `?${next.toString()}`;
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 border-t border-[var(--color-line)]">
      <p className="text-xs text-[var(--color-ink-muted)] tnum">
        {from.toLocaleString('th-TH')}–{to.toLocaleString('th-TH')} จาก {total.toLocaleString('th-TH')} รายการ
        {pageCount > 1 ? ` · หน้า ${page}/${pageCount}` : ''}
      </p>
      {pageCount > 1 ? (
        <div className="flex items-center gap-1.5">
          <PageLink href={hrefFor(1)} disabled={page === 1} label="หน้าแรก" />
          <PageLink href={hrefFor(page - 1)} disabled={page === 1} label="ก่อนหน้า" />
          <PageLink href={hrefFor(page + 1)} disabled={page >= pageCount} label="ถัดไป" />
          <PageLink href={hrefFor(pageCount)} disabled={page >= pageCount} label="หน้าสุดท้าย" />
        </div>
      ) : null}
    </div>
  );
}

function PageLink({ href, disabled, label }) {
  if (disabled) {
    return <span className="btn btn-ghost btn-sm opacity-40 pointer-events-none">{label}</span>;
  }
  return (
    <Link href={href} className="btn btn-secondary btn-sm">
      {label}
    </Link>
  );
}
