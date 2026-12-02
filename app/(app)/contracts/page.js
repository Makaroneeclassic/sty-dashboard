import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { can, scopeOf } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import { PageHeader } from '@/components/ui';
import { BUSINESS_LINES } from '@/lib/business-line';
import { CONTRACT_GROUPS, CONTRACT_KINDS } from '@/lib/contract-kinds';
import { templateFor } from '@/lib/contracts';
import ContractCenter from './ContractCenter';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'สัญญา' };

/**
 * สัญญาของแต่ละธุรกิจ — แก้แบบสัญญา (ผู้บริหาร) และดูฉบับที่ออก/เซ็นแล้วทั้งหมด
 * ตอนนี้มีแบบของธุรกิจฟิล์มดอทคอม 2 ชนิด · ธุรกิจอื่นเพิ่มชนิดได้ที่ lib/contract-kinds.js
 */
export default async function ContractsPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  const canManage = can(session, 'contract.manage');

  const scope = [scopeOf(session, 'contract.view'), scopeOf(session, 'contract.manage'), scopeOf(session, 'film.jobs')].includes('all') ? 'all' : 'own';
  const companies = await prisma.company.findMany({
    where: scope === 'all' ? { isActive: true } : { id: session.companyId },
    select: { id: true, code: true, name: true },
    orderBy: { code: 'asc' },
  });
  // ฟิล์มเปิดในนาม ORBIT — ตั้งต้นที่บริษัทที่มีธุรกิจฟิล์มเพื่อไม่ต้องสลับทุกครั้ง
  const filmLine = await prisma.businessLine.findFirst({
    where: { slug: 'film', companyId: { in: companies.map((c) => c.id) } },
    select: { companyId: true },
  });
  const wanted = isUuid(sp?.company ?? '') ? sp.company : filmLine?.companyId;
  const company = companies.find((c) => c.id === wanted) ?? companies[0];

  const [templates, contracts] = await Promise.all([
    // แบบสัญญาของธุรกิจที่ปิดไว้ (เช่น ติดฟิล์ม) ไม่ต้องแสดง
    canManage
      ? Promise.all(
          Object.keys(CONTRACT_KINDS)
            .filter((k) => CONTRACT_KINDS[k].businessLine === 'sales' || BUSINESS_LINES[CONTRACT_KINDS[k].businessLine])
            .map((k) => templateFor(company.id, k))
        )
      : [],
    prisma.jobContract.findMany({
      where: { companyId: company.id },
      select: {
        id: true,
        kind: true,
        counterSignedAt: true,
        jobType: true,
        jobId: true,
        status: true,
        signerName: true,
        signedAt: true,
        signedVia: true,
        createdAt: true,
        vars: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
  ]);

  return (
    <div>
      <PageHeader title="สัญญา" description="แบบสัญญาแยกตามธุรกิจ และสัญญาที่ออกให้เซ็นทั้งหมด · ฉบับที่ออกแล้วไม่เปลี่ยนตามแบบที่แก้ทีหลัง" />
      <ContractCenter
        company={serialise(company)}
        companies={serialise(companies)}
        lines={[...CONTRACT_GROUPS, ...Object.values(BUSINESS_LINES).map((l) => ({ key: l.key, label: l.label }))]}
        templates={serialise(templates)}
        contracts={serialise(
          contracts.map((c) => ({ ...c, jobNumber: c.vars?.jobNumber ?? null, customerName: c.vars?.customerName ?? c.vars?.agentName ?? null, vars: undefined }))
        )}
        canManage={canManage}
      />
    </div>
  );
}
