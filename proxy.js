/**
 * Proxy — the outer auth perimeter.
 *
 * (Next.js 16 renamed the `middleware` file convention to `proxy`; the export
 * must be named `proxy` or be the default export.)
 *
 * Deny-by-default: everything matched below needs a valid session cookie unless
 * it is on PUBLIC_PATHS. A route added tomorrow is protected the moment the
 * file is created, not when someone remembers to add a guard.
 *
 * Role and record-level rules stay in the route handlers (lib/session.js) —
 * this file only answers "is this caller logged in, and may they enter here?".
 *
 * Runs before rendering in an isolated runtime, so the JWT is verified with
 * `jose` directly rather than importing lib/auth (which pulls in bcrypt).
 */

import { NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { permissionForPath } from './lib/nav.js';
import { can, scopeOf } from './lib/rbac.js';
import { publicUrl } from './lib/public-url.js';

const AUTH_COOKIE = 'office_session';
// ต้องตรงกับ lib/auth.js (ไฟล์นี้ import lib/auth ไม่ได้ — ใช้ node:crypto)
const REFRESH_ATTEMPT_COOKIE = 'office_refresh_try';

/**
 * Reachable without a session.
 * /api/cron/* authenticates itself with a Bearer CRON_SECRET (a scheduler has
 * no cookie), so it is exempt here and guards itself.
 */
const PUBLIC_PATHS = [
  '/login',
  '/invite',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/refresh',
  '/api/auth/invitation',
  '/api/cron',
  '/api/health',
  // ลิงก์ใบเสนอราคาที่ส่งให้ลูกค้าเซ็นรับ — ลูกค้าไม่มีบัญชีในระบบ
  // ความปลอดภัยอยู่ที่ token ในลิงก์ (เก็บเป็น sha256 hash ในฐานข้อมูล)
  '/q',
  // ลิงก์ให้ผู้บริหารเซ็นอนุมัติใบเสนอราคา — หลักการเดียวกับ /q แต่คนละ token
  // และคนละช่องลายเซ็น (ผู้มีอำนาจลงนาม ไม่ใช่ผู้สั่งซื้อ)
  //
  // ผู้บริหารหลายคนไม่มีบัญชีในระบบ หรือมีแต่เปิดจากมือถือที่ไม่ได้ล็อกอินค้างไว้
  // ถ้าบังคับล็อกอิน ลิงก์ก็ไม่มีประโยชน์อะไรเลย
  '/s',
  // ลิงก์แชร์ไฟล์ออกไปนอกองค์กร — หลักการเดียวกับ /q
  '/d',
  // ลิงก์ให้ช่าง/ลูกค้าเซ็นสัญญาของงาน (สัญญารับงานติดตั้ง · ใบส่งมอบงาน) — หลักการเดียวกับ /q
  '/c',
  // ลิงก์เชิญลงทะเบียนเป็นเซลฟรีแลนซ์ (กรอกข้อมูล + เซ็นสัญญา) — ผู้สมัครยังไม่มีบัญชี
  '/join',
  // ลิงก์แชร์รายงาน AI คอนเทนต์ TikTok (อ่านอย่างเดียว) — ส่งให้ช่างภาพ/ทีมนอกที่ไม่มีบัญชี
  '/ct',
  // หน้าใบรับประกันที่ลูกค้าสแกน QR บนใบเสร็จ — ความปลอดภัยอยู่ที่ลายเซ็น HMAC ในลิงก์ (lib/warranty.js)
  '/w',
  '/api/public',
  // ไฟล์ของ PWA — service worker ต้องโหลดได้ก่อนล็อกอิน ไม่งั้นหน้าออฟไลน์ก็ใช้ไม่ได้
  // ทั้งสามไฟล์ไม่มีข้อมูลของใครอยู่ในนั้นเลย
  '/sw.js',
  '/manifest.webmanifest',
  '/offline',
  // ไอคอนแท็บเบราว์เซอร์ — ถูกขอตั้งแต่หน้าเข้าสู่ระบบซึ่งยังไม่มี session
  // และบางบริบทเบราว์เซอร์ไม่ส่งคุกกี้มาด้วย ไม่ใช่ข้อมูลลับอยู่แล้ว
  '/api/branding/favicon',
];

/**
 * หน้าที่ต้องมีสิทธิ์ระดับ "ทั้งบริษัท" ขึ้นไปถึงจะเปิดได้
 *
 * ไม่ตัดสินจาก **ตำแหน่ง** แต่ดูจาก **ขอบเขตของสิทธิ์** ที่ถืออยู่จริง —
 * สิทธิ์อย่าง employee.view พนักงานทั่วไปได้ขอบเขต 'self' (ดูข้อมูลตัวเอง) ซึ่งไม่ควร
 * เปิดหน้าทะเบียนพนักงานทั้งบริษัท แต่คนที่ฝ่ายบุคคลตั้งสิทธิ์ให้เป็น 'own' หรือ 'all'
 * ต้องเข้าได้จริงแม้ตำแหน่งจะเป็น employee
 *
 * เดิมเช็คว่า `session.role === 'employee'` แล้วเด้งทิ้งทันที ทำให้การตั้งสิทธิ์
 * รายบุคคลไม่มีผลเลยกับสามหน้านี้ — เมนูโชว์ให้กดแต่กดแล้วเด้งกลับหน้าแรก
 * (เจอจริง: พนักงานที่ได้สิทธิ์ "ดูข้อมูลพนักงานทุกบริษัท" เปิด /employees ไม่ได้)
 */
const COMPANY_WIDE_PREFIXES = ['/employees', '/settings', '/audit'];

/** ถือสิทธิ์นี้ในระดับทั้งบริษัทขึ้นไปไหม ('self' = เห็นแต่ของตัวเอง ยังไม่พอ) */
function hasCompanyWideScope(session, permissions) {
  return (permissions ?? []).some((p) => {
    const scope = scopeOf(session, p);
    return scope === 'own' || scope === 'all';
  });
}

function isPublic(pathname) {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function secretKey() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) return null;
  return new TextEncoder().encode(s);
}

async function getSession(request) {
  const token = request.cookies.get(AUTH_COOKIE)?.value;
  const key = secretKey();
  if (!token || !key) return null;
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] });
    return payload;
  } catch {
    return null;
  }
}

function redirectToLogin(request) {
  const url = publicUrl(request, '/login');
  if (request.nextUrl.pathname !== '/') {
    url.searchParams.set('next', request.nextUrl.pathname);
  }
  return NextResponse.redirect(url);
}

export async function proxy(request) {
  const { pathname } = request.nextUrl;
  const isApi = pathname.startsWith('/api');

  if (isPublic(pathname)) return NextResponse.next();

  const session = await getSession(request);
  if (!session) {
    if (isApi) return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบ' }, { status: 401 });
    /**
     * access token หมดอายุ ≠ ออกจากระบบ — ลองต่ออายุด้วย refresh token ก่อน
     *
     * proxy อ่าน refresh cookie ไม่ได้ (ผูก path ไว้ที่ /api/auth) และคุยกับฐานข้อมูลไม่ได้
     * จึงส่งไปที่ /api/auth/refresh ซึ่งต่ออายุแล้วพากลับมาหน้าเดิม หรือไปหน้า login ถ้าต่อไม่ได้
     * ธง REFRESH_ATTEMPT_COOKIE กันวนลูปในกรณีที่ต่ออายุแล้วยังตรวจ token ไม่ผ่าน
     */
    if (!request.cookies.get(REFRESH_ATTEMPT_COOKIE)?.value) {
      const url = publicUrl(request, '/api/auth/refresh');
      url.searchParams.set('next', `${request.nextUrl.pathname}${request.nextUrl.search}`);
      return NextResponse.redirect(url);
    }
    return redirectToLogin(request);
  }

  if (COMPANY_WIDE_PREFIXES.some((p) => pathname.startsWith(p))) {
    if (!hasCompanyWideScope(session, permissionForPath(pathname))) {
      return isApi
        ? NextResponse.json({ error: 'ไม่มีสิทธิ์ใช้งานส่วนนี้' }, { status: 403 })
        : NextResponse.redirect(publicUrl(request, '/'));
    }
  }

  // ---- สิทธิ์รายหน้า ----
  // ใช้ตารางเดียวกับเมนู (lib/nav.js) และ can() ตัวเดียวกับที่ API ใช้ ลิงก์ที่เมนู
  // ซ่อนไว้จึงเปิดด้วยการพิมพ์ URL เองไม่ได้ด้วย — สองอย่างนี้เคยแยกกันจนหน้าใหม่
  // ที่ไม่ได้ถูกใส่ในรายชื่อ prefix หลุดให้พนักงานทั่วไปเปิดดูได้
  //
  // ไม่บังคับกับ /api — แต่ละ route ตรวจสิทธิ์ของตัวเองด้วย authorize() อยู่แล้ว
  // และหลายเส้นใช้สิทธิ์คนละตัวกับหน้าเว็บที่เรียกมัน
  if (!isApi) {
    // บางหน้าเข้าได้ด้วยสิทธิ์ตัวใดตัวหนึ่ง (เช่น /payroll เข้าได้ทั้งคนที่ดูสลิปตัวเอง
    // และผู้ตรวจบัญชีที่ดูรอบเงินเดือนของบริษัท) จึงผ่านเมื่อ "มีสักตัว"
    const permissions = permissionForPath(pathname);
    if (permissions?.length && !permissions.some((p) => can(session, p))) {
      return NextResponse.redirect(publicUrl(request, '/'));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Everything except Next internals, the favicon, and public asset files.
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
