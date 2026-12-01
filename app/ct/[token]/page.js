import ContentReportBody from '@/components/ContentReportBody';
import { PrintReportButton, SaveImageButton } from '@/components/ContentReportTools';
import { reportByShareToken } from '@/lib/content-ai-share';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'คอนเทนต์ TikTok',
  robots: { index: false, follow: false },
};

/**
 * ลิงก์แชร์สาธารณะของรายงาน AI คอนเทนต์ — เปิดได้โดยไม่ต้องล็อกอิน อ่านอย่างเดียว
 * แสดงเฉพาะแผนคอนเทนต์ (ไม่มีข้อมูลบริษัท ผลค้นดิบ หรือการตั้งค่าหัวข้อ)
 */
export default async function PublicContentReportPage({ params }) {
  const { token } = await params;
  const r = await reportByShareToken(token);

  if (!r) {
    return (
      <main className="min-h-dvh grid place-items-center p-6 bg-[var(--color-page)]">
        <div className="card max-w-md w-full">
          <div className="card-body text-center space-y-2">
            <h1 className="text-lg font-bold">เปิดลิงก์นี้ไม่ได้</h1>
            <p className="text-sm text-[var(--color-ink-soft)]">ลิงก์อาจถูกปิดหรือเปลี่ยนใหม่แล้ว — ขอลิงก์ล่าสุดจากผู้ที่ส่งให้คุณ</p>
          </div>
        </div>
      </main>
    );
  }

  const date = r.createdAt.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <main className="min-h-dvh bg-[var(--color-page)] px-4 py-6">
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="no-print flex flex-wrap justify-end gap-2">
          <PrintReportButton />
          <SaveImageButton targetId="content-report" filename={`content-${r.createdAt.toISOString().slice(0, 10)}.png`} />
        </div>
        <div id="content-report" className="space-y-4 bg-[var(--color-page)]">
          <header>
            <p className="text-xs font-medium text-[#fe2c55]">🎬 คอนเทนต์ TikTok · {r.profile.businessName}</p>
            <h1 className="text-xl font-bold">{date}</h1>
          </header>
          <ContentReportBody report={r} customTypes={r.profileSnapshot?.customContentTypes ?? r.profile.customContentTypes} imageBase={`/api/public/content-image/${token}/`} />
        </div>
      </div>
    </main>
  );
}
