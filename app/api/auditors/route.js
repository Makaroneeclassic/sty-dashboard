/**
 * GET    /api/auditors — บัญชีผู้ตรวจบัญชีทั้งหมด
 * POST   /api/auditors — เปิดบัญชีให้ผู้ตรวจบัญชีคนใหม่
 * PATCH  /api/auditors — { id, action: 'suspend'|'activate'|'extend'|'setPassword'|'revoke' }
 *
 * บัญชีผู้ตรวจบัญชีต่างจากบัญชีพนักงานสองอย่าง:
 *
 *   1. **ไม่ผูกกับพนักงาน** — เป็นบุคคลภายนอก ไม่มีวันลา ไม่มีเงินเดือน ไม่มีสลิป
 *   2. **มีวันหมดอายุ** — ตรวจเสร็จแล้วบัญชีปิดตัวเอง ไม่ต้องรอให้ใครจำไปปิด
 *      ซึ่งเป็นสิ่งที่มักลืมกันจริง ๆ และเป็นช่องโหว่ที่อยู่ได้เป็นปี
 *
 * สิทธิ์ของ role auditor เป็น "อ่านอย่างเดียว" ตั้งแต่ในตารางสิทธิ์ (lib/rbac.js)
 * ปลายทางนี้จึงไม่ต้องตั้งค่าอะไรเพิ่ม แค่สร้างผู้ใช้ที่มี role นั้น
 *
 * เปิดบัญชีได้เฉพาะเจ้าของระบบ (user.role.assign) — การเพิ่มคนที่เห็นเอกสารการเงิน
 * ทั้งบริษัทไม่ควรเป็นสิ่งที่แอดมินคนไหนก็ทำได้
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { hashPassword, validatePasswordStrength } from '@/lib/auth';
import { ROLES } from '@/lib/rbac';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, notFound, conflict, isUuid, readJson, routeError } from '@/lib/json';

const MIN_PASSWORD = 8;
/** ค่าตั้งต้นของระยะเวลาเข้าใช้งาน — รอบตรวจบัญชีทั่วไปไม่เกินสามเดือน */
const DEFAULT_DAYS = 90;
const MAX_DAYS = 365;

const VIEW = {
  id: true,
  email: true,
  fullName: true,
  status: true,
  companyId: true,
  accessExpiresAt: true,
  accountNote: true,
  lastLoginAt: true,
  createdAt: true,
  company: { select: { code: true, name: true } },
};

export async function GET(request) {
  const { session, response } = await authorize(request, 'user.role.assign');
  if (response) return response;

  try {
    const auditors = await prisma.user.findMany({
      where: { role: 'auditor', deletedAt: null },
      select: VIEW,
      orderBy: { createdAt: 'desc' },
    });

    const companies = await prisma.company.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { code: 'asc' },
    });

    return ok({
      auditors: auditors.map(decorate),
      companies,
      defaultDays: DEFAULT_DAYS,
      roleLabel: ROLES.auditor.labelTh,
    });
  } catch (err) {
    return routeError('[api/auditors GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'user.role.assign');
  if (response) return response;

  const body = await readJson(request);
  const email = String(body?.email ?? '').trim().toLowerCase();
  const fullName = String(body?.fullName ?? '').trim();
  const password = String(body?.password ?? '');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return badRequest('อีเมลไม่ถูกต้อง');
  if (!fullName) return badRequest('กรุณากรอกชื่อผู้ตรวจบัญชี');

  const problems = validatePasswordStrength(password);
  if (problems.length > 0) return badRequest(problems[0]);
  if (password.length < MIN_PASSWORD) return badRequest(`รหัสผ่านต้องยาวอย่างน้อย ${MIN_PASSWORD} ตัวอักษร`);

  const days = Number(body?.days ?? DEFAULT_DAYS);
  if (!Number.isFinite(days) || days < 1 || days > MAX_DAYS) {
    return badRequest(`ระยะเวลาเข้าใช้งานต้องอยู่ระหว่าง 1–${MAX_DAYS} วัน`);
  }

  const companyId = isUuid(body?.companyId ?? '') ? body.companyId : session.companyId;

  try {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
    if (!company) return badRequest('ไม่พบบริษัทที่เลือก');

    const user = await prisma.user.create({
      data: {
        companyId,
        email,
        fullName,
        role: 'auditor',
        status: 'active',
        passwordHash: await hashPassword(password),
        accessExpiresAt: new Date(Date.now() + days * 86_400_000),
        accountNote: body?.note?.trim() || null,
      },
      select: VIEW,
    });

    await writeAudit({
      session,
      action: 'auditor.create',
      entityType: 'user',
      entityId: user.id,
      // ไม่บันทึกรหัสผ่านลง audit เด็ดขาด — บันทึกแค่ว่าเปิดบัญชีให้ใครและถึงเมื่อไร
      after: { email, fullName, companyId, expiresAt: user.accessExpiresAt },
      companyId,
      request,
    });

    return created({ auditor: decorate(user) });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('อีเมลนี้มีบัญชีในระบบแล้ว');
    return routeError('[api/auditors POST]', err);
  }
}

export async function PATCH(request) {
  const { session, response } = await authorize(request, 'user.role.assign');
  if (response) return response;

  const body = await readJson(request);
  const { id, action } = body ?? {};
  if (!isUuid(id ?? '')) return badRequest('ไม่พบบัญชีที่ระบุ');

  try {
    const user = await prisma.user.findUnique({ where: { id }, select: { ...VIEW, role: true } });
    if (!user || user.role !== 'auditor') return notFound('ไม่พบบัญชีผู้ตรวจบัญชีนี้');

    let data = {};
    let label = '';

    if (action === 'suspend') {
      data = { status: 'suspended' };
      label = 'ระงับบัญชี';
    } else if (action === 'activate') {
      data = { status: 'active' };
      label = 'คืนสิทธิ์บัญชี';
    } else if (action === 'extend') {
      const days = Number(body?.days ?? DEFAULT_DAYS);
      if (!Number.isFinite(days) || days < 1 || days > MAX_DAYS) {
        return badRequest(`ต่ออายุได้ครั้งละ 1–${MAX_DAYS} วัน`);
      }
      // ต่อจาก "วันนี้" เสมอ ไม่ใช่ต่อจากวันหมดอายุเดิม — บัญชีที่หมดไปแล้วสามเดือน
      // ไม่ควรกลับมามีอายุเหลือติดลบ
      data = { accessExpiresAt: new Date(Date.now() + days * 86_400_000) };
      label = `ต่ออายุอีก ${days} วัน`;
    } else if (action === 'setPassword') {
      const password = String(body?.password ?? '');
      const problems = validatePasswordStrength(password);
      if (problems.length > 0) return badRequest(problems[0]);
      data = { passwordHash: await hashPassword(password) };
      label = 'ตั้งรหัสผ่านใหม่';
      // ตั้งรหัสใหม่ = ตัดเซสชันเดิมทั้งหมด (เหตุผลเดียวกับหน้าจัดการบัญชีพนักงาน)
      await prisma.refreshToken.deleteMany({ where: { userId: id } });
    } else if (action === 'revoke') {
      data = { status: 'suspended', accessExpiresAt: new Date() };
      label = 'ปิดสิทธิ์ทันที';
      await prisma.refreshToken.deleteMany({ where: { userId: id } });
    } else {
      return badRequest('การกระทำไม่ถูกต้อง');
    }

    const updated = await prisma.user.update({ where: { id }, data, select: VIEW });

    await writeAudit({
      session,
      action: `auditor.${action}`,
      entityType: 'user',
      entityId: id,
      before: { status: user.status, expiresAt: user.accessExpiresAt },
      after: { status: updated.status, expiresAt: updated.accessExpiresAt, label },
      companyId: user.companyId,
      request,
    });

    return ok({ auditor: decorate(updated), message: `${label}แล้ว` });
  } catch (err) {
    return routeError('[api/auditors PATCH]', err);
  }
}

/** เติมสถานะที่คำนวณได้ เพื่อให้หน้าจอไม่ต้องคิดเรื่องวันหมดอายุเอง */
function decorate(user) {
  const expires = user.accessExpiresAt ? new Date(user.accessExpiresAt) : null;
  const daysLeft = expires ? Math.ceil((expires - Date.now()) / 86_400_000) : null;
  return {
    ...user,
    daysLeft,
    expired: daysLeft != null && daysLeft <= 0,
    // "ใช้งานได้จริงตอนนี้ไหม" — รวมทั้งสถานะบัญชีและวันหมดอายุไว้ในค่าเดียว
    usable: user.status === 'active' && (daysLeft == null || daysLeft > 0),
  };
}
