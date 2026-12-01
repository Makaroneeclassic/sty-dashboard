/**
 * POST /api/auth/login
 *
 * Turnstile -> credentials -> access cookie + rotating refresh cookie.
 *
 * The response is deliberately vague about *why* a login failed (wrong address
 * vs wrong password) so the endpoint cannot be used to enumerate staff emails.
 * Five consecutive failures lock the account for a short cool-off; the counter
 * is on the user row rather than in memory so it survives a restart and applies
 * across every instance behind a load balancer.
 */

import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db';
import {
  verifyPassword,
  signAccessToken,
  generateOpaqueToken,
  sha256,
  AUTH_COOKIE,
  REFRESH_COOKIE,
  accessCookieOptions,
  refreshCookieOptions, SESSION_TTL_DAYS } from '@/lib/auth';
import { permissionMap } from '@/lib/rbac';
import { verifyTurnstile } from '@/lib/turnstile';
import { writeAudit, clientIp } from '@/lib/audit';
import { ok, badRequest, readJson, serverError } from '@/lib/json';

const MAX_ATTEMPTS = 5;
/**
 * รอ 1 นาทีหลังใส่รหัสผิดครบ 5 ครั้ง
 *
 * เดิม 15 นาที ซึ่งกันการเดารหัสได้ดีแต่ลงโทษคนที่พิมพ์ผิดเองหนักเกินไป —
 * พนักงานที่จำรหัสไม่ได้ต้องรอครึ่งชั่วโมงกว่าจะได้ลงเวลาเข้างาน
 *
 * 1 นาทีก็ยังตัดการเดารหัสแบบอัตโนมัติได้อยู่ เพราะเพดานคือ 5 ครั้งต่อนาที
 * (~7,200 ครั้งต่อวัน) ซึ่งน้อยเกินกว่าจะไล่เดารหัสที่ยาวพอสมควรได้สำเร็จ
 */
const LOCK_MINUTES = 1;
const GENERIC_ERROR = 'ชื่อผู้ใช้ อีเมล หรือรหัสผ่านไม่ถูกต้อง';

export async function POST(request) {
  const body = await readJson(request);
  // รับได้ทั้งชื่อผู้ใช้และอีเมล — ฟอร์มส่งมาในฟิลด์เดียวชื่อ identifier
  const identifier = String(body?.identifier ?? body?.email ?? '').trim();
  if (!identifier || !body?.password) {
    return badRequest('กรุณากรอกชื่อผู้ใช้หรืออีเมล และรหัสผ่าน');
  }

  const ip = clientIp(request);
  const turnstile = await verifyTurnstile(body.turnstileToken, ip);
  if (!turnstile.ok) return badRequest(turnstile.message);

  try {
    const lookup = identifier.toLowerCase();
    const user = await prisma.user.findFirst({
      where: { OR: [{ email: lookup }, { username: lookup }] },
      include: {
        company: { select: { id: true, name: true, code: true, colorHex: true } },
        employee: { include: { department: { select: { id: true, name: true, isVideoTeam: true } } } },
        permissions: { select: { permission: true, effect: true, scope: true } },
      },
    });

    if (!user || user.deletedAt || !user.passwordHash) {
      return badRequest(GENERIC_ERROR);
    }

    if (user.status === 'suspended') {
      return badRequest('บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ');
    }
    if (user.status === 'invited') {
      return badRequest('บัญชียังไม่ได้ยืนยัน กรุณาเปิดลิงก์คำเชิญที่ได้รับทางอีเมล');
    }
    // บัญชีที่ตั้งวันหมดสิทธิ์ไว้ (เช่น ผู้ตรวจบัญชีที่เข้ามาเป็นรอบ) — หมดวันแล้วเข้าไม่ได้
    // ตรวจที่นี่พอ เพราะ access token อายุ 15 นาที เซสชันที่ค้างอยู่จึงหมดสิทธิ์ตามไปเอง
    if (user.accessExpiresAt && user.accessExpiresAt < new Date()) {
      return badRequest('บัญชีนี้หมดระยะเวลาเข้าใช้งานแล้ว กรุณาติดต่อผู้ดูแลระบบเพื่อต่ออายุ');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const mins = Math.ceil((user.lockedUntil - Date.now()) / 60000);
      return badRequest(`พยายามเข้าสู่ระบบผิดหลายครั้ง กรุณารออีก ${mins} นาที`);
    }

    const passwordOk = await verifyPassword(body.password, user.passwordHash);
    if (!passwordOk) {
      const attempts = user.failedLoginCount + 1;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: attempts,
          lockedUntil:
            attempts >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
        },
      });
      await writeAudit({
        session: { sub: user.id, email: user.email, companyId: user.companyId },
        action: 'login.failed',
        entityType: 'user',
        entityId: user.id,
        request,
      });
      return badRequest(GENERIC_ERROR);
    }

    // ---- success ------------------------------------------------------------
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
      // สิทธิ์รายบุคคลที่เขียนทับตาราง role — ฝังใน token เพื่อให้ can() ตัดสินได้
      // โดยไม่ต้องยิงฐานข้อมูลทุกครั้งที่ตรวจสิทธิ์ ปกติมีไม่กี่รายการจึงไม่ทำให้ token บวม
      // ผลข้างเคียงที่ยอมรับ: แก้สิทธิ์แล้วมีผลกับ session เดิมเมื่อ refresh รอบถัดไป
      // (access token อายุสั้น) — ถ้าต้องตัดสิทธิ์ทันทีให้ระงับบัญชีแทน ซึ่งตัดที่ refresh เลย
      perms: permissionMap(user.permissions),
    };

    const accessToken = await signAccessToken(claims);
    const refreshToken = generateOpaqueToken();
    // อายุเซสชันมาจากที่เดียวใน lib/auth.js — คุกกี้กับแถวในฐานข้อมูลต้องหมดอายุพร้อมกัน
    const days = SESSION_TTL_DAYS;

    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
      }),
      prisma.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: sha256(refreshToken),
          familyId: randomUUID(),
          expiresAt: new Date(Date.now() + days * 86_400_000),
          userAgent: request.headers.get('user-agent')?.slice(0, 255) ?? null,
          ip,
        },
      }),
    ]);

    await writeAudit({
      session: claims,
      action: 'login.success',
      entityType: 'user',
      entityId: user.id,
      request,
    });

    const response = ok({ user: claims });
    response.cookies.set(AUTH_COOKIE, accessToken, accessCookieOptions());
    response.cookies.set(REFRESH_COOKIE, refreshToken, refreshCookieOptions());
    return response;
  } catch (err) {
    console.error('[auth/login]', err);
    return serverError();
  }
}
