/**
 * GET   /api/employees/:id/account — สถานะบัญชีและสิทธิ์ของพนักงานคนนี้
 * POST  /api/employees/:id/account — เปิดบัญชีใหม่ หรือ { linkUserId } ผูกบัญชีที่มีอยู่แล้ว
 * PATCH /api/employees/:id/account — { action: 'setPassword'|'suspend'|'activate'|'setPermission'|'clearPermission' }
 *
 * รวมงานจัดการบัญชีไว้ที่เดียว: ตั้งรหัสผ่านใหม่ ระงับ/คืนสิทธิ์การใช้งาน
 * และกำหนดสิทธิ์รายฟีเจอร์ที่เขียนทับตาราง role
 *
 * ข้อควรระวังสามอย่างที่บังคับไว้ในโค้ด:
 *   1. **ห้ามแก้บัญชีตัวเอง** ผ่านปลายทางนี้ — กันเผลอระงับหรือตัดสิทธิ์ตัวเองจนเข้าไม่ได้
 *      (เปลี่ยนรหัสผ่านตัวเองใช้หน้า /profile)
 *   2. **ห้ามแตะบัญชีเจ้าของระบบ** — ไม่งั้นแอดมินหนึ่งคนล็อกทุกคนออกจากระบบได้
 *   3. **ตั้งรหัสผ่านใหม่แล้วเซสชันเดิมถูกตัดทั้งหมด** — เหตุผลเดียวที่รีเซ็ตรหัสคือ
 *      สงสัยว่าบัญชีหลุด การปล่อยให้ token เดิมใช้ต่อได้จึงขัดกับเจตนา
 */

import { prisma } from '@/lib/db';
import { authorize, can, ownsCompany } from '@/lib/session';
import { hashPassword } from '@/lib/auth';
import {
  PERMISSIONS,
  PERMISSION_GROUPS,
  PERMISSION_LABELS,
  PERMISSION_SCOPE_NOTES,
  ROLES,
  roleScopeOf,
  SCOPE_LABELS,
} from '@/lib/rbac';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, notFound, forbidden, conflict, readJson, routeError } from '@/lib/json';

const MIN_PASSWORD = 8;
const VALID_SCOPES = ['all', 'own', 'self'];

/**
 * ตำแหน่งที่ตั้งให้พนักงานได้จากหน้านี้
 *
 * ไม่มี auditor เพราะบัญชีผู้ตรวจบัญชีเป็นคนนอกที่ไม่ผูกกับพนักงาน (เปิดที่หน้าตั้งค่าระบบ)
 * ส่วน owner ไม่ให้ตั้งจากที่นี่เลย — เจ้าของระบบควรมีคนเดียวและตั้งมาตั้งแต่ติดตั้ง
 */
const ASSIGNABLE_ROLES = ['employee', 'admin', 'management'];

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'employee.manage');
  if (response) return response;

  const { id } = await params;
  try {
    const employee = await load(id);
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');
    if (!reachable(session, employee)) return forbidden();

    return ok({
      account: accountView(employee),
      // ค่าตั้งต้นสำหรับฟอร์มสร้างบัญชี — เดาอีเมลและชื่อผู้ใช้จากข้อมูลพนักงาน
      // เพื่อให้ผู้ดูแลกดสร้างได้เลยโดยไม่ต้องคิดเอง แต่แก้ทับได้ทุกช่อง
      suggestion: employee.user
        ? null
        : {
            email: employee.personalEmail ?? '',
            username: (employee.employeeCode ?? '').toLowerCase().replace(/[^a-z0-9._-]/g, '') || null,
            fullName: `${employee.firstName} ${employee.lastName}`.trim(),
          },
      // ตำแหน่งที่ผู้ดูแลคนนี้ตั้งให้คนอื่นได้จริง — คิดที่เซิร์ฟเวอร์ ไม่ใช่ให้หน้าจอเดา
      linkableUsers: employee.user ? [] : await linkableUsers(session, employee),
      assignableRoles: ASSIGNABLE_ROLES.filter(
        (key) =>
          (ROLES[key]?.rank ?? 99) <= (ROLES[session.role]?.rank ?? 0) &&
          (key === 'employee' || key === 'admin' || can(session, 'user.role.assign'))
      ).map((key) => ({ key, label: ROLES[key].labelTh })),
      // ส่งตารางสิทธิ์ทั้งชุดไปให้หน้าจอ เพื่อไม่ต้องมีสำเนารายชื่อสิทธิ์ฝั่ง client
      // ที่ต้องตามแก้ทุกครั้งที่เพิ่มฟีเจอร์
      catalogue: {
        groups: PERMISSION_GROUPS,
        labels: PERMISSION_LABELS,
        scopes: SCOPE_LABELS,
        // คำอธิบายว่า "ทุกบริษัท" ของสิทธิ์นั้นแปลว่าทำอะไรได้เพิ่ม
        scopeNotes: PERMISSION_SCOPE_NOTES,
        roleDefaults: employee.user
          ? Object.fromEntries(
              Object.keys(PERMISSIONS).map((key) => [key, roleScopeOf(employee.user.role, key)])
            )
          : {},
      },
    });
  } catch (err) {
    return routeError('[api/employees/:id/account GET]', err);
  }
}

/**
 * POST — สร้างบัญชีเข้าระบบให้พนักงานคนนี้
 *
 * ตั้งรหัสผ่านให้เลยแทนการส่งคำเชิญทางอีเมล เพราะระบบส่วนใหญ่ที่ติดตั้งยังไม่ได้
 * ตั้งค่า SMTP — ผู้ดูแลตั้งรหัสแล้วบอกพนักงานโดยตรง แล้วให้ไปเปลี่ยนเองที่หน้า
 * ข้อมูลส่วนตัว ซึ่งเร็วกว่าและไม่ค้างรอเมลที่ไม่มีวันมา
 *
 * กติกาเรื่องตำแหน่ง: ตั้งให้คนอื่นได้ไม่เกินตำแหน่งของตัวเอง และตำแหน่งระดับ
 * บริหารขึ้นไปต้องเป็นเจ้าของระบบเป็นคนตั้ง — แอดมินตั้งบัญชีบริหารให้ตัวเองไม่ได้
 */
export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'employee.manage');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  if (body?.linkUserId) return linkExisting({ session, id, userId: String(body.linkUserId), request });

  const email = String(body?.email ?? '').trim().toLowerCase();
  const username = String(body?.username ?? '').trim().toLowerCase() || null;
  const password = String(body?.password ?? '');
  const role = String(body?.role ?? 'employee');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return badRequest('อีเมลไม่ถูกต้อง');
  if (username && !/^[a-z0-9._-]{3,30}$/.test(username)) {
    return badRequest('ชื่อผู้ใช้ใช้ได้เฉพาะ a–z 0–9 . _ - ยาว 3–30 ตัว');
  }
  if (password.length < MIN_PASSWORD) return badRequest(`รหัสผ่านต้องยาวอย่างน้อย ${MIN_PASSWORD} ตัวอักษร`);
  if (/^\d+$/.test(password)) return badRequest('รหัสผ่านที่เป็นตัวเลขล้วนเดาง่ายเกินไป กรุณาผสมตัวอักษรด้วย');

  if (!ASSIGNABLE_ROLES.includes(role)) return badRequest('ตำแหน่งไม่ถูกต้อง');
  if ((ROLES[role]?.rank ?? 99) > (ROLES[session.role]?.rank ?? 0)) {
    return forbidden('ตั้งตำแหน่งให้สูงกว่าตำแหน่งของตัวเองไม่ได้');
  }
  if ((role === 'management' || role === 'owner') && !can(session, 'user.role.assign')) {
    return forbidden('ตำแหน่งระดับบริหารขึ้นไป ต้องให้เจ้าของระบบเป็นผู้สร้างบัญชี');
  }

  try {
    const employee = await load(id);
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');
    if (!reachable(session, employee)) return forbidden();
    if (employee.user) return conflict('พนักงานคนนี้มีบัญชีเข้าระบบอยู่แล้ว');

    const fullName = `${employee.firstName} ${employee.lastName}`.trim();

    // สร้างผู้ใช้แล้วผูกกับพนักงานในทรานแซกชันเดียว — ผู้ใช้ที่ลอยอยู่โดยไม่ผูกกับใคร
    // คือบัญชีที่ไม่มีใครดูแลและไม่มีใครสังเกตเห็นว่ามีอยู่
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          companyId: employee.companyId,
          email,
          username,
          fullName,
          role,
          status: 'active',
          passwordHash: await hashPassword(password),
        },
      });
      await tx.employee.update({ where: { id: employee.id }, data: { userId: created.id } });
      return created;
    });

    await writeAudit({
      session,
      action: 'user.account.create',
      entityType: 'user',
      entityId: user.id,
      // ไม่มีรหัสผ่านใน audit — บันทึกแค่ว่าเปิดบัญชีให้ใครด้วยตำแหน่งอะไร
      after: { email, username, role, employeeCode: employee.employeeCode, fullName },
      companyId: employee.companyId,
      request,
    });

    return created({
      account: accountView({ ...employee, user: { ...user, permissions: [] } }),
      message: `สร้างบัญชีให้ ${fullName} แล้ว — แจ้งอีเมลและรหัสผ่านให้เจ้าตัวโดยตรง`,
    });
  } catch (err) {
    if (err?.code === 'P2002') {
      const field = err?.meta?.target?.includes('username') ? 'ชื่อผู้ใช้' : 'อีเมล';
      return conflict(`${field}นี้มีบัญชีในระบบแล้ว`);
    }
    return routeError('[api/employees/:id/account POST]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'employee.manage');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  const action = body?.action;

  try {
    const employee = await load(id);
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');
    if (!reachable(session, employee)) return forbidden();

    const user = employee.user;
    if (!user) return badRequest('พนักงานคนนี้ยังไม่มีบัญชีเข้าระบบ');

    if (user.id === session.sub) {
      return forbidden('แก้บัญชีของตัวเองที่หน้านี้ไม่ได้ — เปลี่ยนรหัสผ่านตัวเองที่หน้าข้อมูลส่วนตัว');
    }
    if (user.role === 'owner' && session.role !== 'owner') {
      return forbidden('บัญชีเจ้าของระบบแก้ได้เฉพาะเจ้าของระบบเท่านั้น');
    }

    switch (action) {
      case 'setPassword':
        return setPassword({ session, user, body, request });
      case 'suspend':
      case 'activate':
        return setStatus({ session, user, action, body, request });
      case 'setPermission':
        return setPermission({ session, user, body, request });
      case 'clearPermission':
        return clearPermission({ session, user, body, request });
      default:
        return badRequest('การกระทำไม่ถูกต้อง');
    }
  } catch (err) {
    return routeError('[api/employees/:id/account PATCH]', err);
  }
}

// ---------- การกระทำแต่ละอย่าง ----------------------------------------------

async function setPassword({ session, user, body, request }) {
  const password = String(body?.password ?? '');
  if (password.length < MIN_PASSWORD) {
    return badRequest(`รหัสผ่านต้องยาวอย่างน้อย ${MIN_PASSWORD} ตัวอักษร`);
  }
  if (/^\d+$/.test(password)) {
    return badRequest('รหัสผ่านที่เป็นตัวเลขล้วนเดาง่ายเกินไป กรุณาผสมตัวอักษรด้วย');
  }

  const passwordHash = await hashPassword(password);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        // ปลดล็อกที่เกิดจากใส่รหัสผิดหลายครั้งไปด้วย — ตั้งรหัสใหม่แล้วยังเข้าไม่ได้
        // เพราะติดล็อกเดิมคือเรื่องที่คนตั้งรหัสให้ไม่ทันคิดถึง
        failedLoginCount: 0,
        lockedUntil: null,
        // บัญชีที่ยังไม่เคยยืนยันคำเชิญ ถือว่าพร้อมใช้งานทันทีเมื่อผู้ดูแลตั้งรหัสให้
        status: user.status === 'invited' ? 'active' : user.status,
      },
    }),
    // ตัดทุกเซสชันที่ค้างอยู่ — ดูเหตุผลที่หัวไฟล์
    prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);

  await writeAudit({
    session,
    action: 'user.password.reset',
    entityType: 'user',
    entityId: user.id,
    after: { by: session.name, sessionsRevoked: true },
    companyId: user.companyId,
    request,
  });

  return ok({
    message: `ตั้งรหัสผ่านใหม่ให้ ${user.fullName} แล้ว — เซสชันเดิมทั้งหมดถูกตัดออก`,
  });
}

async function setStatus({ session, user, action, body, request }) {
  const suspend = action === 'suspend';
  const reason = body?.reason?.trim();

  if (suspend && !reason) {
    return badRequest('กรุณาระบุเหตุผลที่ระงับบัญชี');
  }
  if (suspend && user.status === 'suspended') return conflict('บัญชีนี้ถูกระงับอยู่แล้ว');
  if (!suspend && user.status === 'active') return conflict('บัญชีนี้ใช้งานได้อยู่แล้ว');

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        status: suspend ? 'suspended' : 'active',
        ...(suspend ? {} : { failedLoginCount: 0, lockedUntil: null }),
      },
    }),
    // ระงับแล้วต้องเตะออกจากระบบทันที ไม่ใช่รอ token เดิมหมดอายุเอง
    ...(suspend
      ? [
          prisma.refreshToken.updateMany({
            where: { userId: user.id, revokedAt: null },
            data: { revokedAt: new Date() },
          }),
        ]
      : []),
  ]);

  await writeAudit({
    session,
    action: suspend ? 'user.suspend' : 'user.activate',
    entityType: 'user',
    entityId: user.id,
    before: { status: user.status },
    after: { status: suspend ? 'suspended' : 'active', reason: reason ?? null },
    companyId: user.companyId,
    request,
  });

  return ok({
    message: suspend
      ? `ระงับบัญชี ${user.fullName} แล้ว และตัดเซสชันที่ค้างอยู่ทั้งหมด`
      : `คืนสิทธิ์การใช้งานให้ ${user.fullName} แล้ว`,
  });
}

async function setPermission({ session, user, body, request }) {
  const permission = body?.permission;
  const effect = body?.effect;
  const scope = body?.scope ?? null;
  const reason = body?.reason?.trim();

  if (!PERMISSIONS[permission]) return badRequest('ไม่รู้จักสิทธิ์นี้');
  if (effect !== 'grant' && effect !== 'deny') return badRequest('effect ต้องเป็น grant หรือ deny');
  if (effect === 'grant' && !VALID_SCOPES.includes(scope)) {
    return badRequest('กรุณาเลือกขอบเขตของสิทธิ์ที่ให้');
  }
  if (!reason) return badRequest('กรุณาระบุเหตุผล — คนที่มาตรวจทีหลังต้องเข้าใจว่าทำไมถึงตั้งไว้แบบนี้');

  // ตั้งค่าที่ตรงกับตาราง role อยู่แล้วไม่ต้องเก็บเป็นข้อยกเว้น — เก็บไว้จะทำให้
  // รายการข้อยกเว้นรกด้วยแถวที่ไม่ได้เปลี่ยนอะไร แล้วคนอ่านแยกไม่ออกว่าอันไหนตั้งใจ
  const roleDefault = roleScopeOf(user.role, permission);
  if (effect === 'grant' && roleDefault === scope) {
    return badRequest(`ตำแหน่ง${user.role} มีสิทธิ์นี้ในขอบเขตนี้อยู่แล้ว ไม่ต้องตั้งเพิ่ม`);
  }
  if (effect === 'deny' && roleDefault === false) {
    return badRequest(`ตำแหน่ง${user.role} ไม่มีสิทธิ์นี้อยู่แล้ว ไม่ต้องตั้งเพิ่ม`);
  }

  const row = await prisma.userPermission.upsert({
    where: { userId_permission: { userId: user.id, permission } },
    create: {
      userId: user.id,
      permission,
      effect,
      scope: effect === 'grant' ? scope : null,
      reason,
      grantedById: session.sub,
    },
    update: {
      effect,
      scope: effect === 'grant' ? scope : null,
      reason,
      grantedById: session.sub,
    },
  });

  await writeAudit({
    session,
    action: 'user.permission.set',
    entityType: 'user',
    entityId: user.id,
    after: { permission, effect, scope: row.scope, reason },
    companyId: user.companyId,
    request,
  });

  return ok({
    permission: row,
    message:
      effect === 'grant'
        ? `ให้สิทธิ์ "${PERMISSION_LABELS[permission] ?? permission}" แล้ว`
        : `ตัดสิทธิ์ "${PERMISSION_LABELS[permission] ?? permission}" แล้ว`,
    note: 'มีผลกับผู้ใช้คนนี้ในรอบต่ออายุเซสชันถัดไป',
  });
}

async function clearPermission({ session, user, body, request }) {
  const permission = body?.permission;
  if (!permission) return badRequest('ไม่ได้ระบุสิทธิ์ที่จะล้าง');

  const deleted = await prisma.userPermission.deleteMany({
    where: { userId: user.id, permission },
  });
  if (deleted.count === 0) return notFound('ไม่พบข้อยกเว้นของสิทธิ์นี้');

  await writeAudit({
    session,
    action: 'user.permission.clear',
    entityType: 'user',
    entityId: user.id,
    before: { permission },
    companyId: user.companyId,
    request,
  });

  return ok({ message: 'คืนค่าเป็นสิทธิ์ตามตำแหน่งแล้ว' });
}

// ---------- ผูกบัญชีที่มีอยู่แล้ว ---------------------------------------------

/**
 * บัญชีเข้าระบบที่ผูกกับพนักงานคนนี้ได้
 *
 * ใช้กับบัญชีที่มีอยู่ก่อนแล้วแต่ยังไม่ได้ผูกกับพนักงานคนไหน เช่นบัญชีเจ้าของระบบ
 * ที่สร้างตอนติดตั้ง — ไม่ผูกแล้วเจ้าของบัญชีทำใบขอซื้อ ลา หรือลงเวลาไม่ได้
 *
 * กติกา (ตรวจซ้ำตอน POST):
 *   - บริษัทเดียวกับพนักงาน และยังไม่ผูกกับใคร
 *   - ไม่ใช่ผู้ตรวจบัญชี (คนนอก ไม่ใช่พนักงาน)
 *   - ตำแหน่งไม่สูงกว่าคนกดผูก — ผูกแล้วคนดูแลพนักงานตั้งรหัสผ่านบัญชีนั้นได้
 *     การให้แอดมินผูกบัญชีระดับบริหารจึงเท่ากับเปิดทางยึดบัญชีที่สูงกว่า
 *     บัญชีเจ้าของระบบจึงผูกได้เฉพาะเจ้าของระบบเอง
 */
async function linkableUsers(session, employee) {
  const rows = await prisma.user.findMany({
    where: { companyId: employee.companyId, employee: null, role: { not: 'auditor' } },
    select: { id: true, fullName: true, email: true, username: true, role: true, status: true },
    orderBy: { fullName: 'asc' },
  });
  return rows
    .filter((u) => canLink(session, u))
    .map((u) => ({ ...u, roleLabel: ROLES[u.role]?.labelTh ?? u.role }));
}

function canLink(session, user) {
  if (user.role === 'auditor') return false;
  if (user.role === 'owner') return session.role === 'owner';
  return (ROLES[user.role]?.rank ?? 99) <= (ROLES[session.role]?.rank ?? 0);
}

async function linkExisting({ session, id, userId, request }) {
  try {
    const employee = await load(id);
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');
    if (!reachable(session, employee)) return forbidden();
    if (employee.user) return conflict('พนักงานคนนี้มีบัญชีเข้าระบบอยู่แล้ว');

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { employee: { select: { id: true } } },
    });
    if (!user) return notFound('ไม่พบบัญชีนี้');
    if (user.companyId !== employee.companyId) return badRequest('บัญชีนี้อยู่คนละบริษัทกับพนักงาน');
    if (user.employee) return conflict('บัญชีนี้ผูกกับพนักงานคนอื่นอยู่แล้ว');
    if (!canLink(session, user)) {
      return forbidden(
        user.role === 'owner'
          ? 'บัญชีเจ้าของระบบผูกได้เฉพาะเจ้าของระบบเท่านั้น'
          : 'ผูกบัญชีที่ตำแหน่งสูงกว่าตัวเองไม่ได้'
      );
    }

    // ผูกเฉพาะเมื่อพนักงานยังว่างอยู่จริง — กันกดซ้ำหรือสองคนผูกพร้อมกัน
    const done = await prisma.employee.updateMany({
      where: { id: employee.id, userId: null },
      data: { userId: user.id },
    });
    if (done.count === 0) return conflict('พนักงานคนนี้เพิ่งถูกผูกบัญชีไปแล้ว — โหลดหน้าใหม่');

    await writeAudit({
      session,
      action: 'user.account.link',
      entityType: 'user',
      entityId: user.id,
      after: { email: user.email, username: user.username, role: user.role, employeeCode: employee.employeeCode },
      companyId: employee.companyId,
      request,
    });

    const name = `${employee.firstName} ${employee.lastName}`.trim();
    return ok({
      message: `ผูกบัญชี ${user.username ?? user.email} กับ ${name} แล้ว`,
      note: user.id === session.sub ? 'ถ้าเมนูยังไม่เห็นข้อมูลพนักงานของคุณ ให้ออกจากระบบแล้วเข้าใหม่' : undefined,
    });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('บัญชีนี้ผูกกับพนักงานคนอื่นอยู่แล้ว');
    return routeError('[api/employees/:id/account POST link]', err);
  }
}

// ---------- ตัวช่วย ----------------------------------------------------------

function load(id) {
  return prisma.employee.findUnique({
    where: { id },
    include: {
      user: {
        include: {
          permissions: {
            include: { grantedBy: { select: { fullName: true } } },
            orderBy: { permission: 'asc' },
          },
        },
      },
    },
  });
}

/** ผู้ดูแลคนนี้แตะพนักงานคนนี้ได้หรือไม่ — ข้ามบริษัทตามขอบเขตสิทธิ์ employee.manage */
function reachable(session, employee) {
  return ownsCompany(session, employee.companyId, 'employee.manage');
}

function accountView(employee) {
  const user = employee.user;
  if (!user) {
    return { hasAccount: false, employeeName: `${employee.firstName} ${employee.lastName}`.trim() };
  }
  return {
    hasAccount: true,
    userId: user.id,
    email: user.email,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    status: user.status,
    lastLoginAt: user.lastLoginAt,
    lockedUntil: user.lockedUntil,
    failedLoginCount: user.failedLoginCount,
    twoFactorEnabled: user.twoFactorEnabled,
    hasPassword: Boolean(user.passwordHash),
    permissions: user.permissions.map((p) => ({
      permission: p.permission,
      effect: p.effect,
      scope: p.scope,
      reason: p.reason,
      grantedBy: p.grantedBy?.fullName ?? null,
      updatedAt: p.updatedAt,
    })),
  };
}
