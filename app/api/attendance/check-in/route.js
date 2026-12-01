/**
 * POST /api/attendance/check-in — ลงเวลาเข้างานของตัวเอง
 *
 * body: { lat, lng, accuracy, note }
 *
 * พิกัดเป็นข้อบังคับ ไม่ใช่ทางเลือก — คำขอที่ไม่มีพิกัดถูกปฏิเสธด้วย 400
 * (หน้าเว็บก็ปิดปุ่มไว้อยู่แล้ว แต่ API ต้องกันเองด้วย ไม่ฝากความถูกต้องไว้กับหน้าจอ)
 *
 * กดซ้ำในวันเดียวกันไม่ถือว่าผิดพลาด — ตอบ 200 พร้อมรายการเดิมและ already: true
 * เพราะคนกดซ้ำมักเพราะไม่แน่ใจว่ากดไปหรือยัง การเจอ error ทำให้ยิ่งไม่แน่ใจ
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { checkGeofence, describeDevice, lateOf, validateLocation, workDateOf } from '@/lib/attendance';
import { clientIp, writeAudit } from '@/lib/audit';
import { badRequest, created, forbidden, ok, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'attendance.checkIn');
  if (response) return response;

  if (!session.employeeId) {
    return forbidden('บัญชีนี้ยังไม่ได้ผูกกับข้อมูลพนักงาน จึงลงเวลาไม่ได้');
  }

  const body = await readJson(request);
  const problem = validateLocation(body ?? {});
  if (problem) return badRequest(problem);

  const now = new Date();
  const workDate = new Date(`${workDateOf(now)}T00:00:00.000Z`);
  const userAgent = request.headers.get('user-agent');

  try {
    const existing = await prisma.attendance.findUnique({
      where: { employeeId_workDate: { employeeId: session.employeeId, workDate } },
    });
    if (existing) return ok({ attendance: existing, already: true });

    const company = await prisma.company.findUnique({
      where: { id: session.companyId },
      select: {
        workStartTime: true,
        lateGraceMinutes: true,
        lateCheckEnabled: true,
        officeLat: true,
        officeLng: true,
        geofenceRadiusM: true,
        geofenceStrict: true,
      },
    });
    const { status, lateMinutes } = lateOf({
      at: now,
      workStartTime: company?.workStartTime,
      graceMinutes: company?.lateGraceMinutes,
      enabled: company?.lateCheckEnabled !== false,
    });

    // ขอบเขตที่ทำงาน — บริษัทที่ไม่ได้ตั้งค่าไว้จะได้ distance เป็น null และผ่านไปตามปกติ
    const fence = checkGeofence({ lat: body.lat, lng: body.lng, company });
    if (fence.blocked) return badRequest(fence.error);

    const attendance = await prisma.attendance.create({
      data: {
        companyId: session.companyId,
        employeeId: session.employeeId,
        workDate,
        checkInAt: now,
        checkInLat: Number(body.lat),
        checkInLng: Number(body.lng),
        checkInAccuracy: body.accuracy != null ? Number(body.accuracy) : null,
        checkInNote: body.note ? String(body.note).slice(0, 255) : null,
        // อุปกรณ์อ่านจากหัวคำขอ ไม่ใช่จาก body — ค่าที่หน้าเว็บส่งมาเองแก้ได้ตามใจ
        checkInDevice: describeDevice(userAgent),
        checkInUserAgent: userAgent?.slice(0, 500) ?? null,
        checkInIp: clientIp(request),
        checkInDistanceM: fence.distance,
        checkInOutside: fence.outside,
        status,
        lateMinutes,
        source: 'web',
        recordedById: session.sub,
      },
    });

    await writeAudit({
      session,
      action: 'attendance.checkIn',
      entityType: 'attendance',
      entityId: attendance.id,
      after: {
        status,
        lateMinutes,
        device: attendance.checkInDevice,
        distanceM: fence.distance,
        outsideFence: fence.outside,
      },
      request,
    });

    return created({ attendance, already: false });
  } catch (err) {
    // กดสองครั้งพร้อมกันจนชนกันที่ unique index — ผลลัพธ์ที่ผู้ใช้ต้องการคือ
    // "ลงเวลาแล้ว" ทั้งสองครั้ง จึงคืนรายการของวันนั้นแทนที่จะเป็น error
    if (err?.code === 'P2002') {
      const row = await prisma.attendance.findUnique({
        where: { employeeId_workDate: { employeeId: session.employeeId, workDate } },
      });
      if (row) return ok({ attendance: row, already: true });
    }
    return routeError('[api/attendance/check-in POST]', err);
  }
}
