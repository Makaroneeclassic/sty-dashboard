import './globals.css';
import { Toaster } from 'react-hot-toast';

/**
 * ไอคอนแท็บมาจากหน้าตั้งค่า ไม่ใช่ไฟล์ตายตัวใน repo
 *
 * ต้องเป็น generateMetadata (ไม่ใช่ metadata แบบคงที่) เพราะต้องอ่านฐานข้อมูล —
 * และต้องมี ?v= ของเวลาที่อัปโหลดล่าสุด ไม่งั้นเบราว์เซอร์จะยังโชว์ไอคอนเดิมที่
 * แคชไว้ต่อไปอีกนาน ทั้งที่เปลี่ยนรูปแล้ว
 *
 * ยังไม่ได้ตั้งไอคอน = ไม่ใส่ icons เลย ปล่อยให้เบราว์เซอร์ใช้ค่าเริ่มต้นของมัน
 */
export async function generateMetadata() {
  const version = await faviconVersion();
  return {
    title: {
      default: 'ระบบหลังบ้าน | Multi-Business System',
      template: '%s | ระบบหลังบ้าน',
    },
    description: 'ระบบหลังบ้านจัดการธุรกิจหลายบริษัท — HR, การเงิน, ฝ่ายตัดต่อ, ปฏิทินและวันลา',
    ...(version
      ? {
          icons: {
            icon: `/api/branding/favicon?v=${version}`,
            apple: `/api/branding/favicon?v=${version}`,
          },
        }
      : {}),
  };
}

/**
 * ค่าที่เปลี่ยนทุกครั้งที่อัปโหลดไอคอนใหม่ — ใช้เป็นตัวล้างแคชของเบราว์เซอร์
 *
 * อ่านไม่ได้ก็ไม่ต้องมีไอคอน ดีกว่าทำให้ทุกหน้าในระบบพังเพราะฐานข้อมูลมีปัญหา
 * ตอนเรนเดอร์ layout ซึ่งเป็นชั้นนอกสุดของทุกหน้า
 */
async function faviconVersion() {
  try {
    const { prisma } = await import('@/lib/db');
    const row = await prisma.systemSetting.findUnique({
      where: { key: 'branding.faviconKey' },
      select: { value: true, updatedAt: true },
    });
    if (!row?.value) return null;
    return String(row.updatedAt.getTime());
  } catch {
    return null;
  }
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f1f5f9' },
    { media: '(prefers-color-scheme: dark)', color: '#0b1120' },
  ],
};

export default function RootLayout({ children }) {
  return (
    <html lang="th">
      <head>
        {/* Noto Sans Thai renders Thai vowel/tone stacks correctly at small sizes,
            which matters in dense tables where system fonts clip the upper marks. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+Thai:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        {children}
        <Toaster
          position="top-right"
          toastOptions={{
            duration: 3500,
            style: {
              background: '#0f172a',
              color: '#f8fafc',
              borderRadius: '0.625rem',
              fontSize: '0.875rem',
              padding: '0.75rem 1rem',
              fontFamily: "'Noto Sans Thai', system-ui, sans-serif",
            },
            success: { iconTheme: { primary: '#22c55e', secondary: '#0f172a' } },
            error: { iconTheme: { primary: '#f87171', secondary: '#0f172a' } },
          }}
        />
      </body>
    </html>
  );
}
