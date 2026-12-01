/**
 * Cloudflare Turnstile verification (§9).
 *
 * When TURNSTILE_SECRET_KEY is unset the check passes — that keeps local
 * development working without a Cloudflare account. Set both the secret and
 * NEXT_PUBLIC_TURNSTILE_SITE_KEY to turn it on; the login form renders the
 * widget only when the public key is present, so the two stay in step.
 */

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function turnstileEnabled() {
  return Boolean(process.env.TURNSTILE_SECRET_KEY);
}

/**
 * สถานะการตั้งค่า Turnstile — ใช้บอกผู้ดูแลว่าอะไรขาด แทนที่จะปล่อยให้ล็อกอินไม่ได้เงียบ ๆ
 *
 * กับดักที่เจอจริง: `NEXT_PUBLIC_*` ถูก **ฝังตอน build** ไม่ใช่อ่านตอนรัน ถ้าใส่ค่า
 * ในไฟล์ .env หลังจาก `npm run build` ไปแล้ว หน้าเว็บจะยังได้ค่าว่างอยู่ ผลคือ
 * ฝั่งเซิร์ฟเวอร์บังคับให้ยืนยันตัวตน แต่หน้าล็อกอินไม่มีกล่องให้กด — ทุกคนเข้าระบบไม่ได้
 * โดยไม่มีอะไรบอกว่าเพราะอะไร
 *
 * ตรวจได้ด้วยการเทียบสองค่า:
 *   inlineSiteKey  ค่าที่ถูกฝังตอน build (อ่านแบบ process.env.NEXT_PUBLIC_… ตรง ๆ)
 *   runtimeSiteKey ค่าที่อยู่ในสภาพแวดล้อมตอนนี้ (อ่านผ่านตัวแปร ตัวรวมโค้ดจึงแทนค่าไม่ได้)
 * ถ้าตัวแรกว่างแต่ตัวหลังมีค่า แปลว่า "ใส่ค่าแล้วแต่ยังไม่ได้ build ใหม่"
 */
export function turnstileStatus() {
  const inlineSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '';
  const runtimeKeyName = 'NEXT_PUBLIC_TURNSTILE_SITE_KEY';
  const runtimeSiteKey = process.env[runtimeKeyName] || '';
  const secret = Boolean(process.env.TURNSTILE_SECRET_KEY);

  if (!secret && !inlineSiteKey) {
    return { enabled: false, siteKey: '', ready: true, problem: null };
  }

  if (secret && !inlineSiteKey) {
    return {
      enabled: true,
      siteKey: '',
      ready: false,
      problem: runtimeSiteKey
        ? 'ใส่ NEXT_PUBLIC_TURNSTILE_SITE_KEY ใน .env แล้วแต่ยังไม่ได้ build ใหม่ — ค่านี้ถูกฝังตอน build จึงต้องรัน `npm run build` แล้วรีสตาร์ทเซิร์ฟเวอร์'
        : 'ตั้ง TURNSTILE_SECRET_KEY ไว้แต่ยังไม่ได้ตั้ง NEXT_PUBLIC_TURNSTILE_SITE_KEY — ต้องมีทั้งคู่ แล้ว build ใหม่',
    };
  }

  if (!secret && inlineSiteKey) {
    return {
      enabled: false,
      siteKey: inlineSiteKey,
      ready: false,
      problem: 'ตั้ง NEXT_PUBLIC_TURNSTILE_SITE_KEY ไว้แต่ยังไม่ได้ตั้ง TURNSTILE_SECRET_KEY — กล่องยืนยันจะขึ้นแต่ระบบไม่ได้ตรวจจริง',
    };
  }

  return { enabled: true, siteKey: inlineSiteKey, ready: true, problem: null };
}

/**
 * @returns {Promise<{ok: boolean, message?: string}>}
 */
export async function verifyTurnstile(token, remoteIp) {
  if (!turnstileEnabled()) return { ok: true };
  if (!token) return { ok: false, message: 'กรุณายืนยันว่าคุณไม่ใช่บอท' };

  try {
    const body = new URLSearchParams({
      secret: process.env.TURNSTILE_SECRET_KEY,
      response: token,
    });
    if (remoteIp) body.set('remoteip', remoteIp);

    const res = await fetch(VERIFY_URL, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json();
    if (data.success) return { ok: true };
    return { ok: false, message: 'การยืนยันตัวตนล้มเหลว กรุณาลองใหม่' };
  } catch {
    // A Cloudflare outage should not lock every employee out of the office system.
    console.warn('[turnstile] verification unreachable — allowing request');
    return { ok: true };
  }
}
