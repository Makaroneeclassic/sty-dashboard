import { prisma } from '@/lib/db';
import { serialise } from '@/lib/json';
import { companySignature, templateFor } from '@/lib/contracts';
import { COMPANY_FOR_CONTRACT, inviteByToken } from '@/lib/sales-invite';
import JoinForm from './JoinForm';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'ลงทะเบียนเซลฟรีแลนซ์',
  robots: { index: false, follow: false },
};

/**
 * ผู้สมัครเปิดลิงก์เชิญ — กรอกข้อมูล อ่านสัญญา (เติมชื่อ/บัญชี/เรทให้เห็นสด) แล้วเซ็น
 * ไม่ต้องล็อกอิน · ลิงก์ผิด/หมดอายุ/ใช้ครบ = หน้าแจ้งเฉย ๆ ไม่บอกว่ามีลิงก์อยู่จริงไหม
 */
export default async function JoinPage({ params }) {
  const { token } = await params;
  const invite = await inviteByToken(token);

  if (!invite) {
    return (
      <main className="min-h-dvh grid place-items-center p-6 bg-[var(--color-page)]">
        <div className="card max-w-md w-full">
          <div className="card-body text-center space-y-2">
            <h1 className="text-lg font-bold">เปิดลิงก์นี้ไม่ได้</h1>
            <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
              ลิงก์ลงทะเบียนอาจหมดอายุ ถูกใช้ครบแล้ว หรือถูกยกเลิก
              <br />
              กรุณาติดต่อผู้ที่ส่งลิงก์ให้คุณเพื่อขอลิงก์ใหม่
            </p>
          </div>
        </div>
      </main>
    );
  }

  const [company, template, signer] = await Promise.all([
    prisma.company.findUnique({ where: { id: invite.companyId }, select: COMPANY_FOR_CONTRACT }),
    templateFor(invite.companyId, 'sales_freelance'),
    prisma.company.findUnique({ where: { id: invite.companyId }, select: { signatureKey: true } }),
  ]);
  // บริษัทลงนามให้ทันทีหลังส่ง — บอกผู้สมัครล่วงหน้าว่าไม่ต้องรอ
  // และแสดงลายเซ็นกรรมการในสัญญาให้เห็นตั้งแต่ตอนอ่าน (ลายเซ็นเดียวกับที่จะประทับจริง)
  const counter = invite.autoCountersign && signer?.signatureKey ? await companySignature(invite.companyId) : null;
  const autoSign = Boolean(counter);

  return (
    <main className="min-h-dvh bg-[var(--color-page)] py-6 px-4">
      <JoinForm token={token} company={serialise(company)} template={{ title: template.title, body: template.body }} autoSign={autoSign} counter={counter} />
    </main>
  );
}
