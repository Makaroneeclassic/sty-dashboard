import Link from 'next/link';
import CompanyHeading from '@/components/CompanyHeading';
import CostCenterSelect from '@/components/CostCenterSelect';
import { listBusinessLines } from '@/lib/business/registry';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import { resolveDownloadUrl } from '@/lib/storage';
import { Card, StatusBadge, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTh, formatDateTimeTh } from '@/lib/thai';
import {
  EXPENSE_STATUS_LABEL,
  EXPENSE_CATEGORY,
  PAY_METHOD_LABEL,
  availableActions,
  editability,
} from '@/lib/expense';
import ExpenseActions from './ExpenseActions';
import ExpenseEditPanel from './ExpenseEditPanel';
import ReceiptList from './ReceiptList';
import SlipLink from '@/components/SlipLink';
import WhtIssueButton from '@/components/WhtIssueButton';
import { INDIVIDUAL_PAY_CATEGORIES, EVIDENCE_TYPES } from '@/lib/expense';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'รายละเอียดใบเบิกจ่าย' };

/** audit action -> ข้อความไทยบนไทม์ไลน์ */
const AUDIT_LABEL = {
  'expense.create': 'ยื่นใบเบิก',
  'expense.submit': 'ส่งขออนุมัติ',
  'expense.approve': 'อนุมัติ',
  'expense.reject': 'ไม่อนุมัติ',
  'expense.revert': 'ยกเลิกการอนุมัติ',
  'expense.pay': 'จ่ายเงินแล้ว',
  'expense.cancel': 'ยกเลิกใบ',
};

export default async function ExpenseDetailPage({ params }) {
  const { id } = await params;
  // id ที่ไม่ใช่รูปแบบ uuid แปลว่าไม่มีของชิ้นนี้ — ต้องเป็น 404 ไม่ใช่ 500 จาก PostgreSQL
  if (!isUuid(id)) notFound();
  const session = await getSession();

  const claim = await prisma.expenseClaim.findUnique({
    where: { id },
    include: {
      company: { select: { code: true, name: true, colorHex: true } },
      employee: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          nickname: true,
          employeeCode: true,
          position: true,
        },
      },
      approvedBy: { select: { fullName: true } },
      // เรียงตามลำดับที่คนแนบตั้งไว้ — บิลหลายหน้าต้องเรียงตามหน้า ไม่ใช่ตามเวลาอัปโหลด
      receipts: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
    },
  });

  if (!claim) notFound();

  const crossCompany = session.role === 'owner' || session.role === 'management';
  const isOwner = session.employeeId === claim.employeeId;
  // เจ้าของใบเห็นใบของตัวเองเสมอ แม้จะขอในนามบริษัทอื่นในเครือ
  if (!crossCompany && !isOwner && claim.companyId !== session.companyId) notFound();

  const costLines = (await listBusinessLines().catch(() => [])).map((l) => l.slug);
  // 50 ทวิ ที่ออกให้ผู้รับเงินของใบเบิกนี้ (เฉพาะใบที่หัก ณ ที่จ่าย)
  const whtCerts =
    Number(claim.whtAmount ?? 0) > 0
      ? await prisma.whtCertificate.findMany({
          where: { sourceType: 'expense', sourceId: claim.id, status: 'issued' },
          select: { id: true, bookNo: true, runNo: true, status: true, direction: true },
        })
      : [];
  if (!crossCompany && !can(session, 'expense.approve') && !isOwner) notFound();

  // ประวัติของใบนี้อ่านจาก audit_logs — ใบเบิกไม่มีตาราง events แยกเหมือนใบขอซื้อ
  const history = await prisma.auditLog.findMany({
    where: { entityType: 'expense_claim', entityId: id },
    orderBy: { createdAt: 'desc' },
    take: 30,
    include: { user: { select: { fullName: true } } },
  });

  const actions = availableActions({ status: claim.status, role: session.role, isOwner, can });
  const category = EXPENSE_CATEGORY[claim.category];
  const who = `${claim.employee?.firstName ?? ''} ${claim.employee?.lastName ?? ''}`.trim();
  /**
   * ใบเสร็จทั้งชุด — url คิดที่นี่เพราะ lib/storage ทำงานฝั่งเซิร์ฟเวอร์อย่างเดียว
   * ใบเก่าที่ยังไม่ถูกย้ายเข้าตารางใหม่จะ fallback ไปที่คอลัมน์เดิมบนใบ
   */
  const receipts = (claim.receipts ?? []).map((r) => ({
    id: r.id,
    fileKey: r.fileKey,
    fileName: r.fileName,
    mimeType: r.mimeType,
    sizeBytes: r.sizeBytes,
    url: resolveDownloadUrl(r.fileKey),
  }));
  const editGate = editability(claim, {
    isOwner,
    canApprove: can(session, 'expense.approve'),
  });

  return (
    <div className="max-w-5xl">
      <Link
        href="/finance"
        className="inline-flex items-center gap-1.5 text-sm text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-4"
      >
        <ArrowLeft size={15} /> กลับไปหน้าเบิกจ่าย
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl font-bold tracking-tight tnum">{claim.claimNo}</h2>
            <StatusBadge status={claim.status} label={EXPENSE_STATUS_LABEL[claim.status]} />
            <span className="badge badge-neutral">{category?.label ?? claim.category}</span>
          </div>
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">{claim.title}</p>
          <CompanyHeading company={claim.company} label="เบิกในนามบริษัท" />
          <div className="mt-2">
            <CostCenterSelect
              type="expense"
              id={claim.id}
              value={claim.businessLine}
              lines={costLines}
              // ผู้อนุมัติแก้ได้ทุกสถานะ (ฝ่ายบัญชีย้อนแก้ป้ายผิด) · เจ้าของแก้ได้จนกว่าจะอนุมัติ
              editable={can(session, 'expense.approve') || (isOwner && ['draft', 'pending'].includes(claim.status))}
            />
          </div>
        </div>

        <ExpenseActions claimId={claim.id} actions={serialise(actions)} />
      </div>

      {/* แก้ไขใบและจัดการใบเสร็จ — ยุบไว้ กดแล้วค่อยกาง เพราะคนส่วนใหญ่เข้าหน้านี้
          มาดูสถานะกับกดอนุมัติ ไม่ได้มาแก้ */}
      {editGate.ok ? (
        <ExpenseEditPanel
          claim={serialise({
            id: claim.id,
            title: claim.title,
            category: claim.category,
            amount: Number(claim.amount),
            claimDate: claim.claimDate,
            description: claim.description,
            status: claim.status,
            companyId: claim.companyId,
            payeeIsIndividual: claim.payeeIsIndividual,
            payeeCitizenId: claim.payeeCitizenId,
            payeeIdCardKey: claim.payeeIdCardKey,
          })}
          receipts={serialise(receipts)}
        />
      ) : null}

      <div className="grid gap-5 md:grid-cols-2">
        <Card title="ผู้ขอเบิก">
          <dl className="space-y-2.5 text-sm">
            <Row label="ชื่อ" value={who} />
            <Row label="รหัสพนักงาน" value={claim.employee?.employeeCode} />
            <Row label="ตำแหน่ง" value={claim.employee?.position ?? '-'} />
            <Row label="วันที่เกิดค่าใช้จ่าย" value={formatDateTh(claim.claimDate)} />
            <Row label="ยื่นเมื่อ" value={formatDateTimeTh(claim.createdAt)} />
          </dl>
        </Card>

        <Card title="ยอดและสถานะ">
          <dl className="space-y-2.5 text-sm">
            <Row
              label="จำนวนเงิน"
              value={<span className="font-semibold text-base tnum">{formatBaht(claim.amount)}</span>}
            />
            {claim.approvedBy ? (
              <Row
                label="อนุมัติโดย"
                value={`${claim.approvedBy.fullName} · ${formatDateTimeTh(claim.approvedAt)}`}
              />
            ) : null}
            {claim.paidAt ? (
              <>
                <Row label="จ่ายเมื่อ" value={formatDateTimeTh(claim.paidAt)} />
                <Row label="วิธีจ่าย" value={PAY_METHOD_LABEL[claim.paidMethod] ?? claim.paidMethod} />
                <Row label="เลขอ้างอิง" value={claim.paidRef ?? '-'} />
              </>
            ) : null}
          </dl>

          {claim.rejectReason ? (
            <div className="mt-4 rounded-lg bg-[var(--color-surface-muted)] px-3 py-2.5">
              <p className="text-xs font-semibold mb-1">เหตุผลของการตัดสินใจล่าสุด</p>
              <p className="text-sm">{claim.rejectReason}</p>
            </div>
          ) : null}
        </Card>

        {/* จ่ายสดไม่มีบิล — รายการย่อยคือหลักฐานแทนรูปบิล ผู้อนุมัติต้องเห็นตรงนี้ */}
        {EVIDENCE_TYPES[claim.evidenceType]?.requiresItems ? (
          <Card title={`รายการที่จ่าย · ${EVIDENCE_TYPES[claim.evidenceType].label}`} bodyClass="">
            {Array.isArray(claim.cashItems) && claim.cashItems.length ? (
              <div className="table-wrap">
                <table className="table">
                  <tbody>
                    {claim.cashItems.map((item, i) => (
                      <tr key={i}>
                        <td className="tnum text-[var(--color-ink-muted)]" style={{ width: '2rem' }}>{i + 1}</td>
                        <td>{item.name}</td>
                        <td className="num tnum">{formatBaht(item.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="font-semibold">
                      <td />
                      <td>รวม</td>
                      <td className="num tnum">{formatBaht(claim.cashItems.reduce((n, r) => n + Number(r.amount || 0), 0))}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <p className="card-body text-sm text-[var(--color-ink-muted)]">ไม่ได้ลงรายการย่อยไว้</p>
            )}
          </Card>
        ) : null}

        {receipts.length > 0 || EVIDENCE_TYPES[claim.evidenceType ?? 'cash_receipt']?.requiresFile !== false ? (
          <Card title={`ใบเสร็จที่แนบ${receipts.length > 1 ? ` (${receipts.length} หน้า)` : ''}`}>
            <ReceiptList receipts={serialise(receipts)} />
          </Card>
        ) : null}

        {/* ค่าจ้าง/พาร์ทไทม์ — ผู้รับเงินเป็นบุคคลธรรมดา บัญชีใช้เลขบัตรและสำเนาบัตรทำ ภ.ง.ด.3 */}
        {claim.payeeIsIndividual || INDIVIDUAL_PAY_CATEGORIES.includes(claim.category) ? (
          <Card title="ผู้รับเงิน (บุคคลธรรมดา · ค่าจ้าง/พาร์ทไทม์)">
            <dl className="space-y-2.5 text-sm">
              <Row label="จ่ายให้บุคคลธรรมดา" value={claim.payeeIsIndividual ? 'ใช่' : 'ไม่ (นิติบุคคล/ร้านค้า)'} />
              {claim.payeeIsIndividual ? (
                <>
                  <Row
                    label="เลขประจำตัวประชาชน"
                    value={
                      claim.payeeCitizenId ? (
                        <span className="tnum">{formatCitizenId(claim.payeeCitizenId)}</span>
                      ) : (
                        <span className="text-[var(--color-warn)]">ยังไม่ได้กรอก</span>
                      )
                    }
                  />
                  <Row
                    label="สำเนาบัตรประชาชน"
                    value={
                      claim.payeeIdCardKey ? (
                        <SlipLink href={resolveDownloadUrl(claim.payeeIdCardKey)} name="สำเนาบัตรประชาชน" />
                      ) : (
                        <span className="text-[var(--color-ink-muted)]">ยังไม่ได้แนบ{editGate.ok ? ' — กดแก้ไขเพื่อแนบ' : ''}</span>
                      )
                    }
                  />
                </>
              ) : null}
              {Number(claim.whtAmount ?? 0) > 0 ? (
                <>
                  <Row label="หัก ณ ที่จ่าย" value={formatBaht(claim.whtAmount)} />
                  <Row
                    label="หนังสือรับรอง 50 ทวิ"
                    value={
                      <WhtIssueButton
                        source="expense"
                        id={claim.id}
                        certificates={serialise(whtCerts)}
                        canIssue={can(session, 'wht.issue') && ['approved', 'paid'].includes(claim.status)}
                      />
                    }
                  />
                </>
              ) : null}
            </dl>
          </Card>
        ) : null}

        <Card title="คำอธิบาย">
          <p className="text-sm whitespace-pre-wrap text-[var(--color-ink-soft)]">
            {claim.description || 'ไม่ได้ระบุคำอธิบายเพิ่มเติม'}
          </p>
        </Card>

        <Card title={`ประวัติการดำเนินการ (${history.length})`} className="md:col-span-2" bodyClass="">
          {history.length === 0 ? (
            <EmptyState icon="History" title="ยังไม่มีประวัติ" />
          ) : (
            <ul className="divide-y divide-[var(--color-line)]">
              {history.map((h) => (
                <li key={h.id} className="px-4 py-3 flex items-start gap-3">
                  <span className="w-2 h-2 rounded-full bg-[var(--color-brand)] mt-1.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <span className="font-medium">{AUDIT_LABEL[h.action] ?? h.action}</span>
                      {h.before?.status && h.after?.status ? (
                        <span className="text-[var(--color-ink-muted)]">
                          {' '}
                          · {EXPENSE_STATUS_LABEL[h.before.status] ?? h.before.status} →{' '}
                          {EXPENSE_STATUS_LABEL[h.after.status] ?? h.after.status}
                        </span>
                      ) : null}
                    </p>
                    {h.after?.reason ? (
                      <p className="text-sm text-[var(--color-ink-soft)] mt-0.5">{h.after.reason}</p>
                    ) : null}
                    <p className="text-xs text-[var(--color-ink-muted)] mt-0.5">
                      {h.user?.fullName ?? h.actorEmail ?? 'ระบบ'} · {formatDateTimeTh(h.createdAt)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-[var(--color-ink-muted)] shrink-0">{label}</dt>
      <dd className="text-end">{value ?? '-'}</dd>
    </div>
  );
}

/** 1-2345-67890-12-3 — รูปแบบที่อ่านเทียบกับบัตรจริงได้ */
function formatCitizenId(id) {
  const d = String(id).replace(/\D/g, '');
  return d.length === 13 ? `${d[0]}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d[12]}` : d;
}
