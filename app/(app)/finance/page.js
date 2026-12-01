import Link from 'next/link';
import { listBusinessLines } from '@/lib/business/registry';
import { Paperclip } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession, ownerScope } from '@/lib/session';
import { can } from '@/lib/rbac';
import { PageHeader, Card, Stat, StatusBadge, EmptyState } from '@/components/ui';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import { canDeleteRecords } from '@/lib/record-delete';
import { formatBaht, formatDateTh } from '@/lib/thai';
import { EXPENSE_CATEGORY, EXPENSE_STATUS_LABEL, summariseClaims } from '@/lib/expense';
import { resolveCompanyFilter, withOwnRecords, viewingCompanyId } from '@/lib/company-filter';
import { serialise } from '@/lib/json';
import { resolveDownloadUrl } from '@/lib/storage';
import { EXCLUDE_REIMBURSEMENT } from '@/lib/advance-reimbursement';
import ReceiptPeek from './ReceiptPeek';
import CompanyFilter from '@/components/CompanyFilter';
import ExportButton from '@/components/ExportButton';
import ExpenseCreate from './ExpenseCreate';
import AdvanceReceipts from './AdvanceReceipts';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'เบิกจ่าย' };

export default async function FinancePage({ searchParams }) {
  const session = await getSession();
  // สายธุรกิจที่เปิดใช้งาน — ตัวเลือก "เป็นต้นทุนของธุรกิจ" ในฟอร์ม (บวกออฟฟิศเสมอ)
  const costLines = (await listBusinessLines().catch(() => [])).map((l) => l.slug);
  const canDelete = await canDeleteRecords(session);
  const filter = await resolveCompanyFilter(session, 'expense.view', await searchParams);
  const scope = { ...withOwnRecords(ownerScope(session, 'expense.view'), session, 'employeeId'), ...filter.where };
  // บริษัทในเครือที่ขอในนามได้ — ตั้งต้นเป็นบริษัทที่เลือกไว้บนแถบบนสุด ไม่ได้เลือก = บริษัทของผู้ขอ
  const pickable = await prisma.company.findMany({
    where: { isActive: true },
    select: { id: true, code: true, name: true, vatRegistered: true },
    orderBy: { code: 'asc' },
  });
  const viewing = await viewingCompanyId(session, 'expense.view');
  const defaultCompanyId = pickable.some((c) => c.id === viewing) ? viewing : session.companyId;

  const isApprover = can(session, 'expense.approve');

  const [claims, groups, advanceItems] = await Promise.all([
    prisma.expenseClaim.findMany({
      where: scope,
      include: {
        employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
        approvedBy: { select: { fullName: true } },
        // ใบเสร็จทั้งชุด — คลิปหนีบในตารางเปิดดูได้เลยโดยไม่ต้องเข้าหน้ารายละเอียด
        receipts: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
        // บริษัทที่เบิกในนาม — ใบที่เบิกข้ามบริษัทในเครือต้องดูออกจากรายการ
        company: { select: { code: true, colorHex: true } },
      },
      orderBy: [{ claimDate: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    }),
    prisma.expenseClaim.groupBy({
      by: ['status'],
      // ใบเบิกชดเชยส่วนเกินเงินทดรองไม่ใช่ค่าใช้จ่ายก้อนใหม่ — กันออกจากยอดสรุป
      // ด้วยเหตุผลเดียวกับบิลเงินทดรองด้านล่าง (ดู EXCLUDE_REIMBURSEMENT)
      where: { ...scope, ...EXCLUDE_REIMBURSEMENT },
      _sum: { amount: true },
      _count: { _all: true },
    }),

    /**
     * บิลที่พนักงานเอามาเคลียร์เงินทดรองจ่าย
     *
     * ทีมบัญชีต้องเห็นใบเสร็จทุกใบของบริษัทในที่เดียว ไม่ใช่ต้องไล่เปิดทีละคำขอ
     * ในโมดูลเงินทดรอง — แต่ **ไม่รวมยอดเข้ากับใบเบิกจ่าย** เพราะเป็นเงินคนละก้อน:
     * เงินทดรองบริษัทจ่ายออกไปแล้วตอนโอนให้พนักงาน ส่วนใบเบิกจ่ายคือเงินที่พนักงาน
     * ออกไปก่อนแล้วรอรับคืน การเอามาบวกกันจะทำให้ค่าใช้จ่ายของบริษัทถูกนับสองรอบ
     */
    prisma.cashAdvanceItem.findMany({
      /**
       * ต้องเขียน deletedAt: null เองตรงนี้ — ตัวกรองกลางใน lib/db.js เติมให้เฉพาะ
       * เงื่อนไขชั้นบนสุดของตารางที่ถาม และ CashAdvanceItem ไม่ได้ soft delete
       * (บิลลบทีละใบไม่ได้) เงื่อนไข advance ที่ซ้อนอยู่จึงไม่มีใครเติมให้
       * ถ้าไม่ใส่ บิลของคำขอที่ถูกลบไปแล้วจะยังโผล่อยู่หน้านี้ทั้งที่คำขอหายไปแล้ว
       */
      where: {
        advance: {
          deletedAt: null,
          ...ownerScope(session, 'advance.view', 'requesterId'),
          ...filter.where,
        },
      },
      include: {
        receipts: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
        advance: {
          select: {
            id: true,
            requestNo: true,
            status: true,
            purpose: true,
            requester: { select: { firstName: true, lastName: true, nickname: true } },
          },
        },
      },
      orderBy: [{ spentDate: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    }),
  ]);

  const s = summariseClaims(groups);
  const advanceTotal = advanceItems.reduce((sum, item) => sum + Number(item.amount), 0);

  /**
   * ลิงก์เปิดดูบิล — presign ฝั่งเซิร์ฟเวอร์ (lib/storage ทำงานฝั่งเซิร์ฟเวอร์อย่างเดียว)
   *
   * บิลที่บันทึกก่อนมีตาราง receipts มีแต่คอลัมน์เดิมใบเดียว จึงแปลงให้อยู่ในรูปรายการ
   * เหมือนกัน หน้าจอจะได้มีทางเดียวที่ต้องดูแล
   */
  const advanceRows = advanceItems.map((item) => {
    const files =
      item.receipts.length > 0
        ? item.receipts
        : item.receiptKey
          ? [{ fileKey: item.receiptKey, fileName: item.receiptName, mimeType: null }]
          : [];
    return {
      ...item,
      receipts: undefined,
      receiptFiles: files.map((r) => ({
        url: resolveDownloadUrl(r.fileKey),
        fileName: r.fileName,
        mimeType: r.mimeType,
      })),
    };
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="เบิกจ่าย"
        description={
          isApprover
            ? 'คำขอเบิกจ่ายของพนักงานในบริษัท — เปิดใบเพื่อดูใบเสร็จก่อนอนุมัติ'
            : 'คำขอเบิกจ่ายของคุณและสถานะการอนุมัติ'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <CompanyFilter companies={serialise(filter.companies)} value={filter.companyId} />
            <ExportButton type="expenses" />
            <ExpenseCreate costLines={costLines} companies={serialise(pickable)} defaultCompanyId={defaultCompanyId} />
          </div>
        }
      />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat
          label="รออนุมัติ"
          value={formatBaht(s.pending.amount, { decimals: 0 })}
          sub={`${s.pending.count} รายการ`}
          icon="Clock"
          tone="warn"
        />
        <Stat
          label="อนุมัติแล้ว รอจ่าย"
          value={formatBaht(s.approved.amount, { decimals: 0 })}
          sub={`${s.approved.count} รายการ`}
          icon="CircleCheck"
          tone="ok"
        />
        <Stat
          label="จ่ายแล้ว"
          value={formatBaht(s.paid.amount, { decimals: 0 })}
          sub={`${s.paid.count} รายการ`}
          icon="Banknote"
          tone="brand"
        />
        <Stat
          label="ไม่อนุมัติ"
          value={formatBaht(s.rejected.amount, { decimals: 0 })}
          sub={`${s.rejected.count} รายการ`}
          icon="CircleX"
          tone="danger"
        />
      </div>

      <Card title={`รายการเบิกจ่าย (${claims.length})`} bodyClass="">
        {claims.length === 0 ? (
          <EmptyState
            icon="Receipt"
            title="ยังไม่มีคำขอเบิกจ่าย"
            description="กดปุ่ม ยื่นเบิกจ่าย ด้านบนเพื่อเริ่มใบแรก"
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>เลขที่</th>
                  <th>ผู้เบิก</th>
                  <th>รายการ</th>
                  <th>หมวด</th>
                  <th className="num">จำนวนเงิน</th>
                  <th>วันที่</th>
                  <th>สถานะ</th>
                  {canDelete ? <th style={{ width: '2.5rem' }} /> : null}
                </tr>
              </thead>
              <tbody>
                {claims.map((c) => (
                  <tr key={c.id}>
                    <td className="tnum">
                      <Link href={`/finance/${c.id}`} className="text-[var(--color-brand)] font-medium">
                        {c.claimNo}
                      </Link>
                      {c.company ? (
                        <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">
                          <span className="inline-block w-1.5 h-1.5 rounded-full me-1" style={{ background: c.company.colorHex ?? '#94A3B8' }} />
                          {c.company.code}
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap">
                      {c.employee?.nickname || `${c.employee?.firstName} ${c.employee?.lastName}`}
                    </td>
                    <td className="max-w-72">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate">{c.title}</span>
                        <ReceiptPeek
                          claimNo={c.claimNo}
                          receipts={serialise(
                            c.receipts.map((r) => ({
                              url: resolveDownloadUrl(r.fileKey),
                              fileName: r.fileName,
                              mimeType: r.mimeType,
                            }))
                          )}
                        />
                      </span>
                    </td>
                    <td>
                      <span className="badge badge-neutral">
                        {EXPENSE_CATEGORY[c.category]?.label ?? c.category}
                      </span>
                    </td>
                    <td className="num tnum font-medium">{formatBaht(c.amount)}</td>
                    <td className="whitespace-nowrap">{formatDateTh(c.claimDate)}</td>
                    <td>
                      <StatusBadge status={c.status} label={EXPENSE_STATUS_LABEL[c.status]} />
                    </td>
                    {canDelete ? (
                      <td className="text-end">
                        <DeleteRecordButton type="expense_claim" id={c.id} name="ใบเบิกจ่ายนี้" />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ---- ใบเสร็จจากเงินทดรองจ่าย — รวมไว้ให้บัญชีเห็นครบในที่เดียว ---- */}
      {advanceItems.length > 0 ? (
        <AdvanceReceipts items={serialise(advanceRows)} total={advanceTotal} />
      ) : null}
    </div>
  );
}
