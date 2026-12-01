/**
 * POST /api/attendance/check-out — ลงเวลาออกงานของตัวเอง
 *
 * body: { lat, lng, accuracy, note, shift? }
 *
 * shift: 'previous' = ลงเวลาออกของกะเมื่อวานที่ทำข้ามเที่ยงคืน (ผู้ใช้เลือกจากคำถาม
 * "ออกจากงาน หรือเข้างานวันใหม่" — ดู findOpenShift ใน lib/attendance.js)
 *
 * เขียนทับไม่ได้: กดออกซ้ำจะคืนรายการเดิมพร้อม already: true เหมือนฝั่งเช็คอิน
 * เวลาออกคือครั้งแรกที่กดเสมอ — คนที่กดแล้วเดินกลับมาทำงานต่อควรให้ฝ่ายบุคคล
 * แก้ให้ ไม่ใช่ปล่อยให้กดทับไปเรื่อย ๆ จนไม่รู้ว่าอันไหนคือเวลาจริง
 *
 * ชั่วโมงทำงานคิดที่นี่แล้วเก็บลงแถวเลย (workedMinutes) รอบเงินเดือนจึงรวมยอดได้
 * โดยไม่ต้องคำนวณย้อนจากเวลาดิบทีละแถว
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import {
  ATTENDANCE_CHECKOUT_ENABLED,
  checkGeofence,
  describeDevice,
  earlyLeaveOf,
  findOpenShift,
  validateLocation,
  workDateOf,
  workedMinutesOf,
} from '@/lib/attendance';
import { clientIp, writeAudit } from '@/lib/audit';
import { badRequest, fail, forbidden, notFound, ok, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'attendance.checkIn');
  if (response) return response;

  if (!ATTENDANCE_CHECKOUT_ENABLED) {
    return fail('ยังไม่เปิดใช้การลงเวลาออกงาน', 503);
  }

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
    const [existing, company] = await Promise.all([
      prisma.attendance.findUnique({
        where: { employeeId_workDate: { employeeId: session.employeeId, workDate } },
      }),
      prisma.company.findUnique({
        where: { id: session.companyId },
        select: {
          workEndTime: true,
          breakMinutes: true,
          lateCheckEnabled: true,
          officeLat: true,
          officeLng: true,
          geofenceRadiusM: true,
          geofenceStrict: true,
        },
      }),
    ]);

    /**
     * กะข้ามเที่ยงคืน — ผู้ใช้ตอบว่า "ออกจากงาน" ของกะเมื่อวาน
     *
     * ต้องร้องขอมาเอง (shift: 'previous') ไม่เดาให้ เพราะคนที่เข้างานวันนี้แล้วและยังมีแถว
     * ค้างของเมื่อวาน กดออกต้องหมายถึงวันนี้ · กรอบ 18 ชั่วโมงตรวจที่นี่อีกชั้น
     */
    let row = existing;
    let crossesMidnight = false;
    if (body?.shift === 'previous') {
      row = await findOpenShift(prisma, session.employeeId, now);
      if (!row) return notFound('ไม่พบกะของเมื่อวานที่ยังไม่ได้ลงเวลาออก (หรือเกิน 18 ชั่วโมงแล้ว — ติดต่อฝ่ายบุคคล)');
      crossesMidnight = true;
    }

    if (!row) return notFound('ยังไม่ได้ลงเวลาเข้างานของวันนี้');
    if (row.checkOutAt) return ok({ attendance: row, already: true });

    const fence = checkGeofence({ lat: body.lat, lng: body.lng, company });
    if (fence.blocked) return badRequest(fence.error);

    const workedMinutes = workedMinutesOf({
      checkInAt: row.checkInAt,
      checkOutAt: now,
      breakMinutes: company?.breakMinutes,
    });
    // ออกหลังข้ามวันแล้ว = อยู่เลยเวลาเลิกงานของกะนั้นแน่นอน ไม่ใช่ "กลับก่อน" (เทียบ 01:00 กับ 18:00)
    const earlyLeaveMinutes = crossesMidnight
      ? 0
      : earlyLeaveOf({
          at: now,
          workEndTime: company?.workEndTime,
          enabled: company?.lateCheckEnabled !== false,
        });

    const attendance = await prisma.attendance.update({
      where: { id: row.id },
      data: {
        checkOutAt: now,
        checkOutLat: Number(body.lat),
        checkOutLng: Number(body.lng),
        checkOutAccuracy: body.accuracy != null ? Number(body.accuracy) : null,
        checkOutNote: body.note ? String(body.note).slice(0, 255) : null,
        checkOutDevice: describeDevice(userAgent),
        checkOutUserAgent: userAgent?.slice(0, 500) ?? null,
        checkOutIp: clientIp(request),
        checkOutDistanceM: fence.distance,
        checkOutOutside: fence.outside,
        workedMinutes,
        earlyLeaveMinutes,
      },
    });

    await writeAudit({
      session,
      action: 'attendance.checkOut',
      entityType: 'attendance',
      entityId: attendance.id,
      after: {
        workedMinutes,
        earlyLeaveMinutes,
        distanceM: fence.distance,
        outsideFence: fence.outside,
        ...(crossesMidnight ? { crossesMidnight: true } : {}),
      },
      request,
    });

    return ok({ attendance, already: false });
  } catch (err) {
    return routeError('[api/attendance/check-out POST]', err);
  }
}
