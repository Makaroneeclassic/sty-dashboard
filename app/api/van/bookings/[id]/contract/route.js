/**
 * GET    /api/van/bookings/:id/contract — สัญญาที่เซ็นแล้วของงานนี้ (หรือแบบฟอร์มถ้ายังไม่เซ็น)
 * POST   /api/van/bookings/:id/contract — ลูกค้าเซ็นสัญญา
 * DELETE /api/van/bookings/:id/contract — ยกเลิกสัญญาที่เซ็นผิด (ต้องมีสิทธิ์จัดการ)
 *
 * สัญญาที่เซ็นแล้ว **แก้ไม่ได้** มีแต่ยกเลิกแล้วเซ็นใหม่ — เอกสารที่ลูกค้าเซ็นไปแล้ว
 * ถ้าแก้ทีหลังได้ก็ไม่มีค่าเป็นหลักฐาน การยกเลิกถูกบันทึก audit ไว้ทุกครั้งพร้อมเหตุผล
 *
 * ข้อความสัญญาถูก snapshot ลงแถวตอนเซ็น ไม่ได้อ้างอิงเวอร์ชันในโค้ด — แก้เงื่อนไข
 * ในอนาคตแล้วสัญญาเก่ายังแสดงข้อความเดิมที่ลูกค้าอ่านและเซ็นจริง
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope, can } from '@/lib/session';
import { clientIp, writeAudit } from '@/lib/audit';
import {
  contractTerms,
  validateContract,
  countRentalDays,
  canSign,
  contractTypeLabel,
  TERMS_VERSION,
} from '@/lib/van-contract';
import { ok, created, badRequest, conflict, forbidden, notFound, readJson, routeError } from '@/lib/json';

/**
 * ขอบเขตบริษัทอ่านจาก van.jobs — สิทธิ์เดียวกับที่ใช้เปิดปลายทางนี้
 *
 * คนขับที่ได้ van.jobs ระดับ "ทุกบริษัท" ไปรับงานข้ามบริษัทได้ (เจอจริง: RUSTY-003
 * สังกัดออร์บิท รับงาน #77 ที่เปิดในนาม รวย3000ล้าน) ถ้าล็อกไว้ที่บริษัทของคนกด
 * จะหางานไม่เจอแล้วตอบว่า "ไม่พบงานนี้" ทั้งที่เพิ่งกดรับงานใบนั้นมาเอง
 */
async function loadBooking(session, id) {
  return prisma.vanBooking.findFirst({
    where: { id, ...companyScope(session, 'van.jobs') },
    include: { contract: true, customer: { select: { name: true, fullName: true } } },
  });
}

/** ทริปเก็บสถานะจริงของงาน — ตารางแยกจาก booking ในระบบเดิม */
async function tripOf(booking) {
  if (!booking?.tripId) return null;
  return prisma.vanTrip.findUnique({ where: { id: booking.tripId }, select: { status: true } });
}

export async function GET(request, { params }) {
  // อ่านแบบฟอร์มสัญญา — คนขับที่กำลังจะให้ลูกค้าเซ็นต้องเปิดได้
  const { session, response } = await authorize(request, 'van.jobs');
  if (response) return response;

  const id = Number((await params).id);
  if (!Number.isInteger(id)) return notFound('ไม่พบงานนี้');

  try {
    const booking = await loadBooking(session, id);
    if (!booking) return notFound('ไม่พบงานนี้');

    const trip = await tripOf(booking);
    const gate = canSign({ ...booking, trip });

    return ok({
      contract: booking.contract,
      canSign: gate.ok && !booking.contract,
      reason: gate.reason ?? null,
      // ค่าตั้งต้นของฟอร์ม — ดึงจากงานให้เลย พนักงานหน้างานจะได้ไม่ต้องพิมพ์ซ้ำ
      suggestion: {
        customerName: booking.customerName || booking.customer?.fullName || booking.customer?.name || '',
        rentalStart: booking.pickupAt?.toISOString().slice(0, 10) ?? null,
        rentalEnd: booking.returnAt?.toISOString().slice(0, 10) ?? null,
        pickupLocation: booking.pickupLocation ?? '',
      },
    });
  } catch (err) {
    return routeError('[api/van/bookings/:id/contract GET]', err);
  }
}

export async function POST(request, { params }) {
  /**
   * ใช้สิทธิ์ van.jobs ("รับงาน–ปิดงานรถตู้") ไม่ใช่ van.manage
   *
   * คนที่ยื่นจอให้ลูกค้าเซ็นคือคนขับที่ไปรับงาน ไม่ใช่แอดมินที่อยู่ออฟฟิศ — และ
   * ปุ่ม "เซ็นสัญญา" ในคิวงานก็แสดงตามสิทธิ์ van.jobs อยู่แล้ว การเช็ค van.manage
   * ตรงนี้จึงทำให้ปุ่มที่เห็นอยู่กดแล้วขึ้น "ไม่มีสิทธิ์ใช้งานส่วนนี้" ทั้งที่ลูกค้า
   * เซ็นเสร็จแล้วรออยู่หน้ารถ
   *
   * ส่วนการ "ยกเลิก" สัญญาที่เซ็นแล้วยังต้องใช้ van.manage เหมือนเดิม (ดู DELETE)
   */
  const { session, response } = await authorize(request, 'van.jobs');
  if (response) return response;

  const id = Number((await params).id);
  if (!Number.isInteger(id)) return notFound('ไม่พบงานนี้');

  const body = await readJson(request);
  const problem = validateContract(body ?? {});
  if (problem) return badRequest(problem);

  try {
    const booking = await loadBooking(session, id);
    if (!booking) return notFound('ไม่พบงานนี้');
    if (booking.contract) {
      return conflict('งานนี้เซ็นสัญญาไปแล้ว — ต้องยกเลิกสัญญาเดิมก่อนถึงจะเซ็นใหม่ได้');
    }

    const trip = await tripOf(booking);
    const gate = canSign({ ...booking, trip });
    if (!gate.ok) return badRequest(gate.reason);

    const terms = contractTerms(body.contractType);
    const rentalStart = body.rentalStart ? new Date(`${body.rentalStart}T00:00:00.000Z`) : null;
    const rentalEnd = body.rentalEnd ? new Date(`${body.rentalEnd}T00:00:00.000Z`) : null;

    const contract = await prisma.vanContract.create({
      data: {
        companyId: booking.companyId,
        bookingId: booking.id,
        contractType: body.contractType,
        customerName: String(body.customerName).trim().slice(0, 255),
        rentalStart,
        rentalEnd,
        totalDays: countRentalDays(body.rentalStart, body.rentalEnd),
        pickupLocation: body.pickupLocation?.trim()?.slice(0, 500) || null,
        signature: body.signature,
        idCardKey: body.idCardKey?.trim() || null,
        termsSnapshot: terms,
        termsVersion: TERMS_VERSION,
        signedIp: clientIp(request),
        witnessedById: session.sub,
      },
    });

    await writeAudit({
      session,
      action: 'van.contract.sign',
      entityType: 'van_contract',
      entityId: String(contract.id),
      after: {
        bookingId: booking.id,
        contractType: contractTypeLabel(body.contractType),
        customerName: contract.customerName,
      },
      companyId: booking.companyId,
      request,
    });

    return created({ contract });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('งานนี้เซ็นสัญญาไปแล้ว');
    return routeError('[api/van/bookings/:id/contract POST]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'van.manage');
  if (response) return response;

  const id = Number((await params).id);
  if (!Number.isInteger(id)) return notFound('ไม่พบงานนี้');

  const reason = String(new URL(request.url).searchParams.get('reason') ?? '').trim();
  if (!reason) return badRequest('กรุณาระบุเหตุผลที่ยกเลิกสัญญา');

  try {
    const booking = await loadBooking(session, id);
    if (!booking?.contract) return notFound('งานนี้ยังไม่มีสัญญา');

    // ยกเลิกเอกสารที่ลูกค้าเซ็นแล้วเป็นเรื่องใหญ่กว่าการแก้ข้อมูลทั่วไป จึงกันไว้ที่ระดับจัดการ
    if (!can(session, 'van.manage')) return forbidden();

    await prisma.vanContract.delete({ where: { id: booking.contract.id } });

    await writeAudit({
      session,
      action: 'van.contract.cancel',
      entityType: 'van_contract',
      entityId: String(booking.contract.id),
      before: {
        bookingId: booking.id,
        customerName: booking.contract.customerName,
        signedAt: booking.contract.signedAt,
      },
      after: { reason },
      companyId: booking.companyId,
      request,
    });

    return ok({ success: true, message: 'ยกเลิกสัญญาแล้ว — เซ็นใหม่ได้' });
  } catch (err) {
    return routeError('[api/van/bookings/:id/contract DELETE]', err);
  }
}
