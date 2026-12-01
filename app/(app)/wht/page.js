import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { viewingCompanyId } from '@/lib/company-filter';
import { can, scopeOf } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { PageHeader, Stat } from '@/components/ui';
import { formatBaht } from '@/lib/thai';
import WhtRegister from './WhtRegister';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ทะเบียน 50 ทวิ' };

const ISO_MONTH = /^\d{4}-\d{2}$/;

/**
 * ทะเบียนหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) — ทุกใบที่ระบบออก เรียงตามเลขที่
 * ใช้ทำ ภ.ง.ด.3/53 ประจำเดือน และให้ผู้ตรวจบัญชีสอบยัน (ยอดรวมแยกตามแบบอยู่ด้านบน)
 */
export default async function WhtPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  const month = ISO_MONTH.test(sp?.month ?? '') ? sp.month : new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
  const [y, m] = month.split('-').map(Number);

  const scope = scopeOf(session, 'wht.view');
  const viewing = await viewingCompanyId(session, 'wht.view');
  const companyWhere = scope === 'all' ? (viewing ? { companyId: viewing } : {}) : { companyId: session.companyId };

  const certs = await prisma.whtCertificate.findMany({
    where: { ...companyWhere, issueDate: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) } },
    include: { company: { select: { code: true } } },
    orderBy: [{ direction: 'asc' }, { bookNo: 'asc' }, { runNo: 'asc' }, { createdAt: 'asc' }],
  });
  const companies =
    can(session, 'wht.issue')
      ? await prisma.company.findMany({
          where: scope === 'all' ? { isActive: true } : { id: session.companyId },
          select: { id: true, code: true, name: true },
          orderBy: { code: 'asc' },
        })
      : [];

  const issued = certs.filter((c) => c.direction === 'issued' && c.status === 'issued');
  const sum = (list, k) => list.reduce((s, c) => s + Number(c[k]), 0);
  const pnd3 = issued.filter((c) => c.formType === 'pnd3');
  const pnd53 = issued.filter((c) => c.formType === 'pnd53');

  return (
    <div>
      <PageHeader title="ทะเบียน 50 ทวิ" description="หนังสือรับรองการหักภาษี ณ ที่จ่ายที่ออกจากระบบ (พิมพ์ลงฟอร์มทางการของกรมสรรพากร) · ใช้ทำ ภ.ง.ด.3/53 ประจำเดือน" />
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4 mb-5">
        <Stat label="ออกในเดือนนี้" value={issued.length} sub={`ภาษีรวม ${formatBaht(sum(issued, 'totalTax'), { decimals: 2 })}`} icon="FileBadge" tone="brand" />
        <Stat label="ภ.ง.ด.3 (บุคคลธรรมดา)" value={formatBaht(sum(pnd3, 'totalTax'), { decimals: 2 })} sub={`${pnd3.length} ใบ · จ่าย ${formatBaht(sum(pnd3, 'totalAmount'), { decimals: 0 })}`} icon="User" tone="info" />
        <Stat label="ภ.ง.ด.53 (นิติบุคคล)" value={formatBaht(sum(pnd53, 'totalTax'), { decimals: 2 })} sub={`${pnd53.length} ใบ · จ่าย ${formatBaht(sum(pnd53, 'totalAmount'), { decimals: 0 })}`} icon="Building2" tone="info" />
        <Stat label="ร่างให้ลูกค้า" value={certs.filter((c) => c.direction === 'customer_draft' && c.status === 'issued').length} sub="ลูกค้าเป็นผู้หัก" icon="FilePen" tone="ok" />
      </div>
      <WhtRegister month={month} certs={serialise(certs)} companies={serialise(companies)} canIssue={can(session, 'wht.issue')} />
    </div>
  );
}
