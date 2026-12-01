/**
 * GET  /api/venue — สถานที่ทั้งหมด + การจองที่กำลังจะถึง
 * POST /api/venue — { kind: 'venue' } เพิ่มสถานที่ · { kind: 'booking' } จองสถานที่
 *
 * รวมสองอย่างไว้ที่ปลายทางเดียวเพราะหน้าจอเดียวกันใช้ทั้งคู่ และการแยกเป็น
 * /api/venue/bookings จะทำให้ต้องเขียนโค้ดตรวจสิทธิ์ซ้ำสองที่โดยไม่ได้อะไรกลับมา
 *
 * การจองซ้อนคิวตอบ 409 พร้อมบอกว่าชนกับใคร — คนจองจะได้โทรหาลูกค้าเจ้าเดิมได้เลย
 * โดยไม่ต้องเปิดปฏิทินหาเอง
 */

import { prisma } from '@/lib/db';
import { parseThaiLocal } from '@/lib/thai';
import { authorize, ownsCompany } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import {
  BLOCKING_STATUSES,
  BOOKING_TYPE_LABEL,
  quoteBooking,
  validateBooking,
  describeConflicts,
} from '@/lib/venue';
import { findConfirmed, tagBusinessLine } from '@/lib/quotation-source';
import { writeAudit } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { venueBookedFlex } from '@/lib/flex';
import { ok, created, badRequest, notFound, forbidden, conflict, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'venue.view');
  if (response) return response;

  try {
    const scope = await viewScope(session, 'venue.view');
    const [venues, bookings] = await Promise.all([
      prisma.venue.findMany({ where: { ...scope, isActive: true }, orderBy: { name: 'asc' } }),
      prisma.venueBooking.findMany({
        where: scope,
        include: { venue: { select: { name: true } } },
        orderBy: { startAt: 'desc' },
        take: 100,
      }),
    ]);
    return ok({ venues, bookings });
  } catch (err) {
    return routeError('[api/venue GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'venue.manage');
  if (response) return response;

  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  return body.kind === 'venue' ? createVenue(session, body, request) : createBooking(session, body, request);
}

async function createVenue(session, body, request) {
  if (!body.name?.trim()) return badRequest('กรุณากรอกชื่อสถานที่');

  try {
    const venue = await prisma.venue.create({
      data: {
        companyId: session.companyId,
        name: body.name.trim(),
        description: body.description?.trim() || null,
        capacity: body.capacity ? Number(body.capacity) : null,
        hourlyRate: body.hourlyRate ? Number(body.hourlyRate) : null,
        dailyRate: body.dailyRate ? Number(body.dailyRate) : null,
        address: body.address?.trim() || null,
      },
    });

    await writeAudit({
      session,
      action: 'venue.create',
      entityType: 'venue',
      entityId: venue.id,
      after: { name: venue.name },
      request,
    });

    return created({ venue });
  } catch (err) {
    return routeError('[api/venue POST venue]', err);
  }
}

async function createBooking(session, body, request) {
  const invalid = validateBooking(body);
  if (invalid) return badRequest(invalid);

  try {
    const venue = await prisma.venue.findUnique({ where: { id: body.venueId } });
    if (!venue) return notFound('ไม่พบสถานที่นี้');
    if (!ownsCompany(session, venue.companyId, 'venue.manage')) return forbidden();

    // ---- ใบเสนอราคาต้นทาง (ถ้าจองจากใบที่ลูกค้ายืนยันแล้ว) ----
    // เทียบกับบริษัทของ "สถานที่" ไม่ใช่ของ session — ผู้บริหารจองข้ามบริษัทได้
    // แต่ใบเสนอราคาต้องเป็นของบริษัทเดียวกับสถานที่ที่จองเสมอ ไม่งั้นรายได้ไปลงผิดบริษัท
    let quotation = null;
    if (body.quotationId) {
      const found = await findConfirmed({
        id: body.quotationId,
        companyId: venue.companyId,
        workLabel: 'การจอง',
        businessLine: 'venue',
      });
      if (found.error) return badRequest(found.error);
      quotation = found.doc;

      const existing = await prisma.venueBooking.findFirst({
        where: { salesDocumentId: quotation.id },
        select: { customerName: true, startAt: true },
      });
      if (existing) {
        return badRequest(`ใบเสนอราคา ${quotation.docNumber} ถูกใช้จองไปแล้ว (${existing.customerName})`);
      }
    }

    // เวลาที่กรอกคือเวลาไทย — ดูเหตุผลที่ parseThaiLocal ใน lib/thai.js
    const startAt = parseThaiLocal(body.startAt);
    const endAt = parseThaiLocal(body.endAt);

    if (venue.capacity && body.guestCount && Number(body.guestCount) > venue.capacity) {
      return badRequest(`${venue.name} รับได้ ${venue.capacity} คน แต่ระบุแขก ${body.guestCount} คน`);
    }

    const quote = quoteBooking({
      startAt,
      endAt,
      hourlyRate: venue.hourlyRate,
      dailyRate: venue.dailyRate,
    });

    const booking = await prisma.$transaction(async (tx) => {
      // ตรวจการชนคิวในทรานแซกชัน สองคนกดจองพร้อมกันจึงไม่รอดไปทั้งคู่
      // เงื่อนไขนี้คือ "เหลื่อมกันจริง": เริ่มก่อนที่อีกอันจบ และจบหลังที่อีกอันเริ่ม
      const clashes = await tx.venueBooking.findMany({
        where: {
          venueId: venue.id,
          status: { in: BLOCKING_STATUSES },
          startAt: { lt: endAt },
          endAt: { gt: startAt },
        },
        select: { id: true, customerName: true, startAt: true, endAt: true },
        take: 5,
      });

      if (clashes.length > 0) {
        throw Object.assign(new Error('ชนคิว'), { clashes });
      }

      return tx.venueBooking.create({
        data: {
          companyId: venue.companyId,
          venueId: venue.id,
          customerName: body.customerName.trim(),
          customerPhone: body.customerPhone?.trim() || null,
          bookingType: BOOKING_TYPE_LABEL[body.bookingType] ? body.bookingType : 'private_party',
          startAt,
          endAt,
          guestCount: body.guestCount ? Number(body.guestCount) : null,
          // ราคาที่ผู้ใช้พิมพ์เองชนะราคาที่ระบบคิด — ต่อรองกับลูกค้าแล้วเป็นเรื่องปกติ
          // ถัดมาคือยอดบนใบเสนอราคา แล้วค่อยเป็นราคาตามอัตราของสถานที่
          quotedAmount: body.quotedAmount
            ? Number(body.quotedAmount)
            : (quotation ? Number(quotation.grandTotal) : (quote?.amount ?? null)),
          depositAmount: body.depositAmount
            ? Number(body.depositAmount)
            : (quotation ? Number(quotation.depositAmount ?? 0) || null : null),
          // ลูกค้ายืนยันใบเสนอราคามาแล้ว ไม่ต้องกลับไปเป็น "จองชั่วคราว" อีก
          status: quotation || body.status === 'confirmed' ? 'confirmed' : 'tentative',
          salesDocumentId: quotation?.id ?? null,
          notes:
            [quotation ? `อ้างอิงใบเสนอราคา ${quotation.docNumber}` : null, body.notes?.trim() || null]
              .filter(Boolean)
              .join(' · ') || null,
        },
        include: { venue: { select: { name: true } } },
      });
    });

    await writeAudit({
      session,
      action: 'venue.book',
      entityType: 'venue_booking',
      entityId: booking.id,
      after: {
        venue: venue.name,
        customer: booking.customerName,
        startAt: booking.startAt,
        amount: Number(booking.quotedAmount ?? 0),
        quotation: quotation?.docNumber ?? null,
      },
      request,
    });

    // ใบที่ยังไม่ได้ระบุสายธุรกิจ ถูกติดป้ายให้จากการใช้งานจริง
    if (quotation) tagBusinessLine(quotation.id, 'venue').catch(() => {});

    notify(
      'venue_booked',
      venue.companyId,
      venueBookedFlex({
        venueName: venue.name,
        customerName: booking.customerName,
        startAt: booking.startAt,
        endAt: booking.endAt,
        guestCount: booking.guestCount,
        amount: Number(booking.quotedAmount ?? 0),
        bookingId: booking.id,
      }),
      { referenceType: 'venue_booking', referenceId: booking.id }
    ).catch(() => {});

    return created({ booking, quote });
  } catch (err) {
    if (err?.clashes) {
      return conflict(`ช่วงเวลานี้ถูกจองแล้วโดย ${describeConflicts(err.clashes)}`);
    }
    return routeError('[api/venue POST booking]', err);
  }
}
