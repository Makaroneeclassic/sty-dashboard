/**
 * แจ้งเตือนทริปรถ — ประกอบข้อความจากฐานข้อมูล ไม่ใช่จากสิ่งที่ผู้ใช้เพิ่งกรอก
 *
 * มีสองที่ที่ต้องส่งข้อความเดียวกัน: ตอนเปิดทริปใหม่ และตอนกด "ส่งแจ้งเตือนอีกครั้ง"
 * ในหน้าทริป ถ้าต่างคนต่างประกอบข้อความเอง ข้อความรอบสองจะไม่ตรงกับรอบแรกทันที
 * ที่ใครแก้ที่ใดที่หนึ่ง — และรอบสองยังต้องสะท้อน "ข้อมูลล่าสุดหลังแก้ไข" ด้วย
 * จึงอ่านจากการจองเสมอ
 */

import { prisma } from './db';
import { notify } from './notify';
import { vanTripFlex } from './flex';

/** ป้ายชื่อรถที่คนในกลุ่มเรียกกันจริง — ชื่อรุ่นพอ ไม่ต้องมีรหัส */
function carLabel(car) {
  return car?.carName?.trim() || null;
}

/**
 * หัวข้อรองของข้อความ = เส้นทางแบบสั้น "ต้นทาง → ปลายทาง"
 *
 * ช่องสถานที่รับได้ทั้งชื่อและลิงก์ Google Maps ที่ลูกค้าแชร์มา — ลิงก์ยาว ๆ
 * ที่โผล่เป็นหัวข้อทำให้อ่านไม่ออกว่างานนี้ไปไหน จึงแทนด้วยคำว่า "ตามลิงก์แผนที่"
 * ส่วนลิงก์ตัวเต็มยังอยู่ในบรรทัดจุดรับ/ปลายทางด้านล่างให้กดได้เหมือนเดิม
 */
function shortPlace(value) {
  const text = value?.trim();
  if (!text) return null;
  return /^https?:\/\//i.test(text) ? 'ตามลิงก์แผนที่' : text;
}

function routeLabel(booking) {
  const parts = [shortPlace(booking.pickupLocation), shortPlace(booking.dropoffLocation)].filter(Boolean);
  if (parts.length === 2) return `${parts[0]} → ${parts[1]}`;
  return parts[0] ?? 'ทริปรถ';
}

/**
 * ส่งแจ้งเตือน "มีทริปรถใหม่" ของการจองหนึ่งใบ
 *
 * ไม่โยน error ออกไป — การแจ้งเตือนล้มเหลวต้องไม่ทำให้การเปิดทริปหรือการกดปุ่มพัง
 * ผู้เรียกที่อยากรู้ผล (ปุ่มส่งซ้ำ) ดูได้จากค่าที่คืนกลับ
 *
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
export async function notifyVanTrip(bookingId, { event = 'van_trip_created' } = {}) {
  try {
    const booking = await prisma.vanBooking.findUnique({
      where: { id: bookingId },
      include: {
        car: { select: { carName: true } },
        driver: { select: { fullName: true, phone: true } },
      },
    });
    if (!booking) return { ok: false, error: 'ไม่พบการจอง' };
    if (!booking.tripId) return { ok: false, error: 'การจองนี้ยังไม่มีทริป' };

    await notify(
      event,
      // แจ้งเตือนไปที่กลุ่มของบริษัทที่เปิดทริป ไม่ใช่บริษัทที่พนักงานสังกัด
      booking.companyId,
      vanTripFlex({
        customerName: booking.customerName,
        customerPhone: booking.customerPhone,
        route: routeLabel(booking),
        startAt: booking.pickupAt,
        endAt: booking.returnAt,
        vehicle: carLabel(booking.car),
        driverName: booking.driver?.fullName ?? null,
        passengerCount: booking.passengerCount,
        pickupLocation: booking.pickupLocation,
        dropoffLocation: booking.dropoffLocation,
        bookingType: booking.bookingType,
        depositAmount: Number(booking.depositAmount ?? 0) || null,
        notes: booking.notes,
        tripId: booking.tripId,
      }),
      { referenceType: 'van_trip', referenceId: String(booking.tripId) }
    );
    return { ok: true };
  } catch (err) {
    console.error('[notifyVanTrip]', err);
    return { ok: false, error: err?.message ?? 'ส่งแจ้งเตือนไม่สำเร็จ' };
  }
}
