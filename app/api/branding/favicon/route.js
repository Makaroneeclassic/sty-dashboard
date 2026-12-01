/**
 * GET /api/branding/favicon — ไอคอนแท็บเบราว์เซอร์ของระบบ
 *
 * **ไม่ตรวจสิทธิ์โดยตั้งใจ** — เบราว์เซอร์ขอไฟล์นี้ตั้งแต่หน้าเข้าสู่ระบบซึ่งยังไม่มี
 * session และบางครั้งขอจากบริบทที่ไม่ส่งคุกกี้มาด้วย ถ้าบังคับล็อกอินจะได้ไอคอน
 * ว่างเปล่าในหน้าที่คนเห็นบ่อยที่สุด — และไอคอนก็ไม่ใช่ข้อมูลลับอยู่แล้ว
 *
 * ส่งไบต์ผ่านเซิร์ฟเวอร์แทนการ redirect ไป R2 เพราะปลายทางนั้นเป็นคนละโดเมนและ
 * key เปลี่ยนทุกครั้งที่อัปโหลดใหม่ — การให้ path คงที่ทำให้ใส่ไว้ใน <link rel="icon">
 * ได้ตรง ๆ โดยไม่ต้องแก้ทุกครั้งที่เปลี่ยนรูป
 *
 * ยังไม่ได้ตั้งไอคอน → 404 เปล่า ๆ ซึ่งเบราว์เซอร์จัดการเองได้ (ใช้ไอคอนเริ่มต้น)
 */

import { getSetting } from '@/lib/settings';
import { readLocal, mimeFromKey, storageMode, resolveDownloadUrl } from '@/lib/storage';

export const dynamic = 'force-dynamic';

export async function GET() {
  const key = await getSetting('branding.faviconKey');
  if (!key) return new Response(null, { status: 404 });

  try {
    const headers = {
      'content-type': mimeFromKey(key),
      /**
       * แคชได้นานเพราะ URL นี้มี ?v= ของเวลาที่อัปโหลดล่าสุดติดไปด้วยเสมอ
       * (ดู app/layout.js) เปลี่ยนรูปแล้วเบราว์เซอร์จึงเห็นทันทีจาก URL ที่ต่างออกไป
       */
      'cache-control': 'public, max-age=86400',
    };

    if (storageMode() === 'local') {
      return new Response(await readLocal(key), { headers });
    }

    const upstream = await fetch(resolveDownloadUrl(key));
    if (!upstream.ok) return new Response(null, { status: 404 });
    return new Response(upstream.body, { headers });
  } catch {
    return new Response(null, { status: 404 });
  }
}
