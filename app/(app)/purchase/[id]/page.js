import Link from 'next/link';
import CompanyHeading from '@/components/CompanyHeading';
import CostCenterSelect from '@/components/CostCenterSelect';
import { listBusinessLines } from '@/lib/business/registry';
import { notFound } from 'next/navigation';
import { ArrowLeft, FileDown, PackagePlus, Pencil } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import { Card, StatusBadge } from '@/components/ui';
import { formatBaht, formatDateTh, formatDateTimeTh } from '@/lib/thai';
import {
  PURCHASE_STATUS_LABEL,
  PURCHASE_STATUS_TONE,
  PRIORITY_LABEL,
  PRIORITY_TONE,
  availableActions,
  PURCHASE_VAT_MODES,
  purchaseCategoryLabel,
  paymentDueState,
  isStockCategory,
  isNewPurchaseItem,
} from '@/lib/purchase';
import PurchaseActions from './PurchaseActions';
import { resolveRequesterId } from '@/lib/purchase-input';
import SlipLink from '@/components/SlipLink';
import { resolveDownloadUrl } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'รายละเอียดใบขอซื้อ' };

const ACTION_LABEL = {
  create: 'สร้างใบ',
  submit: 'ส่งขออนุมัติ',
  approve: 'อนุมัติ',
  reject: 'ไม่อนุมัติ',
  revert: 'ยกเลิกการอนุมัติ',
  cancel: 'ยกเลิกใบ',
  order: 'สั่งซื้อแล้ว',
  receive: 'รับของแล้ว',
  update: 'แก้ไข',
};

export default async function PurchaseDetailPage({ params }) {
  const { id } = await params;
  // id ที่ไม่ใช่รูปแบบ uuid แปลว่าไม่มีของชิ้นนี้ — ต้องเป็น 404 ไม่ใช่ 500 จาก PostgreSQL
  if (!isUuid(id)) notFound();
  const session = await getSession();

  const row = await prisma.purchaseRequest.findUnique({
    where: { id },
    include: {
      company: { select: { code: true, name: true, colorHex: true } },
      requester: { select: { id: true, firstName: true, lastName: true, nickname: true, employeeCode: true, position: true } },
      department: { select: { name: true } },
      approvedBy: { select: { fullName: true } },
      items: { orderBy: { sortOrder: 'asc' } },
      events: { orderBy: { createdAt: 'desc' } },
    },
  });

  if (!row || row.deletedAt) notFound();
  const crossCompany = session.role === 'owner' || session.role === 'management';
  // อ่านรหัสพนักงานซ้ำจากฐานข้อมูล — บัญชีที่เพิ่งผูกกับพนักงานหลังล็อกอิน session ยังไม่รู้
  const isRequester = (await resolveRequesterId(session)) === row.requesterId;
  // ร่างเป็นของผู้ขอคนเดียว — คนอื่น (รวมผู้อนุมัติและเจ้าของบริษัท) เห็นเมื่อส่งขออนุมัติแล้วเท่านั้น
  if (row.status === 'draft' && !isRequester) notFound();
  const editable = row.status === 'draft' && isRequester;
  // ผู้ขอเห็นใบของตัวเองเสมอ แม้จะขอในนามบริษัทอื่นในเครือ
  if (!crossCompany && !isRequester && row.companyId !== session.companyId) notFound();

  const costLines = (await listBusinessLines().catch(() => [])).map((l) => l.slug);
  if (!crossCompany && !can(session, 'purchase.approve') && !isRequester) notFound();

  const actions = availableActions({ status: row.status, role: session.role, isRequester, can });
  const who = `${row.requester?.firstName ?? ''} ${row.requester?.lastName ?? ''}`.trim();
  const due = paymentDueState(row);

  // สินค้าในคลังที่รายการผูกไว้ — โชว์รหัสและยอดคงเหลือปัจจุบันให้ผู้อนุมัติเห็นว่ายังมีของอยู่เท่าไร
  const linkedIds = row.items.map((i) => i.inventoryItemId).filter(Boolean);
  const stock = new Map(
    linkedIds.length
      ? (
          await prisma.inventoryItem.findMany({
            where: { id: { in: linkedIds } },
            select: { id: true, sku: true, quantity: true, unit: true, tracksStock: true },
          })
        ).map((s) => [s.id, s])
      : []
  );

  return (
    <div className="max-w-5xl">
      <Link
        href="/purchase"
        className="inline-flex items-center gap-1.5 text-sm text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-4"
      >
        <ArrowLeft size={15} /> กลับไปหน้าใบขอซื้อ
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl font-bold tracking-tight tnum">{row.prNumber}</h2>
            <StatusBadge status={PURCHASE_STATUS_TONE[row.status]} label={PURCHASE_STATUS_LABEL[row.status]} />
            <span className={`badge ${PRIORITY_TONE[row.priority]}`}>{PRIORITY_LABEL[row.priority]}</span>
            {row.category ? <span className="badge badge-brand">{purchaseCategoryLabel(row.category)}</span> : null}
            {due && due.days <= 3 ? <span className={`badge ${due.tone}`}>{due.label}</span> : null}
          </div>
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">{row.title}</p>
          <CompanyHeading company={row.company} label="ขอซื้อในนามบริษัท" />
          <div className="mt-2">
            <CostCenterSelect
              type="purchase"
              id={row.id}
              value={row.businessLine}
              lines={costLines}
              editable={can(session, 'purchase.approve') || (isRequester && ['draft', 'pending'].includes(row.status))}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-start gap-2">
          {editable ? (
            <Link href={`/purchase/${row.id}/edit`} className="btn btn-secondary btn-sm">
              <Pencil size={15} /> แก้ไข
            </Link>
          ) : null}
          <PurchaseActions id={row.id} companyId={row.companyId} actions={serialise(actions)} />
        </div>
        {/* ใบสั่งซื้อส่งผู้ขาย — บันทึกเป็น PDF ได้เมื่ออนุมัติแล้ว */}
        {['approved', 'ordered', 'received'].includes(row.status) ? (
          <Link href={`/purchase/${row.id}/print`} target="_blank" className="btn btn-secondary btn-sm mt-2">
            <FileDown size={15} /> ใบสั่งซื้อ (บันทึกเป็น PDF ส่งผู้ขาย)
          </Link>
        ) : null}
        {/* ของเข้าคลัง: สต็อกเพิ่มผ่านใบรับสินค้าเท่านั้น — ปุ่มนี้เติมรายการจากใบขอซื้อให้ */}
        {['approved', 'ordered', 'received'].includes(row.status) &&
        row.companyId === session.companyId &&
        can(session, 'receiving.manage') &&
        (row.items.some((i) => i.inventoryItemId) || isStockCategory(row.category)) ? (
          <Link href={`/purchases/new?fromPr=${row.id}`} className="btn btn-secondary btn-sm mt-2">
            <PackagePlus size={15} /> สร้างใบรับสินค้า (เพิ่มสต็อก)
          </Link>
        ) : null}
      </div>

      {editable ? (
        <div className="mb-5 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-muted)] px-4 py-3 text-sm">
          <p className="font-medium">ใบนี้ยังเป็นร่าง — ผู้อนุมัติยังไม่เห็น</p>
          <p className="text-[var(--color-ink-soft)] mt-0.5">กด “แก้ไข” เพื่อแก้รายละเอียดได้ไม่จำกัดครั้ง พร้อมแล้วค่อยกด “ส่งขออนุมัติ”</p>
        </div>
      ) : null}

      <div className="grid gap-5 md:grid-cols-2">
        <Card title="ผู้ขอซื้อ">
          <dl className="space-y-2.5 text-sm">
            <Row label="ชื่อ" value={who} />
            <Row label="รหัสพนักงาน" value={row.requester?.employeeCode} />
            <Row label="ตำแหน่ง" value={row.requester?.position ?? '-'} />
            <Row label="แผนก" value={row.department?.name ?? '-'} />
            <Row label="ยื่นเมื่อ" value={row.submittedAt ? formatDateTimeTh(row.submittedAt) : 'ยังไม่ได้ยื่น'} />
            <Row label="ต้องการภายใน" value={row.neededBy ? formatDateTh(row.neededBy) : '-'} />
            <Row
              label="กำหนดจ่ายเงิน"
              value={row.paymentDueDate ? `${formatDateTh(row.paymentDueDate)}${due ? ` · ${due.label}` : ''}` : '-'}
            />
            <Row label="ผู้ขายที่แนะนำ" value={row.suggestedSupplier ?? '-'} />
          </dl>
        </Card>

        <Card title="สรุปยอด">
          <dl className="space-y-2.5 text-sm">
            {/* ผู้อนุมัติต้องรู้ว่าตัวเลขนี้คิด VAT แบบไหน ไม่งั้นการบังคับให้ผู้ขอเลือก
                ก็ไม่ได้ช่วยอะไร — ใบเก่าที่ออกก่อนมีช่องนี้จะไม่มีป้าย */}
            <Row
              label="รวมเป็นเงิน"
              value={
                <span className="inline-flex items-center gap-1.5">
                  {formatBaht(row.subtotal)}
                  {row.vatMode ? (
                    <span className="badge badge-neutral">{PURCHASE_VAT_MODES[row.vatMode]?.label ?? row.vatMode}</span>
                  ) : null}
                </span>
              }
            />
            <Row label="ภาษีมูลค่าเพิ่ม" value={formatBaht(row.vatAmount)} />
            <div className="divider" />
            <Row
              label="รวมทั้งสิ้น"
              value={<span className="font-semibold text-base">{formatBaht(row.totalAmount)}</span>}
            />
            {row.approvedBy ? (
              <Row label="อนุมัติโดย" value={`${row.approvedBy.fullName} · ${formatDateTimeTh(row.approvedAt)}`} />
            ) : null}
          </dl>
        </Card>

        {/* หลักฐานบังคับ: สั่งซื้อ = สลิปโอน · รับของ = ใบเสร็จ (ถอยสถานะกลับเพื่อแนบใหม่ได้) */}
        {['approved', 'ordered', 'received'].includes(row.status) ? (
          <Card title="หลักฐานการจ่ายเงินและรับของ" className="md:col-span-2">
            <dl className="grid gap-3 sm:grid-cols-2 text-sm">
              <div>
                <dt className="text-xs text-[var(--color-ink-muted)]">สลิปการโอนเงิน (ตอนสั่งซื้อ)</dt>
                <dd className="mt-0.5">
                  {row.paymentSlipKey ? (
                    <>
                      <SlipLink href={resolveDownloadUrl(row.paymentSlipKey)} name={row.paymentSlipName ?? 'สลิปการโอนเงิน'} />
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        {row.orderedAt ? formatDateTimeTh(row.orderedAt) : ''}
                        {row.paymentRef ? ` · อ้างอิง ${row.paymentRef}` : ''}
                      </span>
                    </>
                  ) : row.status === 'approved' ? (
                    <span className="text-[var(--color-ink-muted)]">แนบตอนกด “บันทึกว่าสั่งซื้อ/โอนเงินแล้ว”</span>
                  ) : (
                    <span className="text-[var(--color-warn)]">ยังไม่มีสลิป — กด “ถอยกลับ: ยังไม่ได้สั่งซื้อ” แล้วสั่งซื้อใหม่พร้อมแนบสลิป</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--color-ink-muted)]">ใบเสร็จรับเงิน (ตอนรับของ/รับบริการ)</dt>
                <dd className="mt-0.5">
                  {row.receiptKey ? (
                    <>
                      <SlipLink href={resolveDownloadUrl(row.receiptKey)} name={row.receiptName ?? 'ใบเสร็จรับเงิน'} />
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        {row.receivedAt ? formatDateTimeTh(row.receivedAt) : ''}
                      </span>
                    </>
                  ) : row.status === 'received' ? (
                    <span className="text-[var(--color-warn)]">ยังไม่มีใบเสร็จ — กด “ถอยกลับ: ยังไม่ได้รับของ” แล้วบันทึกรับของใหม่พร้อมแนบใบเสร็จ</span>
                  ) : (
                    <span className="text-[var(--color-ink-muted)]">แนบตอนกด “บันทึกว่ารับของ/รับบริการแล้ว”</span>
                  )}
                </dd>
              </div>
            </dl>
          </Card>
        ) : null}

        <Card title="เหตุผลความจำเป็น" className="md:col-span-2">
          {row.justification ? (
            <p className="text-sm whitespace-pre-wrap text-[var(--color-ink-soft)]">{row.justification}</p>
          ) : (
            <p className="text-sm text-[var(--color-ink-muted)]">ไม่ได้ระบุ</p>
          )}
          {row.decisionReason ? (
            <div className="mt-4 rounded-lg bg-[var(--color-surface-muted)] px-3 py-2.5">
              <p className="text-xs font-semibold mb-1">เหตุผลของการตัดสินใจล่าสุด</p>
              <p className="text-sm">{row.decisionReason}</p>
            </div>
          ) : null}
        </Card>

        <Card title={`รายการที่ขอซื้อ (${row.items.length})`} className="md:col-span-2" bodyClass="">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>รายการ</th>
                  <th className="num">จำนวน</th>
                  <th>หน่วย</th>
                  <th className="num">ราคา/หน่วย</th>
                  <th className="num">รวม</th>
                </tr>
              </thead>
              <tbody>
                {row.items.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <span className="font-medium">{i.name}</span>
                      {isNewPurchaseItem(row.category, i) ? (
                        <span className="block text-xs text-[var(--color-ink-muted)]">
                          <span className="badge badge-info text-[0.625rem] py-0 me-1.5">สินค้าใหม่</span>
                          ยังไม่มีในคลัง — เพิ่มรหัสสินค้าตอนรับของ
                        </span>
                      ) : null}
                      {stock.get(i.inventoryItemId) ? (
                        <span className="block text-xs text-[var(--color-ink-muted)] tnum">
                          <span className="badge badge-ok text-[0.625rem] py-0 me-1.5">{stock.get(i.inventoryItemId).sku}</span>
                          {stock.get(i.inventoryItemId).tracksStock
                            ? `คงเหลือในคลัง ${Number(stock.get(i.inventoryItemId).quantity).toLocaleString('th-TH')} ${stock.get(i.inventoryItemId).unit}`
                            : 'ไม่ตัดสต็อก'}
                        </span>
                      ) : null}
                      {i.spec ? (
                        <span className="block text-xs text-[var(--color-ink-muted)]">{i.spec}</span>
                      ) : null}
                    </td>
                    <td className="num tnum">{Number(i.quantity)}</td>
                    <td>{i.unitLabel}</td>
                    <td className="num tnum">{formatBaht(i.unitPrice)}</td>
                    <td className="num tnum font-medium">{formatBaht(i.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title={`ประวัติการดำเนินการ (${row.events.length})`} className="md:col-span-2" bodyClass="">
          <ul className="divide-y divide-[var(--color-line)]">
            {row.events.map((e) => (
              <li key={e.id} className="px-4 py-3 flex items-start gap-3">
                <span className="w-2 h-2 rounded-full bg-[var(--color-brand)] mt-1.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm">
                    <span className="font-medium">{ACTION_LABEL[e.action] ?? e.action}</span>
                    {e.fromStatus && e.toStatus ? (
                      <span className="text-[var(--color-ink-muted)]">
                        {' '}
                        · {PURCHASE_STATUS_LABEL[e.fromStatus] ?? e.fromStatus} →{' '}
                        {PURCHASE_STATUS_LABEL[e.toStatus] ?? e.toStatus}
                      </span>
                    ) : null}
                  </p>
                  {e.reason ? <p className="text-sm text-[var(--color-ink-soft)] mt-0.5">{e.reason}</p> : null}
                  <p className="text-xs text-[var(--color-ink-muted)] mt-0.5">
                    {e.actorName ?? 'ระบบ'} · {formatDateTimeTh(e.createdAt)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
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
