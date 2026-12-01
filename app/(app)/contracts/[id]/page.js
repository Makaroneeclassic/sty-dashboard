import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { getSession, ownsCompany } from '@/lib/session';
import { can } from '@/lib/rbac';
import { serialise, isUuid } from '@/lib/json';
import ContractDoc from '@/components/ContractDoc';
import PrintButton from '@/components/PrintButton';
import { CONTRACT_KINDS } from '@/lib/contract-kinds';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'สัญญา' };

/** ดู/พิมพ์สัญญาหนึ่งฉบับ (ภายใน) — ฉบับที่ยกเลิกยังเปิดดูได้ พร้อมป้ายบอกชัด ๆ */
export default async function ContractViewPage({ params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const session = await getSession();
  const contract = await prisma.jobContract.findUnique({ where: { id } });
  if (!contract) notFound();
  const allowed =
    (can(session, 'contract.view') && ownsCompany(session, contract.companyId, 'contract.view')) ||
    (can(session, 'contract.manage') && ownsCompany(session, contract.companyId, 'contract.manage')) ||
    (contract.kind === 'sales_freelance' && can(session, 'commission.manage') && ownsCompany(session, contract.companyId, 'commission.manage')) ||
    (can(session, 'film.jobs') && ownsCompany(session, contract.companyId, 'film.jobs'));
  if (!allowed) notFound();

  const company = await prisma.company.findUnique({ where: { id: contract.companyId }, select: { name: true, legalName: true } });
  const { tokenHash, ...safe } = contract;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 no-print">
        <p className="text-sm text-[var(--color-ink-soft)]">
          {CONTRACT_KINDS[contract.kind]?.label ?? contract.kind} ·{' '}
          {contract.status === 'signed'
            ? `เซ็นแล้วโดย ${contract.signerName} (${contract.signedVia === 'link' ? 'ผ่านลิงก์' : 'บนเครื่องหน้างาน'}) · IP ${contract.signedIp ?? '-'}${
                contract.counterSignedAt ? ` · กรรมการลงนามแล้ว (${contract.counterSignerName})` : ''
              }`
            : contract.status === 'void'
              ? 'ฉบับนี้ถูกยกเลิกแล้ว'
              : 'รอเซ็น'}
        </p>
        <PrintButton />
      </div>
      {contract.status === 'void' ? (
        <p className="rounded-lg bg-[var(--color-danger-soft)] px-3 py-2 text-sm text-[var(--color-danger)] no-print">ฉบับนี้ถูกยกเลิก — ไม่ใช่ฉบับที่มีผล</p>
      ) : null}
      <ContractDoc contract={serialise(safe)} companyName={company?.legalName || company?.name} />
    </div>
  );
}
