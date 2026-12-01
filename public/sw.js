/**
 * Service worker — ทำให้ระบบเปิดได้แม้สัญญาณหลุด (โหมดหน้างาน)
 *
 * กติกาที่ตั้งใจ:
 *   1. **ไม่แคชคำขอ API เลย** — ข้อมูลเงิน สต๊อก และสถานะงานต้องสดเสมอ
 *      หน้าจอที่โชว์ยอดเก่าจากแคชอันตรายกว่าหน้าจอที่บอกว่าออฟไลน์
 *   2. แคชเฉพาะไฟล์หน้าตา (JS/CSS/ฟอนต์/ไอคอน) แบบ stale-while-revalidate
 *      แอปจึงเปิดขึ้นเร็วและยังเปิดขึ้นได้ตอนเน็ตหลุด
 *   3. คำขอหน้าเว็บที่ล้มเพราะออฟไลน์ ตอบด้วยหน้า /offline ที่อธิบายสถานการณ์
 *      และบอกว่ารูปที่ถ่ายไว้ยังอยู่ในคิว
 */

const VERSION = 'v1';
const SHELL = `shell-${VERSION}`;
const OFFLINE_URL = '/offline';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) => cache.addAll([OFFLINE_URL])).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== SHELL).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // ข้อมูลสดเท่านั้น — ไม่แตะแคชสำหรับ API และไฟล์แนบ
  if (url.pathname.startsWith('/api/')) return;

  // ไฟล์หน้าตา: ใช้ของในแคชก่อน แล้วอัปเดตเบื้องหลัง
  if (url.pathname.startsWith('/_next/static/') || /\.(css|js|woff2?|png|svg|ico)$/.test(url.pathname)) {
    event.respondWith(
      caches.open(SHELL).then(async (cache) => {
        const hit = await cache.match(request);
        const fresh = fetch(request)
          .then((res) => {
            if (res.ok) cache.put(request, res.clone());
            return res;
          })
          .catch(() => hit);
        return hit ?? fresh;
      })
    );
    return;
  }

  // หน้าเว็บ: ลองต่อเน็ตก่อนเสมอ ล้มแล้วค่อยตอบหน้าออฟไลน์
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match(OFFLINE_URL).then((r) => r ?? new Response('ออฟไลน์', { status: 503 })))
    );
  }
});
