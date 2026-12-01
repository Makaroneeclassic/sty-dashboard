import PublicFilePanel from './PublicFilePanel';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'ไฟล์ที่แชร์ให้คุณ',
  // ลิงก์แชร์ไม่ควรถูก index — คนที่ควรเห็นคือคนที่ได้รับลิงก์เท่านั้น
  robots: { index: false, follow: false },
};

/**
 * หน้าที่คนนอกองค์กรเปิดจากลิงก์แชร์
 *
 * อยู่นอก (app) layout จึงไม่มีเมนูและไม่ต้องล็อกอิน — โครงเดียวกับหน้า /q/:token
 * ที่ลูกค้าเปิดเซ็นใบเสนอราคา
 */
export default async function PublicDrivePage({ params }) {
  const { token } = await params;

  return (
    <div className="min-h-dvh grid place-items-center bg-[var(--color-surface-muted)] p-4">
      <PublicFilePanel token={token} />
    </div>
  );
}
