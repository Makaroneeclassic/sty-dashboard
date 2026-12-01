import Link from 'next/link';
import { getSession, crossCompany, scopeOf } from '@/lib/session';
import { can } from '@/lib/rbac';
import { currentCompanyView } from '@/lib/company-filter';
import { PageHeader, Card, Stat, EmptyState } from '@/components/ui';
import { formatBaht } from '@/lib/thai';
import { parseAccountingRange, parseCategories, rangeQuery } from '@/lib/accounting-shared';
import { allowedCategories, loadAccounting, summarise, findIssues, attachments, documentEntries, accrualSummary } from '@/lib/accounting';
import AccountingToolbar from './AccountingToolbar';
import CompanySwitcher from '@/components/CompanySwitcher';
import BankStatements from './BankStatements';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ผู้ตรวจบัญชี' };

const TONE = { danger: 'text-[var(--color-danger)]', warn: 'text-[var(--color-warn)]', info: 'text-[var(--color-info)]' };
const PAYROLL_STATUS = { open: 'ยังเปิด', locked: 'ปิดรอบแล้ว', paid: 'จ่ายแล้ว' };
const baht = (v) => formatBaht(v ?? 0);

/**
 * ห้องผู้ตรวจบัญชี
 *
 * รวมทุกอย่างที่ต้องใช้ตอนปิดงบรายเดือนไว้หน้าเดียว: สรุปตัวเลขทุกหมวด
 * รายการที่เอกสารไม่ครบ และปุ่มดาวน์โหลดเอกสารทั้งชุด — เดิมผู้ตรวจต้องไล่เปิด
 * ห้าหกเมนูแล้วกดดูใบเสร็จทีละใบ
 *
 * ช่วงเวลาและหมวดอยู่ใน URL — ส่งลิงก์ "ชุดเอกสารเดือนกันยายน" ให้กันได้ตรง ๆ
 * บริษัทมาจากตัวเลือกบนแถบบนสุดเหมือนหน้าอื่นทั้งหมด
 */
export default async function AccountingPage({ searchParams }) {
  const sp = await searchParams;
  const session = await getSession();

  if (!can(session, 'accounting.view')) {
    return (
      <Card>
        <EmptyState icon="Lock" title="ไม่มีสิทธิ์เข้าหน้านี้" description="ติดต่อเจ้าของระบบเพื่อขอสิทธิ์ห้องผู้ตรวจบัญชี" />
      </Card>
    );
  }

  const range = parseAccountingRange(sp ?? {});
  const allowed = allowedCategories(session);
  const categories = parseCategories(sp?.cats).filter((k) => allowed.some((c) => c.key === k));

  const [data, view, accrual] = await Promise.all([
    loadAccounting(session, range, categories),
    currentCompanyView(session, 'accounting.view'),
    categories.includes('sales') ? accrualSummary(session, range) : null,
  ]);
  const s = summarise(data);
  const issues = findIssues(data);
  const fileCount = attachments(data).length;
  const docCount = documentEntries(data).length;
  const scopeLabel =
    view.companies.find((c) => c.id === view.companyId)?.name ??
    (view.companies.length > 1 ? `ทุกบริษัทในเครือ (${view.companies.length})` : 'บริษัทของคุณ');
  const q = rangeQuery(range);

  // สเตทเม้น: ทุกบริษัทในเครือเมื่อสิทธิ์อัปโหลดครอบทั้งเครือ ไม่งั้นบริษัทตัวเองบริษัทเดียว
  const canUploadStatement = can(session, 'accounting.statement.upload');
  const statementCompanies = crossCompany(session, 'accounting.statement.upload')
    ? view.companies.filter((c) => !view.companyId || c.id === view.companyId).map((c) => ({ id: c.id, name: c.name }))
    : [];
  if (statementCompanies.length === 0) statementCompanies.push({ id: session.companyId, name: scopeLabel });

  return (
    <div className="space-y-5">
      <PageHeader
        title="ห้องผู้ตรวจบัญชี"
        description="สรุปบัญชี ตรวจความครบของเอกสาร และดาวน์โหลดเอกสารทั้งชุดตามหมวดและช่วงเวลา — อ่านอย่างเดียว ไม่มีอะไรถูกแก้จากหน้านี้"
        actions={
          /* คนที่ได้ห้องนี้ระดับทุกบริษัทแต่หน้าอื่นเห็นบริษัทเดียว ไม่มีตัวเลือกบนแถบบน — วางไว้ที่หน้านี้แทน */
          scopeOf(session, 'dashboard.view') !== 'all' ? (
            <div className="no-print">
              <CompanySwitcher companies={view.companies} value={view.companyId} />
            </div>
          ) : null
        }
      />

      <AccountingToolbar
        range={range}
        categories={categories}
        allowed={allowed.map(({ key, label, hint, optIn }) => ({ key, label, hint, optIn: Boolean(optIn) }))}
        fileCount={fileCount + docCount}
        canPrintSales={categories.includes('sales') && (data.sales?.length ?? 0) > 0}
        scopeLabel={scopeLabel}
      />

      {/* หัวรายงานบนกระดาษ — บนจอมีแถบตัวเลือกบอกอยู่แล้ว */}
      <div className="print-only">
        <h2 className="text-lg font-semibold">สรุปบัญชี {scopeLabel}</h2>
        <p className="text-sm">ช่วง {range.from} ถึง {range.to}</p>
      </div>

      {/* ---- ตัวเลขหลัก ---- */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {s.sales ? (
          <Stat label="ยอดขายสุทธิ (ก่อน VAT)" value={baht(s.sales.netSales)} sub={`ภาษีขาย ${baht(s.sales.outputVat)}`} icon="ReceiptText" />
        ) : null}
        {s.expenses ? (
          <Stat label="ค่าใช้จ่าย (ตามวันที่ในบิล)" value={baht(s.expenses.amount)} sub={`${s.expenses.count} ใบ · หัก ณ ที่จ่าย ${baht(s.expenses.wht)}`} icon="Wallet" tone="warn" />
        ) : null}
        {s.payroll ? (
          <Stat label="เงินเดือนรวม" value={baht(s.payroll.gross)} sub={`ปกส. ${baht(s.payroll.sso)} · ภาษี ${baht(s.payroll.tax)}`} icon="Banknote" tone="violet" />
        ) : null}
        <Stat
          label="ต้องตรวจเพิ่ม"
          value={issues.reduce((n, i) => n + (i.tone === 'info' ? 0 : i.count), 0)}
          sub={`เอกสาร ${docCount.toLocaleString('th-TH')} ใบ · ไฟล์แนบ ${fileCount.toLocaleString('th-TH')} ไฟล์`}
          icon="ClipboardCheck"
          tone={issues.some((i) => i.tone === 'danger') ? 'danger' : 'ok'}
        />
      </div>

      {/* ---- รายการที่ต้องตรวจ ---- */}
      <Card title="ตรวจความครบถ้วนของเอกสาร" className="print-avoid-break">
        {issues.length === 0 ? (
          <p className="text-sm text-[var(--color-ok)]">ไม่พบเอกสารที่ขาดหรือผิดปกติในช่วงนี้</p>
        ) : (
          <div className="space-y-2">
            {issues.map((issue) => (
              <details key={issue.key} className="rounded-lg border border-[var(--color-line)] px-3 py-2" open={issue.tone === 'danger'}>
                <summary className="cursor-pointer text-sm font-medium">
                  <span className={TONE[issue.tone]}>●</span> {issue.title}{' '}
                  <span className="tnum text-[var(--color-ink-muted)]">({issue.count})</span>
                </summary>
                <ul className="mt-2 space-y-1 text-sm">
                  {issue.items.map((it, i) => (
                    <li key={i}>
                      {it.href ? (
                        <Link href={it.href} className="text-[var(--color-brand)] hover:underline">
                          {it.label}
                        </Link>
                      ) : (
                        it.label
                      )}
                    </li>
                  ))}
                  {issue.count > issue.items.length ? (
                    <li className="text-xs text-[var(--color-ink-muted)]">
                      … และอีก {issue.count - issue.items.length} รายการ (ดูครบในไฟล์ ZIP: 00-รายการที่ต้องตรวจ.csv)
                    </li>
                  ) : null}
                </ul>
              </details>
            ))}
          </div>
        )}
      </Card>

      <BankStatements
        initialYear={Number(range.to.slice(0, 4))}
        companies={statementCompanies}
        viewCompanyId={view.companyId}
        canUpload={canUploadStatement}
        showCompany={!view.companyId && view.companies.length > 1}
      />

      {/* ---- เอกสารขาย ---- */}
      {s.sales ? (
        <Card title="เอกสารขาย · ภาษีขาย" action={<RegisterLink cat="sales" q={q} />} bodyClass="">
          {s.sales.byType.length === 0 ? (
            <p className="card-body text-sm text-[var(--color-ink-muted)]">ไม่มีเอกสารขายในช่วงนี้</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>ชนิดเอกสาร</th>
                    <th className="num">จำนวน</th>
                    <th className="num">มูลค่าก่อนภาษี</th>
                    <th className="num">ภาษีขาย</th>
                    <th className="num">ยอดรวม</th>
                    <th className="num">ลูกค้าหัก ณ ที่จ่าย</th>
                    <th className="num">รับชำระแล้ว</th>
                  </tr>
                </thead>
                <tbody>
                  {s.sales.byType.map((t) => (
                    <tr key={t.type}>
                      <td>{t.label}</td>
                      <td className="num tnum">{t.count}</td>
                      <td className="num tnum">{baht(t.vatBase)}</td>
                      <td className="num tnum">{baht(t.vatAmount)}</td>
                      <td className="num tnum">{baht(t.grandTotal)}</td>
                      <td className="num tnum">{baht(t.withholding)}</td>
                      <td className="num tnum">{baht(t.paid)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <td>สุทธิ (หักใบลดหนี้)</td>
                    <td className="num tnum">{s.sales.count}</td>
                    <td className="num tnum">{baht(s.sales.netSales)}</td>
                    <td className="num tnum">{baht(s.sales.outputVat)}</td>
                    <td className="num tnum">{baht(s.sales.grandTotal)}</td>
                    <td className="num tnum">{baht(s.sales.withholding)}</td>
                    <td className="num tnum">{baht(s.sales.collected)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          {accrual ? (
            <div className="grid gap-3 sm:grid-cols-2 px-4 py-3 border-t border-[var(--color-line)] text-sm">
              <div>
                <p className="text-xs text-[var(--color-ink-muted)]">รายได้ตามเกณฑ์คงค้าง (ก่อน VAT · นับตามวันให้บริการ)</p>
                <p className="tnum font-semibold">{baht(accrual.revenue)} <span className="text-xs font-normal text-[var(--color-ink-muted)]">· {accrual.count} ใบ</span></p>
              </div>
              <div>
                <p className="text-xs text-[var(--color-ink-muted)]">เงินรับล่วงหน้าคงเหลือ ณ สิ้นช่วง (หนี้สิน)</p>
                <p className="tnum font-semibold">{baht(accrual.deposits.total)} <span className="text-xs font-normal text-[var(--color-ink-muted)]">· {accrual.deposits.count} ใบ</span></p>
              </div>
              <p className="sm:col-span-2 text-xs text-[var(--color-ink-muted)]">
                ตารางด้านบนคือรายงานภาษีขาย นับตามวันที่ออกเอกสาร · รายได้ทางบัญชีนับตามเดือนที่ให้บริการ ตัวเลขสองชุดจึงต่างกันได้
              </p>
            </div>
          ) : null}
          <p className="px-4 py-3 text-xs text-[var(--color-ink-muted)] border-t border-[var(--color-line)]">
            ค้างรับ {baht(s.sales.outstanding)} · ยกเลิก {s.sales.cancelled.count} ใบ ({baht(s.sales.cancelled.total)}) ·
            นับตามวันที่ออกเอกสาร ไม่รวมฉบับร่าง
          </p>
        </Card>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        {/* ---- เบิกจ่าย ---- */}
        {s.expenses ? (
          <Card title="ค่าใช้จ่าย (เบิกจ่าย) แยกหมวด" action={<RegisterLink cat="expenses" q={q} />} bodyClass="">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>หมวด</th>
                    <th className="num">ใบ</th>
                    <th className="num">ยอดเงิน</th>
                  </tr>
                </thead>
                <tbody>
                  {s.expenses.byCategory.map((c) => (
                    <tr key={c.key}>
                      <td>{c.label}</td>
                      <td className="num tnum">{c.count}</td>
                      <td className="num tnum">{baht(c.amount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <td>รวม</td>
                    <td className="num tnum">{s.expenses.count}</td>
                    <td className="num tnum">{baht(s.expenses.amount)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="px-4 py-3 text-xs text-[var(--color-ink-muted)] border-t border-[var(--color-line)]">
              นับตามวันที่ในบิล (อนุมัติแล้วหรือจ่ายแล้ว) · มีใบกำกับภาษี {s.expenses.taxInvoiceCount} ใบ · หัก ณ ที่จ่าย {baht(s.expenses.wht)}
              {s.expenses.reimbursement.count > 0
                ? ` · ใบชดเชยส่วนเกินเงินทดรอง ${s.expenses.reimbursement.count} ใบ (${baht(s.expenses.reimbursement.amount)}) ไม่นับรวม เพราะอยู่ในยอดเงินทดรองแล้ว`
                : ''}
            </p>
          </Card>
        ) : null}

        <div className="space-y-5">
          {s.advances ? (
            <Card title="เงินทดรองจ่าย" action={<RegisterLink cat="advances" q={q} />}>
              <Rows
                rows={[
                  ['โอนออก', `${s.advances.count} ใบ · ${baht(s.advances.paid)}`],
                  ['ใช้จริง (ตามใบเสร็จ)', baht(s.advances.spent)],
                  ['หัก ณ ที่จ่าย', baht(s.advances.wht)],
                  ['ยังไม่เคลียร์', `${s.advances.openCount} ใบ · ${baht(s.advances.openAmount)}`],
                ]}
              />
            </Card>
          ) : null}
          {s.purchase ? (
            <Card title="ใบขอซื้อ (จัดซื้อ)" action={<RegisterLink cat="purchase" q={q} />}>
              <Rows
                rows={[
                  ['สั่งซื้อ/โอนเงินแล้ว (ค่าใช้จ่าย)', `${s.purchase.count} ใบ · ${baht(s.purchase.total)}`],
                  ['VAT ของใบที่จ่ายแล้ว', baht(s.purchase.vat)],
                  ['รับของ/บริการแล้ว', `${s.purchase.received} ใบ`],
                  ['อนุมัติแล้ว รอสั่งซื้อ (ยังไม่จ่าย)', `${s.purchase.waiting.count} ใบ · ${baht(s.purchase.waiting.total)}`],
                ]}
              />
            </Card>
          ) : null}
        </div>
      </div>

      {/* ---- เงินเดือน ---- */}
      {s.payroll ? (
        <Card title="เงินเดือน · ประกันสังคม · ภ.ง.ด.1" action={<RegisterLink cat="payroll" q={q} />} bodyClass="">
          {s.payroll.periods.length === 0 ? (
            <p className="card-body text-sm text-[var(--color-ink-muted)]">ไม่มีรอบเงินเดือนในช่วงนี้</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>รอบ</th>
                    <th>บริษัท</th>
                    <th>สถานะ</th>
                    <th className="num">คน</th>
                    <th className="num">เงินได้รวม</th>
                    <th className="num">ปกส. ลูกจ้าง</th>
                    <th className="num">ปกส. นายจ้าง</th>
                    <th className="num">ภาษีหัก ณ ที่จ่าย</th>
                    <th className="num">จ่ายสุทธิ</th>
                  </tr>
                </thead>
                <tbody>
                  {s.payroll.periods.map((p) => (
                    <tr key={p.id}>
                      <td className="tnum">{p.period}</td>
                      <td className="text-xs">{p.company}</td>
                      <td className={p.status === 'open' ? 'text-[var(--color-warn)]' : ''}>{PAYROLL_STATUS[p.status] ?? p.status}</td>
                      <td className="num tnum">{p.employees}</td>
                      <td className="num tnum">{baht(p.gross)}</td>
                      <td className="num tnum">{baht(p.sso)}</td>
                      <td className="num tnum">{baht(p.sso)}</td>
                      <td className="num tnum">{baht(p.tax)}</td>
                      <td className="num tnum">{baht(p.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="px-4 py-3 text-xs text-[var(--color-ink-muted)] border-t border-[var(--color-line)]">
            ประกันสังคมส่วนนายจ้างสมทบเท่ากับส่วนลูกจ้าง · ยอดนำส่ง สปส. ต่อรอบ = ส่วนลูกจ้าง × 2
          </p>
        </Card>
      ) : null}

      <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
        เป็นรายงานจากข้อมูลปฏิบัติการในระบบ ใช้ประกอบการตรวจและปิดบัญชี ไม่ใช่งบการเงินที่ยื่นสรรพากร ·
        การดาวน์โหลดทุกครั้งถูกบันทึกในบันทึกการใช้งาน
      </p>
    </div>
  );
}

function RegisterLink({ cat, q }) {
  return (
    <a href={`/api/accounting/register?cat=${cat}&${q}`} className="no-print text-xs text-[var(--color-brand)] hover:underline">
      ดาวน์โหลดทะเบียน (CSV)
    </a>
  );
}

function Rows({ rows }) {
  return (
    <dl className="space-y-1.5 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3">
          <dt className="text-[var(--color-ink-muted)]">{k}</dt>
          <dd className="tnum font-medium text-end">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
