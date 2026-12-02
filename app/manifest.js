/**
 * PWA manifest — ติดตั้งลงหน้าจอโฮมของมือถือได้
 *
 * `display: standalone` ทำให้เปิดแล้วไม่มีแถบที่อยู่ของเบราว์เซอร์ — คนขับที่ต้อง
 * ถ่ายรูปเลขไมล์กลางแดดจะได้ไม่ต้องเล็งปุ่มเล็ก ๆ และไม่เผลอกดปิดแท็บ
 *
 * ทางลัด (shortcuts) ชี้ไปหน้าที่คนหน้างานใช้จริงสองหน้า กดค้างที่ไอคอนแล้วเข้าได้เลย
 */
export default function manifest() {
  return {
    name: 'ระบบหลังบ้าน Multi-Business',
    short_name: 'หลังบ้าน',
    description: 'ขายหน้าร้าน · สินค้า · เอกสารขาย · ลงเวลาเข้างาน',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#f8fafc',
    theme_color: '#1e3a8a',
    lang: 'th',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'ลงเวลาเข้างาน', short_name: 'ลงเวลา', url: '/attendance' },
      { name: 'ขายหน้าร้าน', short_name: 'POS', url: '/pos' },
    ],
  };
}
