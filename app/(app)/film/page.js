import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { viewingCompanyId } from '@/lib/company-filter';
import { can, scopeOf } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import { PageHeader } from '@/components/ui';
import { filmCompanies, loadFilmData } from '@/lib/film';
import FilmWorkspace from './FilmWorkspace';
import FilmSetup from './FilmSetup';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ฟิล์มดอทคอม' };

const JOB_TABS = ['jobs', 'customers', 'warranty'];
const CALC_TABS = ['calc', 'packages', 'estimates', 'settings'];

/**
 * ฟิล์มดอทคอม — เครื่องคำนวณต้นทุน/ราคางานติดฟิล์มกรองแสงอาคาร (ย้ายมาจาก FilmCal)
 *
 * ราคาที่ได้ออกเป็นใบเสนอราคาผ่านฟอร์มเอกสารขายเดิม เลขที่เอกสาร VAT และค่าคอมเซล
 * จึงเป็นระบบเดียวกับทุกธุรกิจ — หน้านี้ทำหน้าที่ "คิดราคาให้ถูก" อย่างเดียว
 */
export default async function FilmPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  const canManage = can(session, 'film.manage');
  const canJobs = can(session, 'film.jobs');
  const canCalc = can(session, 'film.view');
  // คนที่มีแค่สิทธิ์งานติดตั้ง (ฝ่ายประสานงาน/หัวหน้าช่าง) ไม่เห็นต้นทุนในเครื่องคำนวณ
  const allowedTabs = [...(canJobs || canCalc ? JOB_TABS : []), ...(canCalc ? CALC_TABS : [])];
  const tab = allowedTabs.includes(sp?.tab) ? sp.tab : allowedTabs[0];

  const scope = [scopeOf(session, 'film.view'), scopeOf(session, 'film.jobs')].includes('all') ? 'all' : 'own';
  const companies = await filmCompanies(scope === 'all' ? {} : { id: session.companyId });

  if (companies.length === 0) {
    const manageScope = scopeOf(session, 'film.manage');
    const candidates = canManage
      ? await prisma.company.findMany({
          where: manageScope === 'all' ? { isActive: true } : { id: session.companyId },
          select: { id: true, code: true, name: true },
          orderBy: { code: 'asc' },
        })
      : [];
    return (
      <div>
        <PageHeader title="ฟิล์มดอทคอม" description="คำนวณต้นทุนและเสนอราคางานติดฟิล์มกรองแสงอาคาร" />
        <FilmSetup companies={serialise(candidates)} canManage={canManage} />
      </div>
    );
  }

  const viewing = await viewingCompanyId(session, canCalc ? 'film.view' : 'film.jobs');
  const wanted = isUuid(sp?.company ?? '') ? sp.company : viewing;
  const company = companies.find((c) => c.id === wanted) ?? companies[0];

  const [data, agents, estimates, jobs] = await Promise.all([
    loadFilmData(company.id),
    prisma.salesAgent.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        type: true,
        ratePercent: true,
        closedRatePercent: true,
        company: { select: { code: true, commissionInternalPercent: true, commissionExternalPercent: true, commissionExternalClosedPercent: true, commissionInternalTiers: true } },
      },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    }),
    tab === 'estimates'
      ? prisma.filmEstimate.findMany({
          where: { companyId: company.id },
          include: {
            document: { select: { id: true, docNumber: true, status: true, deletedAt: true } },
            salesAgent: { select: { name: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 100,
        })
      : [],
    // ทุกแท็บของงานติดตั้งใช้ชุดเดียวกัน (แถบสรุป ปฏิทิน ลูกค้า Warranty) — โหลดครั้งเดียว
    prisma.filmJob.findMany({
      where: { companyId: company.id },
      include: { claims: { orderBy: { reportedAt: 'desc' } } },
      orderBy: { scheduledAt: 'desc' },
      take: 2000,
    }),
  ]);

  // เอกสารที่ผูกกับแต่ละงาน (ตารางลิงก์ไม่มี relation ใน Prisma — อ่านแยกแล้วจับคู่เอง)
  const links = jobs.length
    ? await prisma.salesDocumentJobLink.findMany({
        where: { jobType: 'film_job', jobId: { in: jobs.map((j) => j.id) } },
        select: { jobId: true, document: { select: { id: true, docNumber: true, docType: true, status: true, grandTotal: true, paidAmount: true, netPayable: true } } },
      })
    : [];
  const docsByJob = new Map();
  for (const l of links) {
    const list = docsByJob.get(l.jobId) ?? [];
    if (l.document) list.push(l.document);
    docsByJob.set(l.jobId, list);
  }
  // สัญญาของแต่ละงาน (ไม่รวมฉบับที่ยกเลิก) — ปุ่มในแถวใบงานบอกสถานะจากตรงนี้
  const contracts = jobs.length
    ? await prisma.jobContract.findMany({
        where: { jobType: 'film_job', jobId: { in: jobs.map((j) => j.id) }, status: { not: 'void' } },
        select: { id: true, jobId: true, kind: true, status: true, signerName: true, signedAt: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      })
    : [];
  const contractsByJob = new Map();
  for (const c of contracts) {
    const list = contractsByJob.get(c.jobId) ?? [];
    list.push(c);
    contractsByJob.set(c.jobId, list);
  }
  const jobRows = jobs.map((j) => ({ ...j, documents: docsByJob.get(j.id) ?? [], contracts: contractsByJob.get(j.id) ?? [] }));

  return (
    <div>
      <PageHeader
        title="ฟิล์มดอทคอม"
        description={`คำนวณต้นทุนและเสนอราคางานติดฟิล์มกรองแสงอาคาร · ออกในนาม ${company.name}`}
      />
      <FilmWorkspace
        tab={tab}
        company={serialise(company)}
        companies={serialise(companies)}
        products={serialise(data.products)}
        settings={data.settings}
        brands={serialise(data.brands)}
        packages={serialise(data.packages)}
        agents={serialise(agents)}
        estimates={serialise(estimates)}
        jobs={serialise(jobRows)}
        openJobId={isUuid(sp?.job ?? '') ? sp.job : null}
        canJobs={canJobs}
        canCalc={canCalc}
        canManage={canManage}
        canIssue={can(session, 'sales.create')}
      />
    </div>
  );
}
