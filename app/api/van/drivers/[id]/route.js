/**
 * PATCH /api/van/drivers/:id — แก้ไขข้อมูลคนขับ หรือเปิด/ปิดการใช้งาน
 *
 * ตารางของระบบเดิมเก็บสถานะเป็น `isBanned` (ระงับ) แต่หน้าจอถามเป็น "เปิดใช้งาน"
 * ซึ่งอ่านง่ายกว่า — จึงกลับค่าให้ตรงนี้ที่เดียว ไม่ต้องให้ทุกหน้าจอจำว่าค่าไหนแปลว่าอะไร
 *
 * รหัสผ่านเปลี่ยนได้ด้วยการส่ง `password` มาใหม่ (ไม่ส่ง = ไม่แตะของเดิม) และ
 * ไม่มีทางอ่านค่าเดิมกลับออกไปได้ เพราะเก็บเป็น bcrypt hash
 */

import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { badRequest, conflict, notFound, ok, readJson, routeError } from '@/lib/json';

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'van.manage');
  if (response) return response;

  const { id } = await params;
  const driverId = Number(id);
  if (!Number.isInteger(driverId)) return notFound('ไม่พบคนขับรายนี้');

  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const driver = await prisma.vanDriver.findFirst({
      where: { id: driverId, companyId: session.companyId },
      select: { id: true, isBanned: true },
    });
    if (!driver) return notFound('ไม่พบคนขับรายนี้');

    const data = {};
    if ('fullName' in body) {
      const fullName = String(body.fullName ?? '').trim();
      if (!fullName) return badRequest('กรุณากรอกชื่อคนขับ');
      data.fullName = fullName;
    }
    if ('username' in body) {
      const username = String(body.username ?? '').trim().toLowerCase();
      if (username.length < 3) return badRequest('ชื่อผู้ใช้ต้องยาวอย่างน้อย 3 ตัวอักษร');
      if (!/^[a-z0-9._-]+$/.test(username)) {
        return badRequest('ชื่อผู้ใช้ใช้ได้เฉพาะ a-z ตัวเลข จุด ขีดล่าง และขีดกลาง');
      }
      data.username = username;
    }
    if (body.password) {
      if (String(body.password).length < 6) return badRequest('รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร');
      data.password = await bcrypt.hash(String(body.password), 10);
    }
    if ('employmentType' in body) {
      data.employmentType = body.employmentType === 'parttime' ? 'parttime' : 'fulltime';
    }
    if ('dailyWage' in body) data.dailyWage = Number(body.dailyWage) || 0;
    for (const key of ['phone', 'licenseNo', 'note']) {
      if (key in body) data[key] = body[key]?.toString().trim() || null;
    }
    // หน้าจอส่ง isActive มา ส่วนฐานข้อมูลเก็บกลับกันเป็น isBanned
    if (typeof body.isActive === 'boolean') data.isBanned = !body.isActive;

    if (Object.keys(data).length === 0) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

    const updated = await prisma.vanDriver.update({
      where: { id: driverId },
      data,
      select: {
        id: true,
        fullName: true,
        username: true,
        phone: true,
        dailyWage: true,
        employmentType: true,
        licenseNo: true,
        note: true,
        isBanned: true,
      },
    });

    await writeAudit({
      session,
      action: 'van.driver.update',
      entityType: 'van_driver',
      entityId: String(driverId),
      before: { isBanned: driver.isBanned },
      // ไม่บันทึกรหัสผ่านลง audit — เก็บแค่ว่ามีการเปลี่ยนหรือไม่
      after: { fields: Object.keys(data), passwordChanged: Boolean(body.password) },
      request,
    });

    return ok({ driver: updated });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('ชื่อผู้ใช้นี้ถูกใช้ไปแล้ว');
    return routeError('[api/van/drivers/:id PATCH]', err);
  }
}
