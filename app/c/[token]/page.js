import { prisma } from '@/lib/db';
import { serialise } from '@/lib/json';
import ContractDoc from '@/components/ContractDoc';
import PrintButton from '@/components/PrintButton';
import { CONTRACT_KINDS } from '@/lib/contract-kinds';
import { contractByToken } from '@/lib/contracts';
import PublicSign from './PublicSign';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'เอกสารให้ลงนาม',
  robots: { index: false, follow: false },
};

/**
 * หน้าที่ช่าง/ลูกค้าเปิดจากลิงก์ — อ่านสัญญาแล้วเซ็นบนมือถือได้เลย ไม่ต้องล็อกอิน
 * เซ็นแล้วยังเปิดลิงก์เดิมดู/พิมพ์ฉบับที่เซ็นได้จนลิงก์หมดอายุ
 */
export default async function PublicContractPage({ params }) {
  const { token } = await params;
  const contract = await contractByToken(token);

  if (!contract) {
    return (
      <main className="min-h-dvh grid place-items-center p-6 bg-[var(--color-page)]">
        <div className="card max-w-md w-full">
          <div className="card-body text-center space-y-2">
            <h1 className="text-lg font-bold">เปิดเอกสารนี้ไม่ได้</h1>
            <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
              ลิงก์นี้อาจหมดอายุ ถูกยกเลิก หรือไม่ถูกต้อง
              <br />
              กรุณาติดต่อผู้ที่ส่งลิงก์ให้คุณเพื่อขอลิงก์ใหม่
            </p>
          </div>
        </div>
      </main>
    );
  }

  const company = await prisma.company.findUnique({ where: { id: contract.companyId }, select: { name: true, legalName: true } });
  const spec = CONTRACT_KINDS[contract.kind];
  const { tokenHash, signedIp, signedUserAgent, ...safe } = contract;

  return (
    <main className="min-h-dvh bg-[var(--color-page)] py-6 px-4 space-y-4">
      <div className="mx-auto max-w-3xl flex flex-wrap items-center justify-between gap-2 no-print">
        <p className="text-sm text-[var(--color-ink-soft)]">
          {contract.status === 'signed' ? 'เอกสารนี้เซ็นเรียบร้อยแล้ว — บันทึกเป็น PDF เก็บไว้ได้' : 'กรุณาอ่านเอกสารให้ครบ แล้วเซ็นชื่อท้ายหน้า'}
        </p>
        <PrintButton />
      </div>
      <ContractDoc contract={serialise(safe)} companyName={company?.legalName || company?.name} />
      {contract.status === 'pending' ? (
        <div className="mx-auto max-w-3xl">
          <PublicSign token={token} defaultName={contract.signerName ?? ''} signerLabel={spec?.signerLabel ?? 'ผู้เซ็น'} />
        </div>
      ) : null}
    </main>
  );
}
