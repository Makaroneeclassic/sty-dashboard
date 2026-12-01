/**
 * POST /api/van/drivers — เพิ่มคนขับ
 *
 * คนขับมีสองแบบและคิดต้นทุนต่างกัน:
 *   fulltime  พนักงานประจำ — ค่าแรงรายวันคิดเข้าต้นทุนทุกวันที่ออกงาน
 *   parttime  จ้างเป็นงาน — ค่าแรงคิดต่อทริปตามที่ตกลง
 *
 * ตารางคนขับเป็นของระบบเดิมซึ่งมีบัญชีล็อกอินของตัวเอง (username/password) —
 * ที่นี่จึงตั้งรหัสผ่านให้ด้วย เพื่อให้แอปคนขับของเดิมยังใช้ได้ ถ้าคนขับเป็นพนักงาน
 * ในระบบหลักอยู่แล้วก็ผูก employeeId ไว้ เพื่อให้ค่าแรงไปโผล่ในรายงานของคนคนนั้น
 */

import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { badRequest, conflict, created, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'van.manage');
  if (response) return response;

  const body = await readJson(request);
  const fullName = body?.fullName?.trim();
  const username = body?.username?.trim().toLowerCase();

  const employmentType = body.employmentType === 'parttime' ? 'parttime' : 'fulltime';

  if (!fullName) return badRequest('กรุณากรอกชื่อคนขับ');

  /**
   * คนขับพาร์ทไทม์ไม่ต้องมีบัญชีล็อกอิน
   *
   * ตารางนี้เป็นของระบบเดิมซึ่งมีแอปของคนขับ (username/password) — แต่พาร์ทไทม์
   * จ้างเป็นงาน ไม่ได้ใช้แอป การบังคับตั้งบัญชีให้ทำให้แอดมินต้องคิดชื่อผู้ใช้และ
   * รหัสผ่านที่ไม่มีใครใช้ กลายเป็นบัญชีค้างในระบบที่ไม่มีเจ้าของ
   *
   * เว้นว่างแล้วระบบตั้ง username ภายในให้เอง (คอลัมน์บังคับ unique) พร้อมรหัสผ่าน
   * สุ่มที่ไม่มีใครรู้ — เข้าระบบไม่ได้โดยตั้งใจ
   */
  const needsLogin = employmentType !== 'parttime';
  if (needsLogin) {
    if (!username || username.length < 3) return badRequest('กรุณากรอกชื่อผู้ใช้ (อย่างน้อย 3 ตัวอักษร)');
    if (!/^[a-z0-9._-]+$/.test(username)) {
      return badRequest('ชื่อผู้ใช้ใช้ได้เฉพาะ a-z ตัวเลข จุด ขีดล่าง และขีดกลาง');
    }
    if (!body?.password || String(body.password).length < 6) {
      return badRequest('กรุณาตั้งรหัสผ่านอย่างน้อย 6 ตัวอักษร');
    }
  } else if (username && !/^[a-z0-9._-]+$/.test(username)) {
    return badRequest('ชื่อผู้ใช้ใช้ได้เฉพาะ a-z ตัวเลข จุด ขีดล่าง และขีดกลาง');
  }

  try {
    // ผูกกับพนักงานในระบบหลักได้เฉพาะคนในบริษัทเดียวกัน
    if (body.employeeId) {
      const employee = await prisma.employee.findFirst({
        where: { id: body.employeeId, companyId: session.companyId },
        select: { id: true },
      });
      if (!employee) return badRequest('ไม่พบพนักงานที่เลือก');
    }

    const driver = await prisma.vanDriver.create({
      data: {
        companyId: session.companyId,
        username: username || `pt-${randomUUID().slice(0, 12)}`,
        // รหัสผ่านสุ่มที่ไม่มีใครรู้ — พาร์ทไทม์เข้าระบบไม่ได้โดยตั้งใจ
        password: await bcrypt.hash(
          needsLogin ? String(body.password) : randomUUID() + randomUUID(),
          10
        ),
        fullName,
        phone: body.phone?.trim() || null,
        dailyWage: Number(body.dailyWage) || 0,
        employmentType,
        licenseNo: body.licenseNo?.trim() || null,
        note: body.note?.trim() || null,
        employeeId: body.employeeId || null,
      },
    });

    await writeAudit({
      session,
      action: 'van.driver.create',
      entityType: 'van_driver',
      entityId: String(driver.id),
      // ไม่บันทึกรหัสผ่านลง audit
      after: { fullName: driver.fullName, username: driver.username, employmentType },
      request,
    });

    const { password, ...safe } = driver;
    return created({ driver: safe });
  } catch (err) {
    if (err?.code === 'P2002') return conflict(`ชื่อผู้ใช้ ${username} ถูกใช้ไปแล้ว`);
    return routeError('[api/van/drivers POST]', err);
  }
}
