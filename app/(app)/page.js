import Link from 'next/link';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can, scopeOf } from '@/lib/rbac';
import { getCalendarEvents, calendarFilters } from '@/lib/calendar';
import { fetchAllKpi } from '@/lib/business/registry';
import { financialOverview } from '@/lib/financial';
import { dashboardCards } from '@/lib/dashboard';
import { collectDigest } from '@/lib/daily-digest';
import { currentCompanyView } from '@/lib/company-filter';
import MonthCalendar from '@/components/MonthCalendar';
import FinancialSummary from './FinancialSummary';
import BusinessSummary from './BusinessSummary';
import CompanySummary from './CompanySummary';
import { businessFinancials, currentMonthRange } from '@/lib/business/summary';
import CheckInPanel from './attendance/CheckInPanel';
import { findOpenShift } from '@/lib/attendance';
import { serialise } from '@/lib/json';
import { Card, Stat, StatusBadge, EmptyState, ColorTag } from '@/components/ui';
import {
  formatDays,
  formatDateRangeTh,
  formatBaht,
  timeAgoTh,
} from '@/lib/thai';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'หน้าแรก' };

export default async function DashboardPage() {
  const session = await getSession();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const isApprover = can(session, 'leave.approve');

  /**
   * ขอบเขตบริษัทของทั้งหน้า — เคารพตัวเลือกบนแถบบนสุด
   *
   * เดิมคิดจาก scope เพียว ๆ: ผู้บริหารได้ `{}` เสมอ จึงเห็นแต่ยอดรวมของเครือ
   * และไม่มีทางดูทีละบริษัทได้เลย ตอนนี้ตัวเลือกบนแถบบนเป็นตัวบอกว่าดูของใคร
   * (คุกกี้ company-view) คนที่ไม่มีสิทธิ์ข้ามบริษัทได้ where ของบริษัทตัวเอง
   * เหมือนเดิม — ตัวเลือกทำให้เห็นแคบลงได้เท่านั้น ไม่เคยกว้างขึ้น
   */
  const companyView = await currentCompanyView(session, 'dashboard.view').catch(() => ({
    companies: [],
    companyId: null,
    where: scopeOf(session, 'dashboard.view') === 'all' ? {} : { companyId: session.companyId },
  }));
  const companyWhere = companyView.where;

  // สามารถเช็คอินได้ไหม — ตัดสินก่อนดึงข้อมูล จะได้ไม่ query แถวลงเวลาให้คนที่ไม่ได้ใช้
  // คนที่ตั้งไว้ว่าไม่ต้องลงเวลา ไม่ขึ้นแผงเช็คอินบนหน้าแรก (ยังลงเองได้ที่ /attendance)
  const attendanceExempt = session.employeeId
    ? Boolean(
        (
          await prisma.employee.findUnique({
            where: { id: session.employeeId },
            select: { attendanceExempt: true },
          })
        )?.attendanceExempt
      )
    : false;
  const canCheckIn = can(session, 'attendance.checkIn') && Boolean(session.employeeId) && !attendanceExempt;

  const monthRange = currentMonthRange(now);
  const dashboardScope = scopeOf(session, 'dashboard.view');
  // บริษัทที่เลือกไว้ชนะ scope — ตัวเลขสายธุรกิจจึงแคบลงพร้อมกับที่เหลือของหน้า
  const scopedCompanyIds = companyView.companyId
    ? [companyView.companyId]
    : dashboardScope === 'all'
      ? undefined
      : [session.companyId];

  /**
   * ดึงทุกอย่างของหน้าแรกพร้อมกันครั้งเดียว
   *
   * เดิมแบ่งเป็นสามระลอกที่ await ต่อกัน ทั้งที่ไม่มีระลอกไหนใช้ผลของระลอกก่อนเลย
   * ฐานข้อมูลอยู่คนละภูมิภาค เวลาไป-กลับต่อครั้งจึงคูณด้วยความลึกของการรอ —
   * ยุบเหลือระลอกเดียวทำให้เวลารอเท่ากับตัวที่ช้าที่สุด ไม่ใช่ผลรวมของทั้งสามระลอก
   */
  const [
    balances,
    pendingLeaves,
    pendingExpenses,
    pendingAdvances,
    events,
    cards,
    todayAttendance,
    businessKpi,
    filters,
    financial,
    businessMoney,
    digest,
  ] = await Promise.all([
    session.employeeId
      ? prisma.leaveBalance.findMany({
          where: { employeeId: session.employeeId, year },
          include: { leaveType: true },
          orderBy: { leaveType: { sortOrder: 'asc' } },
        })
      : [],

    prisma.leaveRequest.findMany({
      where: {
        status: 'pending',
        // uuid ที่ไม่มีวันตรงกับแถวไหน — สตริงธรรมดาทำให้ PostgreSQL ปฏิเสธทั้ง query
        ...(isApprover
          ? companyWhere
          : { employeeId: session.employeeId ?? '00000000-0000-0000-0000-000000000000' }),
      },
      include: {
        leaveType: { select: { nameTh: true, colorHex: true } },
        employee: { select: { firstName: true, lastName: true, nickname: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 6,
    }),

    /**
     * ใบเบิกจ่ายและเงินทดรองที่รออนุมัติ
     *
     * หน้าแรกเดิมโชว์เฉพาะใบลา ทั้งที่คิวอนุมัติจริงของหัวหน้ามีสามอย่าง — คนอนุมัติ
     * จึงต้องเปิดสามหน้าถึงจะรู้ว่ามีอะไรค้าง แล้วใบเบิกที่ไม่มีใครเปิดดูก็ค้างข้ามสัปดาห์
     *
     * ดึงเฉพาะเมื่อมีสิทธิ์อนุมัติเรื่องนั้นจริง ๆ — พนักงานทั่วไปไม่ต้องเสียเวลา query
     * ของที่จะไม่ได้แสดงอยู่ดี (คิวของตัวเองดูได้ที่การ์ดสรุปด้านบน)
     */
    can(session, 'expense.approve')
      ? prisma.expenseClaim.findMany({
          where: { ...companyWhere, status: 'pending' },
          include: { employee: { select: { firstName: true, lastName: true, nickname: true } } },
          orderBy: { createdAt: 'desc' },
          take: 6,
        })
      : [],

    can(session, 'advance.approve')
      ? prisma.cashAdvance.findMany({
          where: { ...companyWhere, status: 'pending_advance_approval' },
          include: { requester: { select: { firstName: true, lastName: true, nickname: true } } },
          orderBy: { createdAt: 'desc' },
          take: 6,
        })
      : [],

    getCalendarEvents(session, { year, month }),

    // การ์ดสรุปเลือกตามสิทธิ์ — พนักงาน หัวหน้า และฝ่ายบุคคลเห็นคนละชุดกัน
    // ส่งขอบเขตบริษัทไปด้วย — การ์ดจึงนับเฉพาะบริษัทที่เลือกบนแถบบนสุด
    dashboardCards(session, { limit: 4, companyWhere }),

    // แถวลงเวลาของวันนี้ — ใช้ตัดสินว่าแผงเช็คอินบนหน้าแรกจะขึ้นปุ่มหรือขึ้นเวลาที่เข้าไปแล้ว
    canCheckIn
      ? prisma.attendance.findUnique({
          where: {
            employeeId_workDate: {
              employeeId: session.employeeId,
              workDate: new Date(`${todayKeyTh()}T00:00:00.000Z`),
            },
          },
        })
      : null,

    // สายธุรกิจทั้งหมดผ่าน registry — เพิ่มธุรกิจใหม่แล้วการ์ดขึ้นเองโดยไม่ต้องแก้หน้านี้
    can(session, 'integration.view')
      ? fetchAllKpi({ companyIds: scopedCompanyIds }).catch(() => [])
      : Promise.resolve([]),

    calendarFilters(session),

    // สรุปการเงินย่อ 6 เดือน — เห็นเฉพาะคนที่เปิดหน้าการเงินได้อยู่แล้ว
    // ล้มแล้วปล่อยผ่าน หน้าแรกต้องขึ้นเสมอแม้รายงานส่วนใดส่วนหนึ่งมีปัญหา
    /**
     * ขอ byCompany มาด้วยเมื่อคนดูเห็นได้หลายบริษัท — financialOverview คิดงบแยก
     * นิติบุคคลจากแถวชุดเดิมที่ดึงมาแล้ว ไม่ได้ query เพิ่ม จึงไม่มีค่าใช้จ่ายที่
     * สังเกตได้ และคืน companies เป็น null เองเมื่อมีบริษัทเดียวให้ดู
     */
    can(session, 'payroll.view')
      ? financialOverview(companyWhere, {
          months: 6,
          byCompany: dashboardScope === 'all' && !companyView.companyId,
        }).catch(() => null)
      : Promise.resolve(null),

    /**
     * รายรับ–ต้นทุนแยกตามสายธุรกิจของเดือนนี้
     *
     * ใช้สิทธิ์เดียวกับภาพรวมการเงิน เพราะเป็นตัวเลขระดับเดียวกัน — คนที่เห็นกำไรรวม
     * ของบริษัทได้ ก็ควรเห็นว่ากำไรนั้นมาจากธุรกิจไหน
     */
    can(session, 'payroll.view')
      ? businessFinancials({ companyIds: scopedCompanyIds, ...monthRange }).catch(() => null)
      : Promise.resolve(null),

    /**
     * สิ่งที่ต้องตามวันนี้ — ชุดเดียวกับที่ส่งเข้ากลุ่ม LINE ทุกเช้า (lib/daily-digest.js)
     * เห็นเฉพาะคนที่ตามงานคนอื่นได้ พนักงานทั่วไปไม่ได้มีหน้าที่ตามเรื่องพวกนี้
     *
     * อยู่ในระลอกเดียวกับที่เหลือ ไม่ใช่ await แยกต่อท้าย — ตัวนี้ไม่ได้ใช้ผลของอะไร
     * ในระลอกนี้เลย การรอให้ระลอกแรกเสร็จก่อนจึงเป็นการต่อแถวเปล่า ๆ ที่บวกเวลา
     * ไป-กลับฐานข้อมูลอีกหนึ่งรอบเต็ม ๆ ให้ทุกคนที่เห็นการ์ดนี้
     */
    dashboardScope === 'self'
      ? Promise.resolve(null)
      : // ตามบริษัทที่เลือกบนแถบบน — collectDigest รับบริษัทเดียว ไม่ได้รับ where
        collectDigest(companyView.companyId ?? session.companyId).catch(() => null),
  ]);

  const monthLabel = now.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });

  /**
   * ขอบเขตของตัวเลขบนหน้านี้ เขียนให้ตรงกับที่ query ไปจริง
   *
   * ผู้บริหารที่เห็นได้ทุกบริษัทได้ตัวเลข "รวมทั้งเครือ" ไม่ใช่ของบริษัทที่บัญชีผูกอยู่
   * จำนวนบริษัทเอาจากงบแยกนิติบุคคลถ้าโหลดมาแล้ว — ไม่ query เพิ่มเพื่อเขียนป้าย
   */
  const viewingCompany =
    companyView.companies.find((c) => c.id === companyView.companyId) ?? null;
  const companyCount = financial?.companies?.rows?.length ?? companyView.companies.length;
  const scopeLabel = viewingCompany
    ? // เลือกดูบริษัทเดียวอยู่ — เขียนชื่อนั้นตรง ๆ ไม่ใช่ "ทุกบริษัท"
      `ของ${viewingCompany.name}`
    : dashboardScope === 'all'
      ? companyCount > 1
        ? `ทุกบริษัทในเครือ (${companyCount} บริษัท)`
        : 'ทุกบริษัทในเครือ'
      : `ของ${session.companyName}`;

  const firstName = (session.name ?? '').split(' ')[0];
  const hour = now.getHours();
  const greeting = hour < 12 ? 'สวัสดีตอนเช้า' : hour < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น';

  /**
   * คิวอนุมัติรวม — ใบลา · ใบเบิกจ่าย · เงินทดรองจ่าย
   *
   * รวมเป็นรายการเดียวเรียงตามเวลายื่น เพราะคนอนุมัติสนใจว่า "อะไรค้างนานที่สุด"
   * ไม่ได้สนใจว่าเป็นเรื่องประเภทไหน — การแยกเป็นสามกล่องทำให้ต้องกวาดสายตาสามรอบ
   * แล้วยังเทียบอายุของรายการข้ามกล่องไม่ได้อยู่ดี
   */
  const approvalQueue = [
    ...pendingLeaves.map((l) => ({
      kind: 'leave',
      kindLabel: 'ใบลา',
      id: l.id,
      href: `/leave/${l.id}`,
      color: l.leaveType?.colorHex ?? 'var(--color-brand)',
      who: l.employee?.nickname || `${l.employee?.firstName ?? ''} ${l.employee?.lastName ?? ''}`.trim(),
      detail: `${l.leaveType?.nameTh ?? ''} · ${formatDateRangeTh(l.startDate, l.endDate)} · ${formatDays(l.totalDays)} วัน`,
      createdAt: l.createdAt,
    })),
    ...pendingExpenses.map((e) => ({
      kind: 'expense',
      kindLabel: 'เบิกจ่าย',
      id: e.id,
      href: `/finance/${e.id}`,
      color: 'var(--color-warn)',
      who: e.employee?.nickname || `${e.employee?.firstName ?? ''} ${e.employee?.lastName ?? ''}`.trim(),
      detail: `${e.title} · ${formatBaht(e.amount)}`,
      createdAt: e.createdAt,
    })),
    ...pendingAdvances.map((a) => ({
      kind: 'advance',
      kindLabel: 'เงินทดรอง',
      id: a.id,
      href: `/cash-advance/${a.id}`,
      color: 'var(--color-info, var(--color-brand))',
      who: a.requester?.nickname || `${a.requester?.firstName ?? ''} ${a.requester?.lastName ?? ''}`.trim(),
      detail: `${a.requestNo} · ${formatBaht(a.requestedAmount)}`,
      createdAt: a.createdAt,
    })),
  ]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 8);

  // กะเมื่อวานที่ยังไม่ได้ลงเวลาออก (ทำงานข้ามเที่ยงคืน) — แผงเช็คอินจะถามว่าออกงานหรือเข้างานวันใหม่
  const openShift = canCheckIn && !todayAttendance ? await findOpenShift(prisma, session.employeeId) : null;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold tracking-tight">
          {greeting} คุณ{firstName}
        </h2>
        {/* ขอบเขตที่แท้จริงของตัวเลขบนหน้านี้ ไม่ใช่ชื่อบริษัทที่บัญชีผูกอยู่
            — บัญชีผู้บริหารเห็นตัวเลขรวมของทุกบริษัท การเขียนชื่อบริษัทเดียว
            ทำให้อ่านตัวเลขรวมเป็นตัวเลขของบริษัทนั้นแล้วตัดสินใจผิด */}
        <p className="mt-0.5 text-sm text-[var(--color-ink-soft)]">
          สรุปภาพรวม{scopeLabel} ประจำวันนี้
        </p>
      </div>

      {/* ---- เช็คอินเข้างาน — สิ่งแรกที่คนส่วนใหญ่เปิดระบบมาทำตอนเช้า ----
           ใช้แผงตัวเดียวกับหน้า /attendance ไม่ได้ทำซ้ำ ลงเวลาที่นี่กับที่นั่นจึง
           ผ่านทางเดียวกันทั้งหมด (ขอพิกัดจริง ตรวจสิทธิ์ กันกดซ้ำ) */}
      {canCheckIn ? (
        <div>
          <CheckInPanel
            today={serialise(todayAttendance)}
            openShift={serialise(openShift)}
            canCheckIn={canCheckIn}
            blockedReason="บัญชีนี้ไม่มีสิทธิ์ลงเวลาเข้างาน"
          />
          <p className="mt-2 text-center">
            <Link href="/attendance" className="text-sm text-[var(--color-brand)] hover:underline">
              ดูประวัติการลงเวลาทั้งหมด
            </Link>
          </p>
        </div>
      ) : null}

      {/* ---- วันคงเหลือของฉัน (§4.3) — the number every employee opens this page for ---- */}
      {balances.length > 0 ? (
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          {balances
            .filter((b) => b.leaveType.deductsBalance)
            .slice(0, 4)
            .map((b) => (
              <Link key={b.id} href="/leave/new" className="block">
                <div className="stat h-full">
                  <div className="flex items-start justify-between gap-2">
                    <span className="stat-label">
                      <ColorTag color={b.leaveType.colorHex}>{b.leaveType.nameTh}</ColorTag>
                    </span>
                  </div>
                  <span className="stat-value">
                    {formatDays(b.remaining)}
                    <span className="text-sm font-medium text-[var(--color-ink-muted)] ms-1">วัน</span>
                  </span>
                  <span className="stat-sub">
                    ใช้ไป {formatDays(b.used)} จาก {formatDays(b.totalQuota)} วัน
                  </span>
                  <div className="mt-1 h-1.5 rounded-full bg-[var(--color-line)] overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, (Number(b.used) / Math.max(1, Number(b.totalQuota))) * 100)}%`,
                        background: b.leaveType.colorHex,
                      }}
                    />
                  </div>
                </div>
              </Link>
            ))}
        </div>
      ) : null}

      {/* ---- การ์ดสรุป — ชุดที่เห็นขึ้นกับสิทธิ์ของแต่ละคน (lib/dashboard.js) ---- */}
      {cards.length > 0 ? (
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          {cards.map((card) => (
            <Stat
              key={card.key}
              label={card.label}
              value={card.value}
              sub={card.sub}
              icon={card.icon}
              tone={card.tone}
              href={card.href}
            />
          ))}
        </div>
      ) : null}

      {/* ---- สรุปการเงิน ---- */}
      {financial ? <FinancialSummary data={serialise(financial)} /> : null}

      {/* ---- งบแยกตามนิติบุคคล ----
           อยู่ก่อนภาพรวมสายธุรกิจ เพราะคำถามแรกของคนถือหลายบริษัทคือ "บริษัทไหน
           กำไร บริษัทไหนขาดทุน" แล้วค่อยเจาะว่ากำไรนั้นมาจากธุรกิจไหน
           ขึ้นเฉพาะเมื่อมีหลายบริษัทให้เทียบ (financialOverview คืน null เองถ้ามีบริษัทเดียว) */}
      {financial?.companies ? (
        <CompanySummary
          data={serialise(financial.companies)}
          periodLabel={`${financial.months} เดือนล่าสุด`}
        />
      ) : null}

      {/* ---- ภาพรวมรายรับ–ต้นทุนแยกตามสายธุรกิจ ----
           อยู่ใต้ภาพรวมการเงินรวม เพราะเป็นการเจาะลงไปว่าเงินก้อนนั้นมาจากธุรกิจไหน */}
      {businessMoney ? (
        <BusinessSummary data={serialise(businessMoney)} periodLabel={monthLabel} />
      ) : null}

      {/* ---- ปฏิทินหน้าแรก + คิวอนุมัติ ---- */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <MonthCalendar
          initialEvents={serialise(events)}
          initialYear={year}
          initialMonth={month}
          filters={serialise(filters)}
        />

        <div className="space-y-5">
          {digest && digest.total > 0 ? (
            <Card title={`สิ่งที่ต้องตามวันนี้ (${digest.total})`} bodyClass="card-body space-y-3">
              {digest.sections.map((section) => (
                <div key={section.key}>
                  <p
                    className={`text-xs font-semibold ${
                      section.tone === 'danger' ? 'text-[var(--color-danger)]' : 'text-[var(--color-warn)]'
                    }`}
                  >
                    {section.title} ({section.items.length})
                  </p>
                  <ul className="mt-1 space-y-0.5">
                    {section.items.slice(0, 3).map((item, i) => (
                      <li key={`${section.key}-${i}`} className="text-xs text-[var(--color-ink-soft)] flex gap-2">
                        <span className="truncate flex-1">{item.label}</span>
                        <span className="shrink-0 text-[var(--color-ink-muted)] tnum">
                          {[item.detail, item.amount != null ? formatBaht(item.amount, { decimals: 0 }) : null]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </li>
                    ))}
                    {section.items.length > 3 ? (
                      <li className="text-[0.6875rem] text-[var(--color-ink-muted)]">
                        และอีก {section.items.length - 3} รายการ
                      </li>
                    ) : null}
                  </ul>
                </div>
              ))}
            </Card>
          ) : null}

          <Card
            title={isApprover ? 'รออนุมัติ' : 'ใบลาล่าสุดของฉัน'}
            action={
              <Link href="/leave" className="text-xs text-[var(--color-brand)] font-medium">
                ดูทั้งหมด
              </Link>
            }
            bodyClass=""
          >
            {approvalQueue.length === 0 ? (
              <EmptyState
                icon="CheckCheck"
                title="ไม่มีรายการค้าง"
                description={isApprover ? 'ทุกรายการได้รับการพิจารณาแล้ว' : 'คุณไม่มีใบลาที่รอผลอนุมัติ'}
              />
            ) : (
              <ul className="divide-y divide-[var(--color-line)]">
                {approvalQueue.map((item) => (
                  <li key={`${item.kind}-${item.id}`}>
                    <Link
                      href={item.href}
                      className="flex items-start gap-3 px-4 py-3 hover:bg-[var(--color-surface-muted)]"
                    >
                      <span
                        className="mt-1.5 w-2 h-2 rounded-full shrink-0"
                        style={{ background: item.color }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium truncate">{item.who}</span>
                        <span className="block text-xs text-[var(--color-ink-muted)]">{item.detail}</span>
                        <span className="block text-[0.6875rem] text-[var(--color-ink-muted)] mt-0.5">
                          ยื่นเมื่อ {timeAgoTh(item.createdAt)}
                        </span>
                      </span>
                      {/* ป้ายบอกว่าเป็นเรื่องอะไร — คิวเดียวมีสามชนิดปนกัน ถ้าไม่ติดป้าย
                          คนอนุมัติจะไม่รู้ว่ากดเข้าไปแล้วจะเจอฟอร์มแบบไหน */}
                      <span className="badge badge-neutral shrink-0">{item.kindLabel}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* ---- สายธุรกิจทั้งหมด — สร้างจาก registry ไม่ได้ hard-code ชื่อธุรกิจ ---- */}
          {businessKpi.length > 0 ? (
            <Card title="สายธุรกิจ" bodyClass="card-body space-y-3">
              {businessKpi.map(({ line, metrics, health }, index) => (
                <div key={line.id}>
                  {index > 0 ? <div className="divider mb-3" /> : null}
                  <BusinessRow line={line} metrics={metrics} health={health} />
                </div>
              ))}
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * การ์ดสรุปหนึ่งสายธุรกิจ ตัวเลขมาจาก adapter ของธุรกิจนั้น
 * `format: 'baht'` ให้ adapter บอกได้ว่าตัวเลขไหนเป็นเงิน โดยไม่ต้องรู้จักธุรกิจ
 */
function BusinessRow({ line, metrics, health }) {
  const href = line.config?.href;
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        {href ? (
          <Link href={href} className="text-sm font-medium hover:text-[var(--color-brand)]">
            {line.name}
          </Link>
        ) : (
          <p className="text-sm font-medium">{line.name}</p>
        )}
        <StatusBadge
          status={health?.ok ? 'success' : 'failed'}
          label={health?.ok ? 'เชื่อมต่อแล้ว' : 'ยังไม่เชื่อมต่อ'}
        />
      </div>

      {health?.ok && metrics.length > 0 ? (
        <dl className="mt-2 grid grid-cols-3 gap-2">
          {metrics.slice(0, 6).map((m) => (
            <div key={m.label}>
              <dt className="text-[0.6875rem] text-[var(--color-ink-muted)]">{m.label}</dt>
              <dd className="text-sm font-semibold tnum">
                {m.format === 'baht' ? formatBaht(m.value, { decimals: 0 }) : m.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
          {health?.error ?? 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ'}
        </p>
      )}
    </div>
  );
}

/** วันนี้ตามเวลาไทย — ตรงกับที่ API ลงเวลาใช้ตัดสินว่าเป็นวันไหน */
function todayKeyTh() {
  const shifted = new Date(Date.now() + 7 * 60 * 60_000);
  return shifted.toISOString().slice(0, 10);
}
