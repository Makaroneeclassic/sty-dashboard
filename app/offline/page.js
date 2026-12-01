/**
 * หน้าที่ service worker ตอบเมื่อเปิดหน้าอื่นไม่ได้เพราะไม่มีเน็ต
 *
 * ตั้งใจให้เป็น static ล้วน ไม่มีการเรียกข้อมูลใด ๆ — เพราะตอนที่หน้านี้ถูกใช้
 * คือตอนที่เรียกอะไรไม่ได้อยู่แล้ว
 */
export const metadata = { title: 'ออฟไลน์' };

export default function OfflinePage() {
  return (
    <div className="min-h-dvh grid place-items-center p-6 bg-[var(--color-bg,#f8fafc)]">
      <div className="max-w-md text-center space-y-3">
        <p className="text-5xl">📶</p>
        <h1 className="text-xl font-bold">ตอนนี้ไม่มีสัญญาณอินเทอร์เน็ต</h1>
        <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
          หน้านี้เปิดจากเครื่องของคุณเอง จึงยังเห็นได้แม้เน็ตหลุด
          <br />
          <strong>รูปที่ถ่ายไว้ไม่หาย</strong> — ระบบเก็บไว้ในเครื่องแล้ว
          และจะส่งขึ้นระบบให้อัตโนมัติทันทีที่กลับมามีสัญญาณ
        </p>
        <p className="text-sm text-[var(--color-ink-muted)]">
          ลองย้ายไปที่ที่สัญญาณดีขึ้น แล้วกดปุ่มด้านล่าง
        </p>
        <a href="/" className="btn btn-primary btn-sm">
          ลองใหม่อีกครั้ง
        </a>
      </div>
    </div>
  );
}
