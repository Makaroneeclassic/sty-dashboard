import Link from 'next/link';
import CompanyHeading from '@/components/CompanyHeading';
import CostCenterSelect from '@/components/CostCenterSelect';
import { listBusinessLines } from '@/lib/business/registry';
import { notFound } from 'next/navigation';
import { ArrowLeft, ChevronRight, TriangleAlert } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can, scopeOf } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import { resolveDownloadUrl } from '@/lib/storage';
import { Card, StatusBadge, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTh, formatDateTimeTh } from '@/lib/thai';
import {
  ADVANCE_STATUS,
  ADVANCE_ACTIONS,
  PAY_METHOD_LABEL,
  availableActions,
  reconcile,
  clearingStatus,
} from '@/lib/advance';
import { EXPENSE_STATUS_LABEL } from '@/lib/expense';
import SlipLink from '@/components/SlipLink';
import AdvanceActions from './AdvanceActions';
import ClearingItems from './ClearingItems';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'รายละเอียดเงินทดรองจ่าย' };

/**
 * ลำดับขั้นที่แสดงเป็นแถบความคืบหน้าด้านบน
 *
 * ขั้นส่วนต่างโผล่เฉพาะใบที่มีส่วนต่างจริง — ใบที่ยอดตรงพอดีไม่ต้องเห็นขั้นที่ไม่มีวันเกิด
 * แยก "คืนเงิน" (พนักงานโอนคืนบริษัท) กับ "โอนชดเชย" (บริษัทโอนให้พนักงาน) เพราะคนละคนต้องลงมือ
 * — ป้ายบอกตรง ๆ ว่าตาใคร ไม่ใช่ "กระทบยอด" คำเดียวที่ไม่มีใครรู้ว่าต้องทำอะไร
 */
function stepsOf(advance, kind) {
  const steps = [
    { key: 'request', label: 'ขอเบิก', reached: () => true },
    {
      key: 'approve',
      label: 'อนุมัติ',
      reached: (a) => Boolean(a.approvedAt) || isPast(a.status, 'pending_advance_approval'),
    },
    { key: 'pay', label: 'โอนเงิน', reached: (a) => Boolean(a.paidAt) },
    { key: 'clear', label: 'เคลียร์บิล', reached: (a) => Boolean(a.clearingSubmittedAt) },
    { key: 'review', label: 'ตรวจบิล', reached: (a) => Boolean(a.clearingApprovedAt) },
  ];
  if (kind === 'refund') {
    steps.push({
      key: 'refund',
      label: advance.status === 'pending_refund_verify' ? 'คืนเงินแล้ว · รอตรวจรับ' : 'คืนเงินส่วนต่าง',
      reached: (a) => ['pending_refund_verify', 'completed'].includes(a.status),
    });
  } else if (kind === 'reimburse') {
    steps.push({ key: 'reimburse', label: 'โอนชดเชยพนักงาน', reached: (a) => Boolean(a.settledAt) });
  }
  steps.push({ key: 'settle', label: 'ปิดรายการ', reached: (a) => Boolean(a.completedAt) });
  return steps;
}

const ORDER = [
  'draft',
  'pending_advance_approval',
  'pending_payment',
  'advance_paid',
  // สองสถานะนี้อยู่ขั้นเดียวกัน ต่างกันแค่ทิศทางของส่วนต่าง (ใช้เกิน / ใช้ไม่เกิน)
  'pending_clearing_approval',
  'pending_excess_approval',
  // เช่นเดียวกัน — รอพนักงานคืนเงิน หรือรอบริษัทโอนคืนพนักงาน
  'pending_reconcile',
  'pending_refund_verify',
  'pending_reimbursement',
  'completed',
];

function isPast(status, target) {
  const now = ORDER.indexOf(status);
  const at = ORDER.indexOf(target);
  return now > -1 && at > -1 && now > at;
}

export default async function CashAdvanceDetailPage({ params }) {
  const { id } = await params;
  // id ที่ไม่ใช่รูปแบบ uuid แปลว่าไม่มีของชิ้นนี้ — ต้องเป็น 404 ไม่ใช่ 500 จาก PostgreSQL
  if (!isUuid(id)) notFound();
  const session = await getSession();

  const advance = await prisma.cashAdvance.findUnique({
    where: { id },
    include: {
      company: { select: { code: true, name: true, colorHex: true } },
      requester: {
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
      paidBy: { select: { fullName: true } },
      clearingApprovedBy: { select: { fullName: true } },
      items: {
        orderBy: { spentDate: 'asc' },
        include: {
          // ประวัติการแก้ไขของแต่ละบิล — ตัวเลขที่เปลี่ยนต้องอธิบายได้ว่าใครแก้เมื่อไร
          edits: { orderBy: { createdAt: 'desc' } },
          receipts: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
        },
      },
      events: { orderBy: { createdAt: 'desc' } },
      // ใบเบิกชดเชยที่ระบบออกให้เมื่อใช้เกินวงเงิน — ต้องมีปุ่มพาไปดูได้จากที่นี่
      reimbursementClaim: {
        select: { id: true, claimNo: true, amount: true, status: true, deletedAt: true },
      },
    },
  });

  if (!advance) notFound();

  /**
   * ข้ามบริษัทได้ไหม — ตัดสินจาก **ขอบเขตของสิทธิ์** ไม่ใช่ตำแหน่ง
   *
   * คนที่ถูกตั้งสิทธิ์ "ดูเงินทดรองจ่ายทุกบริษัท" ไว้ที่แท็บบัญชีและสิทธิ์ ต้องเปิด
   * รายการของบริษัทในเครือได้จริง — เดิมเช็คจากตำแหน่ง (owner/management) ทำให้
   * พนักงานที่ได้รับสิทธิ์ข้ามบริษัทเห็นรายการในหน้ารายการ (ซึ่งใช้ ownerScope ที่
   * อ่านขอบเขตถูกต้อง) แต่พอกดเข้าไปกลับเจอ 404
   *
   * owner/management ยังได้เหมือนเดิม เพราะค่าตั้งต้นของสองตำแหน่งนี้คือ 'all' อยู่แล้ว
   */
  const viewScope = scopeOf(session, 'advance.view');
  const crossCompany = viewScope === 'all';
  const isOwner = session.employeeId === advance.requesterId;
  // เจ้าของใบเห็นใบของตัวเองเสมอ แม้จะขอในนามบริษัทอื่นในเครือ
  if (!crossCompany && !isOwner && advance.companyId !== session.companyId) notFound();

  const costLines = (await listBusinessLines().catch(() => [])).map((l) => l.slug);
  const isApprover = can(session, 'advance.approve') || can(session, 'advance.pay');
  // ขอบเขต 'own' = เห็นทั้งบริษัทของตัวเอง (ผู้ตรวจสอบบัญชี) ไม่ต้องเป็นผู้เบิกหรือผู้อนุมัติ
  if (!crossCompany && viewScope !== 'own' && !isApprover && !isOwner) notFound();

  const actions = availableActions({ status: advance.status, role: session.role, isOwner, can });
  const summary = reconcile(advance);
  // ก่อนส่งบิล ยอดใช้จริงยังเป็นศูนย์ — ส่วนต่างที่คิดได้ตอนนั้นไม่มีความหมาย ยังไม่ต้องโชว์ขั้นส่วนต่าง
  const steps = stepsOf(advance, advance.clearingSubmittedAt ? summary.kind : 'match');
  /** ใบเบิกชดเชยที่ยังใช้งานอยู่ — ใบที่ถูกยกเลิกเพราะยอดไม่เกินแล้วไม่ต้องโชว์ */
  const claim = advance.reimbursementClaim?.deletedAt ? null : advance.reimbursementClaim;
  const clearing = clearingStatus(advance);
  const who = `${advance.requester?.firstName ?? ''} ${advance.requester?.lastName ?? ''}`.trim();

  /**
   * บิลแต่ละใบต้องมีลิงก์เปิดดู — presign ฝั่งเซิร์ฟเวอร์แล้วค่อยส่งลงไป
   *
   * บิลที่บันทึกก่อนมีตาราง receipts มีแต่คอลัมน์เดิมใบเดียว จึงแปลงให้อยู่ในรูป
   * รายการเหมือนกัน หน้าจอจะได้มีทางเดียวที่ต้องดูแล และบิลเก่ายังเปิดดูได้ตามปกติ
   */
  // 50 ทวิ ของรายการที่หัก ณ ที่จ่าย — ปุ่มในแถวบิลบอกว่าออกแล้วหรือยัง
  const whtItemIds = advance.items.filter((i) => Number(i.whtAmount ?? 0) > 0).map((i) => i.id);
  const whtCerts = whtItemIds.length
    ? await prisma.whtCertificate.findMany({
        where: { sourceType: 'advance_item', sourceId: { in: whtItemIds }, status: 'issued' },
        select: { id: true, bookNo: true, runNo: true, status: true, direction: true, sourceId: true },
      })
    : [];
  const items = advance.items.map((i) => {
    const files =
      i.receipts.length > 0
        ? i.receipts
        : i.receiptKey
          ? [{ id: null, fileKey: i.receiptKey, fileName: i.receiptName, mimeType: null }]
          : [];
    return {
      ...i,
      whtCerts: whtCerts.filter((c) => c.sourceId === i.id),
      receiptFiles: files.map((r) => ({
        id: r.id,
        fileKey: r.fileKey,
        fileName: r.fileName,
        mimeType: r.mimeType,
        sizeBytes: r.sizeBytes,
        url: resolveDownloadUrl(r.fileKey),
      })),
    };
  });
  const paidSlipUrl = resolveDownloadUrl(advance.paidSlipKey);
  const settlementSlipUrl = resolveDownloadUrl(advance.settlementSlipKey);

  // แก้บิลได้เฉพาะช่วงที่ยังไม่อนุมัติการเคลียร์ และต้องเป็นเจ้าของหรือผู้มีสิทธิ์ตรวจ
  const itemsEditable =
    ['advance_paid', 'pending_clearing_approval'].includes(advance.status) && (isOwner || isApprover);

  return (
    <div className="max-w-5xl">
      <Link
        href="/cash-advance"
        className="inline-flex items-center gap-1.5 text-sm text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-4"
      >
        <ArrowLeft size={15} /> กลับไปหน้าเงินทดรองจ่าย
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl font-bold tracking-tight tnum">{advance.requestNo}</h2>
            <StatusBadge
              status={ADVANCE_STATUS[advance.status]?.tone ?? 'draft'}
              label={ADVANCE_STATUS[advance.status]?.label ?? advance.status}
            />
          </div>
          <p className="mt-1 text-sm text-[var(--color-ink-soft)] max-w-2xl">{advance.purpose}</p>
          <CompanyHeading company={advance.company} label="เบิกในนามบริษัท" />
          <div className="mt-2">
            <CostCenterSelect
              type="advance"
              id={advance.id}
              value={advance.businessLine}
              lines={costLines}
              editable={
                can(session, 'advance.approve') ||
                can(session, 'advance.pay') ||
                (isOwner && ['draft', 'pending_advance_approval'].includes(advance.status))
              }
            />
          </div>
        </div>

        <AdvanceActions
          advanceId={advance.id}
          companyId={advance.companyId}
          actions={serialise(actions)}
          reconciliation={serialise(summary)}
          overspendReason={advance.overspendReason ?? ''}
        />
      </div>

      {/* ---- แถบความคืบหน้า ---- */}
      <ol className="flex flex-wrap items-center gap-2 mb-5 text-xs">
        {steps.map((step, index) => {
          const done = step.reached(advance);
          // ขั้นแรกที่ยังไม่ถึง = ขั้นที่รออยู่ตอนนี้ ไฮไลต์ให้เห็นว่าค้างตรงไหน
          const current = !done && steps.findIndex((x) => !x.reached(advance)) === index && !['rejected', 'cancelled'].includes(advance.status);
          return (
            <li key={step.key} className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ${
                  done
                    ? 'bg-[var(--color-brand)] text-white'
                    : current
                      ? 'bg-[var(--color-warn-soft)] text-[var(--color-warn)] font-semibold ring-1 ring-[var(--color-warn)]'
                      : 'bg-[var(--color-surface-muted)] text-[var(--color-ink-muted)]'
                }`}
              >
                <span className="tnum">{index + 1}</span> {step.label}
              </span>
              {index < steps.length - 1 ? (
                <span className="text-[var(--color-ink-muted)]">→</span>
              ) : null}
            </li>
          );
        })}
      </ol>

      {clearing?.overdue ? (
        <div className="flex items-start gap-3 rounded-lg border border-[var(--color-danger)] px-4 py-3 mb-5">
          <TriangleAlert size={18} className="text-[var(--color-danger)] shrink-0 mt-0.5" />
          <p className="text-sm">
            <span className="font-semibold">เลยกำหนดเคลียร์บิลมาแล้ว {clearing.days} วัน</span>
            {' — '}กำหนดคือ {formatDateTh(advance.clearingDueAt)} กรุณาแนบบิลและส่งเคลียร์ยอดโดยเร็ว
          </p>
        </div>
      ) : null}

      <div className="grid gap-5 md:grid-cols-2">
        <Card title="ผู้ขอเบิก">
          <dl className="space-y-2.5 text-sm">
            <Row label="ชื่อ" value={who} />
            <Row label="รหัสพนักงาน" value={advance.requester?.employeeCode} />
            <Row label="ตำแหน่ง" value={advance.requester?.position ?? '-'} />
            <Row label="วันที่คาดว่าจะใช้เงิน" value={formatDateTh(advance.expectedUseDate)} />
            <Row
              label="ยื่นเมื่อ"
              value={advance.submittedAt ? formatDateTimeTh(advance.submittedAt) : 'ยังไม่ได้ยื่น'}
            />
          </dl>
        </Card>

        <Card title="สรุปยอด">
          <dl className="space-y-2.5 text-sm">
            <Row
              label="ยอดที่ขอเบิก"
              value={<span className="font-semibold text-base tnum">{formatBaht(advance.requestedAmount)}</span>}
            />
            <Row
              label="ใช้จ่ายจริง"
              value={items.length > 0 ? formatBaht(advance.spentAmount) : 'ยังไม่ได้เคลียร์'}
            />
            {items.length > 0 ? (
              <>
                <div className="divider" />
                <Row
                  label={summary.label}
                  value={
                    <span
                      className={`font-semibold ${
                        summary.kind === 'match'
                          ? 'text-[var(--color-ok)]'
                          : summary.kind === 'refund'
                            ? 'text-[var(--color-warn)]'
                            : 'text-[var(--color-danger)]'
                      }`}
                    >
                      {summary.kind === 'match' ? '—' : formatBaht(Math.abs(summary.difference))}
                    </span>
                  }
                />
                <p className="text-xs text-[var(--color-ink-muted)]">{summary.detail}</p>
              </>
            ) : null}
          </dl>

          {advance.overspendReason ? (
            <div className="mt-4 rounded-lg border border-[var(--color-warn)]/40 bg-[var(--color-warn-soft)] px-3 py-2.5">
              <p className="text-xs font-semibold mb-1 text-[var(--color-warn)]">
                เหตุผลที่เบิกเกินวงเงิน
              </p>
              <p className="text-sm whitespace-pre-line">{advance.overspendReason}</p>
            </div>
          ) : null}

          {/* พาไปที่ใบตั้งเบิกตรง ๆ — คนที่ต้องจ่ายเงินคืนไม่ต้องไปค้นในหน้าเบิกจ่ายเอง */}
          {claim ? (
            <Link
              href={`/finance/${claim.id}`}
              className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] px-3 py-2.5 hover:border-[var(--color-brand)]"
            >
              <span className="min-w-0">
                <span className="block text-sm font-medium text-[var(--color-brand)]">
                  ดูใบแจ้งหนี้ส่วนเกิน
                </span>
                <span className="block text-xs text-[var(--color-ink-muted)] tnum">
                  {claim.claimNo} · {formatBaht(claim.amount)} · {EXPENSE_STATUS_LABEL[claim.status] ?? claim.status}
                </span>
              </span>
              <ChevronRight size={16} className="shrink-0 text-[var(--color-ink-muted)]" />
            </Link>
          ) : null}

          {advance.rejectReason ? (
            <div className="mt-4 rounded-lg bg-[var(--color-surface-muted)] px-3 py-2.5">
              <p className="text-xs font-semibold mb-1">เหตุผลล่าสุด</p>
              <p className="text-sm">{advance.rejectReason}</p>
            </div>
          ) : null}
        </Card>

        <Card title="การอนุมัติและการโอนเงิน" className="md:col-span-2">
          <dl className="grid gap-x-8 gap-y-2.5 text-sm sm:grid-cols-2">
            <Row
              label="อนุมัติการเบิกโดย"
              value={
                advance.approvedBy
                  ? `${advance.approvedBy.fullName} · ${formatDateTimeTh(advance.approvedAt)}`
                  : 'ยังไม่ได้อนุมัติ'
              }
            />
            <Row
              label="โอนเงินทดรองโดย"
              value={
                advance.paidBy
                  ? `${advance.paidBy.fullName} · ${formatDateTimeTh(advance.paidAt)}`
                  : 'ยังไม่ได้โอน'
              }
            />
            {advance.paidAt ? (
              <>
                <Row label="วิธีจ่าย" value={PAY_METHOD_LABEL[advance.paidMethod] ?? advance.paidMethod} />
                <Row label="เลขอ้างอิง" value={advance.paidRef ?? '-'} />
                <Row
                  label="กำหนดเคลียร์บิล"
                  value={
                    <>
                      {formatDateTh(advance.clearingDueAt)}
                      {clearing ? (
                        <span
                          className={`ml-2 ${
                            clearing.overdue ? 'text-[var(--color-danger)]' : 'text-[var(--color-ink-muted)]'
                          }`}
                        >
                          ({clearing.label})
                        </span>
                      ) : null}
                    </>
                  }
                />
                <Row
                  label="สลิปโอนเงินทดรอง"
                  value={
                    paidSlipUrl ? (
                      <SlipLink href={paidSlipUrl} />
                    ) : advance.paidMethod === 'cash' ? (
                      <span className="text-[var(--color-ink-muted)]">จ่ายเงินสด — ไม่มีสลิปโอน</span>
                    ) : (
                      '-'
                    )
                  }
                />
              </>
            ) : null}
            {advance.clearingApprovedBy ? (
              <Row
                label="ตรวจบิลโดย"
                value={`${advance.clearingApprovedBy.fullName} · ${formatDateTimeTh(advance.clearingApprovedAt)}`}
              />
            ) : null}
            {/* สลิปคืนเงินที่ผู้เคลียร์บิลแนบมาต้องเห็นตั้งแต่ก่อนปิด — การเงินใช้เทียบกับยอดเข้าบัญชี */}
            {advance.settledAt || advance.settlementSlipKey ? (
              <>
                <Row
                  label="กระทบยอดเมื่อ"
                  value={advance.settledAt ? formatDateTimeTh(advance.settledAt) : 'ผู้เคลียร์บิลแนบสลิปแล้ว — รอการเงินตรวจรับ'}
                />
                <Row label="เลขอ้างอิงส่วนต่าง" value={advance.settlementRef ?? '-'} />
                <Row
                  label="สลิปกระทบยอด"
                  value={settlementSlipUrl ? <SlipLink href={settlementSlipUrl} /> : '-'}
                />
              </>
            ) : null}
          </dl>
        </Card>

        <Card title={`บิลที่นำมาเคลียร์ (${items.length})`} className="md:col-span-2">
          <ClearingItems
            advanceId={advance.id}
            companyId={advance.companyId}
            items={serialise(items)}
            editable={itemsEditable}
            requestedAmount={Number(advance.requestedAmount)}
            spentAmount={Number(advance.spentAmount)}
            canReview={can(session, 'advance.review')}
            // ออก 50 ทวิ ได้เมื่อเงินทดรองโอนแล้ว (มีการจ่ายจริง)
            canIssueWht={can(session, 'wht.issue') && Boolean(advance.paidAt)}
          />
        </Card>

        <Card title={`ประวัติการดำเนินการ (${advance.events.length})`} className="md:col-span-2" bodyClass="">
          {advance.events.length === 0 ? (
            <EmptyState icon="History" title="ยังไม่มีประวัติ" />
          ) : (
            <ul className="divide-y divide-[var(--color-line)]">
              {advance.events.map((e) => (
                <li key={e.id} className="px-4 py-3 flex items-start gap-3">
                  <span className="w-2 h-2 rounded-full bg-[var(--color-brand)] mt-1.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <span className="font-medium">
                        {ADVANCE_ACTIONS[e.action]?.label ?? actionLabel(e.action)}
                      </span>
                      {e.fromStatus && e.toStatus ? (
                        <span className="text-[var(--color-ink-muted)]">
                          {' '}
                          · {ADVANCE_STATUS[e.fromStatus]?.short ?? e.fromStatus} →{' '}
                          {ADVANCE_STATUS[e.toStatus]?.short ?? e.toStatus}
                        </span>
                      ) : null}
                    </p>
                    {e.reason ? (
                      <p className="text-sm text-[var(--color-ink-soft)] mt-0.5">{e.reason}</p>
                    ) : null}
                    <p className="text-xs text-[var(--color-ink-muted)] mt-0.5">
                      {e.actorName ?? 'ระบบ'} · {formatDateTimeTh(e.createdAt)}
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

function actionLabel(action) {
  return { create: 'สร้างรายการ' }[action] ?? action;
}

function Row({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-[var(--color-ink-muted)] shrink-0">{label}</dt>
      <dd className="text-end">{value ?? '-'}</dd>
    </div>
  );
}
