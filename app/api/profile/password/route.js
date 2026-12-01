/**
 * POST /api/profile/password — เปลี่ยนรหัสผ่านของตัวเอง
 *
 * body: { currentPassword, newPassword, confirmPassword, signOutOthers? }
 *
 * ผูกกับ session.sub เสมอ — เปลี่ยนรหัสผ่านของคนอื่นจากที่นี่ไม่ได้ไม่ว่าสิทธิ์ระดับไหน
 * (ผู้ดูแลตั้งรหัสให้พนักงานได้ที่หน้าพนักงาน ซึ่งเป็นคนละปลายทางและถูกบันทึก audit แยก)
 *
 * สามข้อที่บังคับไว้:
 *   1. **ต้องกรอกรหัสผ่านปัจจุบัน** — ถ้าใครเผลอเปิดหน้าจอทิ้งไว้ คนที่มานั่งต่อจะ
 *      ยึดบัญชีไม่ได้ถ้าไม่รู้รหัสเดิม
 *   2. **ตัดเซสชันอื่นทั้งหมด** (เลือกได้ ค่าเริ่มต้นคือตัด) — เหตุผลที่คนเปลี่ยนรหัส
 *      ส่วนใหญ่คือสงสัยว่ารหัสหลุด การปล่อยให้ token เดิมของเครื่องอื่นใช้ต่อได้จึงขัดกับเจตนา
 *      แต่เครื่องที่กำลังใช้อยู่ไม่ถูกตัด — ไม่งั้นกดเปลี่ยนรหัสแล้วเด้งออกทันทีซึ่งงง
 *   3. **ไม่บันทึกรหัสผ่านลง audit** — บันทึกแค่ว่าเปลี่ยนเมื่อไรจากเครื่องไหน
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { hashPassword, verifyPassword, validatePasswordStrength, sha256, REFRESH_COOKIE } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, forbidden, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const body = await readJson(request);
  const currentPassword = String(body?.currentPassword ?? '');
  const newPassword = String(body?.newPassword ?? '');
  const confirmPassword = String(body?.confirmPassword ?? '');

  if (!currentPassword) return badRequest('กรุณากรอกรหัสผ่านปัจจุบัน');
  if (newPassword !== confirmPassword) return badRequest('รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน');

  const problems = validatePasswordStrength(newPassword);
  if (problems.length > 0) return badRequest(`รหัสผ่านใหม่${problems[0]}`);
  if (newPassword === currentPassword) return badRequest('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม');

  try {
    const user = await prisma.user.findUnique({
      where: { id: session.sub },
      select: { id: true, passwordHash: true, companyId: true, status: true },
    });

    if (!user?.passwordHash) {
      return badRequest('บัญชีนี้ยังไม่ได้ตั้งรหัสผ่าน — เปิดลิงก์คำเชิญที่ได้รับทางอีเมลก่อน');
    }
    if (user.status !== 'active') return forbidden('บัญชีนี้ถูกระงับการใช้งาน');

    const matched = await verifyPassword(currentPassword, user.passwordHash);
    if (!matched) {
      // บันทึกไว้ด้วย — ความพยายามเปลี่ยนรหัสด้วยรหัสเดิมที่ผิด คือสัญญาณที่ควรเห็นย้อนหลัง
      writeAudit({
        session,
        action: 'profile.password.failed',
        entityType: 'user',
        entityId: user.id,
        companyId: user.companyId,
        request,
      }).catch(() => {});
      return badRequest('รหัสผ่านปัจจุบันไม่ถูกต้อง');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(newPassword) },
    });

    // ตัดเซสชันของเครื่องอื่น แต่เก็บของเครื่องนี้ไว้
    let revoked = 0;
    if (body?.signOutOthers !== false) {
      const presented = request.cookies.get(REFRESH_COOKIE)?.value;
      const keep = presented
        ? await prisma.refreshToken.findUnique({
            where: { tokenHash: sha256(presented) },
            select: { familyId: true },
          })
        : null;

      const result = await prisma.refreshToken.updateMany({
        where: {
          userId: user.id,
          revokedAt: null,
          ...(keep?.familyId ? { familyId: { not: keep.familyId } } : {}),
        },
        data: { revokedAt: new Date() },
      });
      revoked = result.count;
    }

    await writeAudit({
      session,
      action: 'profile.password.change',
      entityType: 'user',
      entityId: user.id,
      // ไม่มีรหัสผ่านทั้งเก่าและใหม่อยู่ใน audit — บันทึกแค่ผลลัพธ์ที่ตรวจย้อนได้
      after: { signedOutOtherDevices: revoked },
      companyId: user.companyId,
      request,
    });

    return ok({
      success: true,
      revoked,
      message:
        revoked > 0
          ? `เปลี่ยนรหัสผ่านแล้ว และออกจากระบบอีก ${revoked} อุปกรณ์`
          : 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว',
    });
  } catch (err) {
    return routeError('[api/profile/password POST]', err);
  }
}
