/**
 * GET /api/venue/availability?venueId=…&date=2569-08-20[&days=7]
 *
 * คืนช่วงที่ถูกจองไว้แล้วในวันนั้น พร้อมช่วงที่ยังว่าง เพื่อให้ฟอร์มจองบอกได้ทันที
 * ว่าเวลาที่กำลังจะกรอกชนกับใคร แทนที่จะปล่อยให้กดบันทึกแล้วค่อยเจอ 409
 *
 * วันที่รับเป็น ค.ศ. รูปแบบ YYYY-MM-DD ตามที่ <input type="date"> ส่งมา
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { BLOCKING_STATUSES } from '@/lib/venue';
import { ok, badRequest, notFound, forbidden, routeError } from '@/lib/json';

/** ชั่วโมงทำการที่ใช้คำนวณช่วงว่าง — นอกเวลานี้ถือว่าปิด */
const OPEN_HOUR = 8;
const CLOSE_HOUR = 22;

export async function GET(request) {
  const { session, response } = await authorize(request, 'venue.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const venueId = searchParams.get('venueId');
  const date = searchParams.get('date');
  const days = Math.min(Math.max(Number(searchParams.get('days') ?? 1), 1), 31);

  if (!venueId) return badRequest('ไม่ได้ระบุสถานที่');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return badRequest('รูปแบบวันที่ไม่ถูกต้อง');

  try {
    const venue = await prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) return notFound('ไม่พบสถานที่นี้');
    if (!ownsCompany(session, venue.companyId, 'venue.view')) return forbidden();

    const from = new Date(`${date}T00:00:00`);
    const to = new Date(from.getTime() + days * 86_400_000);

    const bookings = await prisma.venueBooking.findMany({
      where: {
        venueId,
        status: { in: BLOCKING_STATUSES },
        startAt: { lt: to },
        endAt: { gt: from },
      },
      select: {
        id: true,
        customerName: true,
        bookingType: true,
        status: true,
        startAt: true,
        endAt: true,
      },
      orderBy: { startAt: 'asc' },
    });

    return ok({
      venue: { id: venue.id, name: venue.name, capacity: venue.capacity },
      bookings,
      freeSlots: days === 1 ? freeSlotsOf(from, bookings) : null,
    });
  } catch (err) {
    return routeError('[api/venue/availability GET]', err);
  }
}

/**
 * ช่วงว่างของวันหนึ่ง = เวลาทำการ ลบด้วยช่วงที่ถูกจอง
 * ช่วงสั้นกว่าครึ่งชั่วโมงไม่แสดง เพราะจองจริงไม่ได้อยู่แล้ว
 */
function freeSlotsOf(day, bookings) {
  const open = new Date(day);
  open.setHours(OPEN_HOUR, 0, 0, 0);
  const close = new Date(day);
  close.setHours(CLOSE_HOUR, 0, 0, 0);

  const busy = bookings
    .map((b) => ({ start: new Date(b.startAt), end: new Date(b.endAt) }))
    .sort((a, b) => a.start - b.start);

  const slots = [];
  let cursor = open;

  for (const b of busy) {
    if (b.start > cursor) {
      slots.push({ startAt: new Date(cursor), endAt: new Date(Math.min(b.start, close)) });
    }
    if (b.end > cursor) cursor = b.end;
  }
  if (cursor < close) slots.push({ startAt: new Date(cursor), endAt: close });

  return slots.filter((s) => s.endAt - s.startAt >= 1_800_000);
}
