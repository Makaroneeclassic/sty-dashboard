import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { viewingCompanyId } from '@/lib/company-filter';
import { can, scopeOf } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { PageHeader, Stat } from '@/components/ui';
import { formatBaht } from '@/lib/thai';
import { agentScope, pendingCommissions } from '@/lib/commission';
import CommissionBoard from './CommissionBoard';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ค่าคอมมิชชั่น' };

const ISO_MONTH = /^\d{4}-\d{2}$/;

function thaiMonthNow() {
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
}

/** ช่วงเวลาของเดือน "YYYY-MM" ตามเวลาไทย */
function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  return {
    gte: new Date(Date.UTC(y, m - 1, 1) - 7 * 3600_000),
    lt: new Date(Date.UTC(y, m, 1) - 7 * 3600_000),
  };
}

/**
 * ค่าคอมมิชชั่นเซล
 *
 * "ค้างจ่าย" คำนวณสดจากเอกสารที่ลูกค้าชำระครบแล้วแต่ยังไม่ตัดจ่าย (ไม่จำกัดเดือน —
 * ค้างคือค้าง) ส่วน "ตัดจ่ายแล้ว" แสดงตามเดือนที่เลือก: พนักงานตามรอบเงินเดือน ·
 * เซลภายนอกตามวันที่บันทึกจ่าย
 */
export default async function CommissionPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  const month = ISO_MONTH.test(sp?.month ?? '') ? sp.month : thaiMonthNow();
  const tab = ['agents', 'external'].includes(sp?.tab) ? sp.tab : 'summary';

  const scope = scopeOf(session, 'commission.view');
  const canManage = can(session, 'commission.manage');
  const viewing = await viewingCompanyId(session, 'commission.view');
  const where = { ...agentScope(session, scope), ...(viewing ? { companyId: viewing } : {}) };

  const agents = await prisma.salesAgent.findMany({
    where,
    include: {
      employee: { select: { employeeCode: true, nickname: true } },
      company: { select: { id: true, code: true, name: true, commissionInternalPercent: true, commissionExternalPercent: true, commissionExternalClosedPercent: true, commissionInternalTiers: true } },
    },
    orderBy: [{ isActive: 'desc' }, { type: 'asc' }, { name: 'asc' }],
  });
  const agentIds = agents.map((a) => a.id);

  const range = monthRange(month);
  const [pending, settled] = await Promise.all([
    agentIds.length ? pendingCommissions({ agentWhere: { id: { in: agentIds } } }) : [],
    agentIds.length
      ? prisma.salesCommission.findMany({
          where: {
            agentId: { in: agentIds },
            OR: [{ payslipId: null, paidAt: range }, { payslip: { period: { period: month } } }],
          },
          include: {
            document: { select: { id: true, docNumber: true, customerName: true, businessLine: true } },
            payslip: { select: { period: { select: { period: true, status: true } } } },
          },
          orderBy: { earnedAt: 'asc' },
        })
      : [],
  ]);

  // ตัวเลือกสำหรับแท็บตั้งค่า — เฉพาะคนที่จัดการได้
  const manageScope = scopeOf(session, 'commission.manage');
  const companyWhere = manageScope === 'all' ? { isActive: true } : { id: session.companyId };
  const [companies, employees] = canManage
    ? await Promise.all([
        prisma.company.findMany({
          where: companyWhere,
          select: {
            id: true,
            code: true,
            name: true,
            commissionInternalPercent: true,
            commissionExternalPercent: true,
            commissionExternalClosedPercent: true,
            commissionInternalTiers: true,
            // ลายเซ็นผู้มีอำนาจในข้อมูลบริษัท — ใช้ลงนามสัญญาเซลฟรีแลนซ์อัตโนมัติ
            signatureKey: true,
            authorizedSigner: true,
            signerPosition: true,
          },
          orderBy: { code: 'asc' },
        }),
        prisma.employee.findMany({
          where: {
            isActive: true,
            salesAgent: null,
            ...(manageScope === 'all' ? {} : { companyId: session.companyId }),
          },
          select: { id: true, employeeCode: true, firstName: true, lastName: true, nickname: true, company: { select: { code: true } } },
          orderBy: { employeeCode: 'asc' },
        }),
      ])
    : [[], []];

  const pendingTotal = pending.reduce((s, c) => s + c.amount, 0);
  const pendingInternal = pending.filter((c) => c.agent.type === 'internal').reduce((s, c) => s + c.amount, 0);
  const settledTotal = settled.reduce((s, c) => s + Number(c.amount), 0);

  // ส่งเฉพาะที่หน้าจอใช้ — ไม่ต้องส่งเอกสารทั้งใบไปเบราว์เซอร์
  const pendingRows = pending.map((c) => ({
    agentId: c.agent.id,
    documentId: c.document.id,
    docNumber: c.document.docNumber,
    customerName: c.document.customerName,
    businessLine: c.document.businessLine,
    earnedAt: c.earnedAt,
    baseAmount: c.baseAmount,
    ratePercent: c.ratePercent,
    amount: c.amount,
    withholdingAmount: c.withholdingAmount,
    tierRank: c.tierRank,
    mode: c.mode,
    ownerDocumentId: c.ownerDocumentId,
  }));

  return (
    <div>
      <PageHeader
        title="ค่าคอมมิชชั่น"
        description="ค่าคอมเกิดเมื่อลูกค้าชำระครบ · ฐานคือยอดก่อน VAT · พนักงานเข้าสลิปเงินเดือนอัตโนมัติ เซลภายนอกบันทึกจ่ายที่หน้านี้"
      />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4 mb-5">
        <Stat
          label="ค้างจ่ายทั้งหมด"
          value={formatBaht(pendingTotal, { decimals: 0 })}
          sub={`${pending.length} ใบ`}
          icon="Hourglass"
          tone={pending.length ? 'warn' : 'ok'}
        />
        <Stat
          label="รอเข้ารอบเงินเดือน"
          value={formatBaht(pendingInternal, { decimals: 0 })}
          sub="พนักงาน — เข้ารอบถัดไปที่กดคำนวณ"
          icon="CalendarClock"
          tone="brand"
        />
        <Stat
          label="รอจ่ายเซลภายนอก"
          value={formatBaht(pendingTotal - pendingInternal, { decimals: 0 })}
          sub="ก่อนหัก ณ ที่จ่าย"
          icon="HandCoins"
          tone="info"
        />
        <Stat
          label="ตัดจ่ายแล้วเดือนนี้"
          value={formatBaht(settledTotal, { decimals: 0 })}
          sub={`${settled.length} ใบ`}
          icon="CircleCheck"
          tone="ok"
        />
      </div>

      <CommissionBoard
        external={tab === 'external' ? serialise(await externalData(agents, companies, canManage)) : null}
        tab={tab}
        month={month}
        agents={serialise(agents)}
        pending={serialise(pendingRows)}
        settled={serialise(settled)}
        companies={serialise(companies)}
        employees={serialise(employees)}
        canManage={canManage}
      />
    </div>
  );
}

/**
 * แถบเซลภายนอก: สัญญาเซลฟรีแลนซ์ของแต่ละคน + ลิงก์เชิญที่ยังใช้ได้
 * สัญญาส่งทั้งฉบับ (มีลายเซ็น) เพราะกรรมการต้องอ่านก่อนลงนามในหน้าต่างเดียวกัน
 */
async function externalData(agents, companies, canManage) {
  const ids = agents.filter((a) => a.type === 'external').map((a) => a.id);
  const [contracts, invites] = await Promise.all([
    ids.length
      ? prisma.jobContract.findMany({
          where: { jobType: 'sales_agent', jobId: { in: ids }, status: { not: 'void' } },
          orderBy: { createdAt: 'desc' },
        })
      : [],
    canManage && companies.length
      ? prisma.salesAgentInvite.findMany({
          where: { companyId: { in: companies.map((c) => c.id) }, revokedAt: null, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: 'desc' },
          take: 50,
        })
      : [],
  ]);
  return {
    contracts: contracts.map(({ tokenHash, signedIp, signedUserAgent, ...c }) => c),
    invites: invites.filter((i) => i.usedCount < i.maxUses).map(({ tokenHash, ...i }) => i),
  };
}
