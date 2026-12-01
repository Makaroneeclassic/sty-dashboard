/**
 * POST /api/auth/refresh            — ต่ออายุเบื้องหลัง (AppShell เรียกเมื่อกลับมาที่แท็บ/ทุกชั่วโมง)
 * GET  /api/auth/refresh?next=/path — proxy ส่งมาที่นี่เมื่อ access token หมดอายุระหว่างเปิดหน้า
 *                                     ต่ออายุสำเร็จ = กลับไปหน้าเดิม · ไม่สำเร็จ = หน้าเข้าสู่ระบบ
 *
 * เดิมไม่มีใครเรียกปลายทางนี้เลย — access token หมด (8 ชม.) แล้ว proxy เด้งไปหน้า login
 * ทันที ทั้งที่ refresh token ยังใช้ได้อีกหลายสัปดาห์ ผู้ใช้จึงหลุดทุกเช้า
 *
 * Rotating refresh with reuse detection (§9). Each successful refresh revokes
 * the presented token and issues a new one inside the same `familyId`. If a
 * token that has already been used comes back, the whole family is revoked —
 * the only way that happens is a copy of the cookie leaking, and revoking the
 * family logs both the thief and the victim out rather than guessing which is
 * which.
 */

import { prisma } from '@/lib/db';
import {
  signAccessToken,
  generateOpaqueToken,
  sha256,
  AUTH_COOKIE,
  REFRESH_COOKIE,
  accessCookieOptions,
  refreshCookieOptions,
  clearedCookieOptions, SESSION_TTL_DAYS, REFRESH_ATTEMPT_COOKIE } from '@/lib/auth';
import { permissionMap } from '@/lib/rbac';
import { writeAudit, clientIp } from '@/lib/audit';
import { ok, unauthorized, serverError } from '@/lib/json';
import { NextResponse } from 'next/server';

/**
 * ใช้ token ที่เพิ่งหมุนไปซ้ำได้ภายในกี่วินาที โดยไม่ถือว่าถูกขโมย
 *
 * ตอนเปิดเครื่องตอนเช้า เบราว์เซอร์ยิงหลายคำขอพร้อมกัน (โหลดหน้า + แท็บอื่น + ต่ออายุ
 * เบื้องหลัง) ทุกตัวถือ refresh token ตัวเดิม — ตัวแรกหมุนไปแล้ว ตัวที่สองมาถึงทีหลัง
 * ไม่กี่ร้อยมิลลิวินาที ถ้านับเป็นการขโมย ทั้งตระกูลถูกเพิกถอนแล้วผู้ใช้หลุดทันที
 */
const ROTATION_GRACE_MS = 60_000;

/** หน้าที่จะกลับไปหลังต่ออายุ — เฉพาะ path ในเว็บนี้เท่านั้น (กัน open redirect) */
function safeNext(value) {
  const v = String(value ?? '/');
  return v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/api/') ? v : '/';
}

export async function GET(request) {
  const next = safeNext(request.nextUrl.searchParams.get('next'));
  const result = await rotate(request);
  // สร้างจาก nextUrl ไม่ใช่ request.url — หลัง reverse proxy ตัวหลังอาจเป็นโฮสต์ภายใน (localhost)
  const target = request.nextUrl.clone();
  const [path, query = ''] = (result.ok ? next : '/login').split('?');
  target.pathname = path;
  target.search = query ? `?${query}` : '';
  if (!result.ok && next !== '/') target.searchParams.set('next', next);
  const response = NextResponse.redirect(target);
  if (result.ok) {
    response.cookies.set(AUTH_COOKIE, result.accessToken, accessCookieOptions());
    response.cookies.set(REFRESH_COOKIE, result.refreshToken, refreshCookieOptions());
  } else {
    clearCookies(response);
  }
  // กันวนลูป: proxy เห็นธงนี้แล้วไม่ส่งกลับมาต่ออายุซ้ำ ถ้าต่ออายุแล้วยังเข้าไม่ได้
  response.cookies.set(REFRESH_ATTEMPT_COOKIE, '1', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 20 });
  return response;
}

export async function POST(request) {
  const result = await rotate(request);
  if (result.error) return serverError();
  if (!result.ok) {
    const response = unauthorized(result.message ?? 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
    clearCookies(response);
    return response;
  }
  const response = ok({ user: result.claims });
  response.cookies.set(AUTH_COOKIE, result.accessToken, accessCookieOptions());
  response.cookies.set(REFRESH_COOKIE, result.refreshToken, refreshCookieOptions());
  return response;
}

async function rotate(request) {
  const presented = request.cookies.get(REFRESH_COOKIE)?.value;
  if (!presented) return { ok: false };

  try {
    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(presented) },
      include: {
        user: {
          include: {
            company: { select: { name: true } },
            employee: { include: { department: { select: { id: true, isVideoTeam: true } } } },
            permissions: { select: { permission: true, effect: true, scope: true } },
          },
        },
      },
    });

    if (!stored) return { ok: false };

    // คำขอที่วิ่งชนกันตอนเพิ่งหมุน (ดู ROTATION_GRACE_MS) — ออกตัวใหม่ในตระกูลเดิมให้
    // ส่วนตัวที่ถูกเพิกถอนเพราะออกจากระบบ (revokedAt โดยไม่มี usedAt) ไม่เข้าเงื่อนไขนี้
    const racing =
      stored.usedAt && stored.revokedAt && Date.now() - new Date(stored.usedAt).getTime() < ROTATION_GRACE_MS;

    // Replay of a token we already rotated away — burn the family.
    if ((stored.usedAt || stored.revokedAt) && !racing) {
      await prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await writeAudit({
        session: { sub: stored.userId, email: stored.user?.email, companyId: stored.user?.companyId },
        action: 'auth.refresh_reuse_detected',
        entityType: 'refresh_token',
        entityId: stored.id,
        request,
      });
      return { ok: false, message: 'ตรวจพบการใช้งานเซสชันซ้ำ ระบบได้ออกจากระบบทุกอุปกรณ์เพื่อความปลอดภัย' };
    }

    if (stored.expiresAt < new Date()) return { ok: false };

    const user = stored.user;
    if (!user || user.deletedAt || user.status !== 'active') return { ok: false };
    // บัญชีที่หมดระยะเวลาเข้าใช้งาน (เช่น ผู้ตรวจบัญชี) ต่ออายุ token ไม่ได้
    if (user.accessExpiresAt && user.accessExpiresAt < new Date()) {
      return { ok: false, message: 'บัญชีนี้หมดระยะเวลาเข้าใช้งานแล้ว' };
    }

    const claims = {
      sub: user.id,
      email: user.email,
      name: user.fullName,
      role: user.role,
      companyId: user.companyId,
      companyName: user.company?.name ?? null,
      employeeId: user.employee?.id ?? null,
      departmentId: user.employee?.departmentId ?? null,
      isVideoTeam: user.employee?.department?.isVideoTeam ?? false,
      // อ่านสิทธิ์รายบุคคลใหม่ทุกครั้งที่หมุน token — การแก้สิทธิ์จึงมีผลภายในอายุ
      // ของ access token หนึ่งรอบ โดยผู้ใช้ไม่ต้องออกจากระบบแล้วเข้าใหม่
      perms: permissionMap(user.permissions),
    };

    const nextToken = generateOpaqueToken();
    // อายุเซสชันมาจากที่เดียวใน lib/auth.js — คุกกี้กับแถวในฐานข้อมูลต้องหมดอายุพร้อมกัน
    const days = SESSION_TTL_DAYS;

    await prisma.$transaction([
      // ตัวที่ชนกันมาไม่แตะแถวเดิม — ช่วงผ่อนผันนับจากการหมุนครั้งแรกเท่านั้น
      ...(racing
        ? []
        : [prisma.refreshToken.update({ where: { id: stored.id }, data: { usedAt: new Date(), revokedAt: new Date() } })]),
      prisma.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: sha256(nextToken),
          familyId: stored.familyId, // same family — rotation, not a new session
          expiresAt: new Date(Date.now() + days * 86_400_000),
          userAgent: request.headers.get('user-agent')?.slice(0, 255) ?? null,
          ip: clientIp(request),
        },
      }),
    ]);

    return { ok: true, claims, accessToken: await signAccessToken(claims), refreshToken: nextToken };
  } catch (err) {
    console.error('[auth/refresh]', err);
    return { ok: false, error: true };
  }
}

function clearCookies(response) {
  response.cookies.set(AUTH_COOKIE, '', clearedCookieOptions('/'));
  response.cookies.set(REFRESH_COOKIE, '', clearedCookieOptions('/api/auth'));
}
