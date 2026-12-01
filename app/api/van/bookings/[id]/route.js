/**
 * GET   /api/van/bookings/:id — รายละเอียดการจองหนึ่งใบ
 * POST  /api/van/bookings/:id — รับงานจากการจอง / ส่งแจ้งเตือนซ้ำ
 * PATCH /api/van/bookings/:id — แก้ไขรายละเอียดทริปที่เปิดไปแล้ว
 *
 *
 * body: { action: 'accept' }
 *
 * การจองที่ย้ายมาจากระบบเดิมมีแต่ตารางงาน ยังไม่มีแถวทริปผูกอยู่ (ระบบเดิมสร้างทริป
 * ตอนคนขับเริ่มเดินทาง) — การกดรับงานจากรายการจึงต้องสร้างทริปให้ก่อนถ้ายังไม่มี
 * ไม่ใช่ปฏิเสธเพราะ "ไม่พบทริป" ซึ่งเป็นรายละเอียดภายในที่ผู้ใช้ไม่ควรต้องรู้
 *
 * ขั้นถัดไป (เริ่มงาน · จบงาน · รีวิว) ทำผ่าน /api/van/trips/:id เพราะตอนนั้น
 * ทริปมีอยู่แน่นอนแล้ว
 */

import { prisma } from '@/lib/db';
import { authorize, crossCompany } from '@/lib/session';
import { canAccept } from '@/lib/van-job';
import { findBookingConflicts } from '@/lib/van';
import { composeAddress } from '@/lib/tax';
import { resolveCreator } from '@/lib/created-by';
import { findUsableDocuments, linkDocumentsToJob, pickableCompanyIds } from '@/lib/quotation-source';
import { resolvePlace } from '@/lib/maps';
import { parseThaiLocal } from '@/lib/thai';
import { notify } from '@/lib/notify';
import { notifyVanTrip } from '@/lib/van-notify';
import { vanJobFlex } from '@/lib/flex';
import { writeAudit } from '@/lib/audit';
import { badRequest, conflict, fail, notFound, ok, readJson, routeError } from '@/lib/json';

/**
 * storage key → URL ที่เปิดดูได้
 *
 * ข้อมูลที่ย้ายมาจากระบบเดิมบางแถวเก็บเป็น URL เต็มไว้แล้ว ปล่อยผ่านตามเดิม
 * ไม่งั้นจะได้ /api/files/https://... ซึ่งเปิดไม่ขึ้น
 */
function fileUrl(key) {
  if (!key) return null;
  if (/^https?:\/\//i.test(key)) return key;
  return `/api/files/${String(key).split('/').map(encodeURIComponent).join('/')}`;
}

/** คอลัมน์ Json ที่เก็บ array ของ key — เผื่อเจอค่าที่ไม่ใช่ array จากข้อมูลเดิม */
function fileUrls(value) {
  if (!Array.isArray(value)) return [];
  return value.map(fileUrl).filter(Boolean);
}

/**
 * รายละเอียดการจองหนึ่งใบ — รูปแบบเดียวกับที่ getUpcomingBookings() คืนให้หน้ารถตู้
 *
 * มีไว้ให้ตาราง "ทริป" เปิดหน้าต่างรายละเอียดได้เหมือนตาราง "งานที่ต้องทำ"
 * ซึ่งได้ข้อมูลชุดนี้ติดมากับหน้าอยู่แล้ว ตารางทริปย้อนหลังได้ไกลกว่าช่วงที่หน้า
 * ส่งมา (−7 ถึง +60 วัน) จึงต้องขอทีละใบตอนกดแทนที่จะส่งมาทั้งหมดตั้งแต่ต้น
 */
export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'van.view');
  if (response) return response;

  const { id } = await params;
  const bookingId = Number(id);
  if (!Number.isInteger(bookingId)) return notFound('ไม่พบงานนี้');

  try {
    const r = await prisma.vanBooking.findFirst({
      where: {
        id: bookingId,
        ...(crossCompany(session, 'van.view') ? {} : { companyId: session.companyId }),
      },
      include: {
        driver: { select: { fullName: true } },
        car: { select: { carName: true } },
        contract: { select: { id: true, contractType: true } },
      },
    });
    if (!r) return notFound('ไม่พบงานนี้');

    /**
     * หัวสัญญาใช้บริษัทที่ "ดำเนินธุรกิจรถตู้" ไม่ใช่บริษัทที่งานนี้เปิดในนาม
     *
     * ทริปถูกเปิดในนามบริษัทที่ออกใบให้ลูกค้า ซึ่งบางงานเป็นคนละนิติบุคคลกับที่
     * ให้บริการรถจริง — สัญญาเป็นข้อตกลงการให้บริการ หัวเอกสารจึงต้องเป็นบริษัท
     * ที่รับผิดชอบการเดินรถ ไม่งั้นลูกค้าได้สัญญาที่ออกในนามบริษัทที่ไม่ได้ให้บริการ
     *
     * อ่านจากสายธุรกิจ 'van' ในทะเบียน — เปลี่ยนบริษัทที่ดำเนินงานทีหลังก็แก้ที่นั่น
     * ที่เดียว ไม่ต้องแก้โค้ด ถ้ายังไม่ได้ตั้งค่อยถอยไปใช้บริษัทของงาน
     */
    const vanLine = await prisma.businessLine.findFirst({
      where: { slug: 'van', isActive: true },
      select: { companyId: true },
    });
    const issuerCompany = await prisma.company.findUnique({
      where: { id: vanLine?.companyId ?? r.companyId },
      select: {
        name: true,
        legalName: true,
        phone: true,
        email: true,
        taxId: true,
        logoKey: true,
        branchName: true,
        branchCode: true,
        addressLine: true,
        subDistrict: true,
        district: true,
        province: true,
        postalCode: true,
      },
    });
    // ที่อยู่เต็มบรรทัดเดียว — ตัวเดียวกับที่ใช้บนหัวเอกสารขาย
    const issuer = issuerCompany
      ? { ...issuerCompany, address: composeAddress(issuerCompany) }
      : null;

    /**
     * หลักฐานของงาน — รูปเลขไมล์ · สภาพรถก่อน–หลัง · ลายเซ็นในสัญญา
     *
     * งานที่ปิดไปแล้วยังต้องเปิดดูย้อนหลังได้ เวลาลูกค้าทักมาเรื่องรอยขีดข่วนหรือ
     * เถียงเรื่องระยะทาง — ของพวกนี้ถ่ายไว้ตอนทำงานอยู่แล้ว แต่เดิมดูได้เฉพาะใน
     * ขั้นตอนที่กำลังทำ พอจบงานก็ไม่มีที่ให้เปิดดูอีกเลย
     */
    const trip = r.tripId
      ? await prisma.vanTrip.findUnique({
          where: { id: r.tripId },
          select: {
            id: true,
            status: true,
            acceptedAt: true,
            travelStartAt: true,
            completedAt: true,
            startMileage: true,
            endMileage: true,
            startMileageOcr: true,
            endMileageOcr: true,
            startOdometerImg: true,
            endOdometerImg: true,
            startExteriorImgs: true,
            startInteriorImgs: true,
            endExteriorImgs: true,
            quotedTotal: true,
            actualTotalCost: true,
            netProfit: true,
          },
        })
      : null;

    // ผู้เปิดงาน — งานเก่าไม่มีคอลัมน์นี้ อ่านย้อนจาก Audit Log ให้ (ดู lib/created-by.js)
    const creator = await resolveCreator({
      userId: r.createdById,
      action: 'van.trip.create',
      entityId: r.tripId,
    });

    // เอกสารที่ผูกกับงานนี้ — ฟอร์มแก้ไขต้องติ๊กค้างไว้ให้ตรงกับของจริง
    const links = await prisma.salesDocumentJobLink.findMany({
      where: { jobType: 'van_booking', jobId: String(r.id) },
      select: { documentId: true },
    });
    const documents = links.length
      ? await prisma.salesDocument.findMany({
          where: { id: { in: links.map((l) => l.documentId) } },
          select: { id: true, docNumber: true, docType: true, grandTotal: true },
        })
      : [];

    const contract = await prisma.vanContract.findFirst({
      where: { bookingId: r.id },
      select: {
        id: true,
        contractType: true,
        customerName: true,
        signature: true,
        signedAt: true,
        rentalStart: true,
        rentalEnd: true,
        totalDays: true,
        pickupLocation: true,
        idCardKey: true,
        /**
         * ข้อความสัญญาที่ลูกค้าเห็นตอนเซ็นจริง — ไม่สร้างใหม่จากเงื่อนไขปัจจุบัน
         *
         * เงื่อนไขบริการถูกแก้ได้ทีหลัง (ค่า OT ค่าปรับ) ถ้าเอกสารย้อนหลังแสดง
         * เงื่อนไขเวอร์ชันปัจจุบัน จะกลายเป็นเอกสารที่ลูกค้าไม่เคยเห็นและไม่เคยตกลง
         */
        termsSnapshot: true,
        termsVersion: true,
        witnessedBy: { select: { fullName: true } },
      },
    });

    return ok({
      booking: {
        id: `van-${r.id}`,
        bookingId: r.id,
        tripId: r.tripId ?? null,
        trip,
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        startAt: r.pickupAt,
        endAt: r.returnAt,
        status: r.status,
        bookingType: r.bookingType,
        driverName: r.driver?.fullName ?? null,
        carName: r.car?.carName ?? null,
        carId: r.carId,
        driverId: r.driverId,
        passengerCount: r.passengerCount,
        amount: r.estimatedPrice == null ? null : Number(r.estimatedPrice),
        location: r.pickupLocation,
        dropoff: r.dropoffLocation,
        pickupMapUrl: r.pickupMapUrl,
        dropoffMapUrl: r.dropoffMapUrl,
        category: r.category,
        notes: r.notes,
        depositAmount: r.depositAmount == null ? null : Number(r.depositAmount),
        paidAmount: r.paidAmount == null ? null : Number(r.paidAmount),
        createdAt: r.createdAt,
        createdByName: creator?.name ?? null,
        confirmedAt: r.confirmedAt,
        documents,
        documentIds: documents.map((d) => d.id),
        hasContract: Boolean(r.contract),
        contractType: r.contract?.contractType ?? null,
        /**
         * แปลง storage key เป็น URL ที่เปิดดูได้ตรงนี้ ไม่ปล่อยให้หน้าจอประกอบเอง
         * — key เป็นรายละเอียดของที่เก็บไฟล์ ซึ่งฝั่งหน้าเว็บไม่ควรต้องรู้
         */
        evidence: {
          start: {
            at: trip?.travelStartAt ?? null,
            mileage: trip?.startMileage ?? null,
            mileageOcr: trip?.startMileageOcr ?? null,
            odometer: fileUrl(trip?.startOdometerImg),
            exterior: fileUrls(trip?.startExteriorImgs),
            interior: fileUrls(trip?.startInteriorImgs),
          },
          end: {
            at: trip?.completedAt ?? null,
            mileage: trip?.endMileage ?? null,
            mileageOcr: trip?.endMileageOcr ?? null,
            odometer: fileUrl(trip?.endOdometerImg),
            exterior: fileUrls(trip?.endExteriorImgs),
          },
          contract: contract
            ? {
                contractType: contract.contractType,
                customerName: contract.customerName,
                signature: contract.signature,
                signedAt: contract.signedAt,
                rentalStart: contract.rentalStart,
                rentalEnd: contract.rentalEnd,
                totalDays: contract.totalDays,
                pickupLocation: contract.pickupLocation,
                idCardUrl: fileUrl(contract.idCardKey),
                terms: contract.termsSnapshot ?? null,
                termsVersion: contract.termsVersion,
                witnessedBy: contract.witnessedBy?.fullName ?? null,
                // หัวเอกสารต้องเป็นชื่อบริษัทที่ออกสัญญา ไม่ใช่บริษัทของคนเปิดดู
                issuer: issuer ?? null,
              }
            : null,
          money: {
            quoted: trip?.quotedTotal == null ? null : Number(trip.quotedTotal),
            actualCost: trip?.actualTotalCost == null ? null : Number(trip.actualTotalCost),
            netProfit: trip?.netProfit == null ? null : Number(trip.netProfit),
          },
        },
      },
    });
  } catch (err) {
    return routeError('[api/van/bookings/:id GET]', err);
  }
}

export async function POST(request, { params }) {
  /**
   * ใช้สิทธิ์ van.jobs ("รับงาน–ปิดงานรถตู้ สำหรับคนขับ") ไม่ใช่ van.manage
   *
   * van.manage คือสิทธิ์ระดับผู้ดูแล (จัดการรถ คนขับ ลูกค้า ตัวเลขเงิน) การใช้มัน
   * คุมปุ่มรับงานทำให้คนขับที่ได้สิทธิ์ van.jobs มาโดยเฉพาะกดรับงานไม่ได้ —
   * หน้าจอโชว์ปุ่มให้ตามสิทธิ์ที่ถูกต้องอยู่แล้ว (van.jobs) แต่ API ปฏิเสธ
   * กลายเป็นปุ่มที่กดแล้วขึ้น "ไม่มีสิทธิ์ใช้งานส่วนนี้"
   */
  const { session, response } = await authorize(request, 'van.jobs');
  if (response) return response;

  const { id } = await params;
  const bookingId = Number(id);
  if (!Number.isInteger(bookingId)) return notFound('ไม่พบงานนี้');

  const body = await readJson(request);
  if (body?.action === 'notify') return resend({ session, bookingId, request });
  if (body?.action !== 'accept') return badRequest('ไม่รู้จักคำสั่งนี้');

  try {
    /**
     * ขอบเขตบริษัทต้องอ่านจากสิทธิ์ ไม่ใช่ล็อกไว้ที่บริษัทที่คนกดสังกัด
     *
     * คนขับที่ได้ van.jobs ระดับ "ทุกบริษัท" เห็นงานของทั้งเครือในรายการ (เพราะ
     * รายการอ่านตาม van.view) แต่พอกดรับงานที่ไม่ใช่บริษัทตัวเอง คำสั่งนี้หาไม่เจอ
     * แล้วตอบว่า "ไม่พบงานนี้" — ซึ่งอ่านแล้วเหมือนงานถูกลบไป ทั้งที่เห็นอยู่ตรงหน้า
     * (เจอจริง: RUSTY-003 สังกัดออร์บิท กดรับงาน #77 #78 ที่เปิดในนาม รวย3000ล้าน)
     */
    const scopedToOwnCompany = crossCompany(session, 'van.jobs')
      ? {}
      : { companyId: session.companyId };

    const booking = await prisma.vanBooking.findFirst({
      where: { id: bookingId, ...scopedToOwnCompany },
    });
    if (!booking) return notFound('ไม่พบงานนี้');

    const gate = canAccept(booking);
    if (!gate.ok) return conflict(gate.reason);

    const now = new Date();

    // มีทริปอยู่แล้ว — แค่บันทึกว่ารับงาน
    if (booking.tripId) {
      // ทริปอยู่บริษัทเดียวกับการจองเสมอ — ตรวจกับ booking.companyId ไม่ใช่ของผู้กด
      const trip = await prisma.vanTrip.findFirst({
        where: { id: booking.tripId, companyId: booking.companyId },
      });
      if (!trip) return notFound('ไม่พบทริปที่ผูกกับงานนี้');
      if (trip.status !== 'ESTIMATED') {
        return conflict(`งานนี้อยู่ในสถานะ ${trip.status} จึงกดรับงานไม่ได้`);
      }

      const updated = await prisma.vanTrip.update({
        where: { id: trip.id },
        data: { status: 'ACCEPTED', acceptedAt: now, acceptedById: session.sub },
      });
      await writeAudit({
        session,
        action: 'van.trip.accept',
        entityType: 'van_trip',
        entityId: String(trip.id),
        after: { customerName: trip.customerName },
        companyId: booking.companyId,
        request,
      });
      notifyAccepted(trip, booking);
      return ok({ trip: updated, created: false });
    }

    // ยังไม่มีทริป — สร้างจากข้อมูลการจอง แล้วผูกกลับ
    const trip = await prisma.$transaction(async (tx) => {
      const created = await tx.vanTrip.create({
        data: {
          companyId: booking.companyId,
          bookingId: booking.id,
          customerName: booking.customerName,
          destination: booking.dropoffLocation,
          category: booking.category,
          status: 'ACCEPTED',
          acceptedAt: now,
          acceptedById: session.sub,
          estDays: daysBetween(booking.pickupAt, booking.returnAt),
          estPrice: booking.estimatedPrice ?? null,
          quotedTotal: booking.estimatedPrice ?? null,
          carId: booking.carId,
          driverId: booking.driverId,
        },
      });
      await tx.vanBooking.update({ where: { id: booking.id }, data: { tripId: created.id } });
      return created;
    });

    await writeAudit({
      session,
      action: 'van.trip.accept',
      entityType: 'van_trip',
      entityId: String(trip.id),
      after: { customerName: trip.customerName, createdFromBooking: booking.id },
      companyId: booking.companyId,
      request,
    });

    notifyAccepted(trip, booking);
    return ok({ trip, created: true });
  } catch (err) {
    return routeError('[api/van/bookings/:id POST]', err);
  }
}

/**
 * แจ้งกลุ่มว่ารับงานรถแล้ว — ยิงแบบไม่รอผล ไม่ให้ช่องทางแจ้งเตือนที่ล่มทำให้ปุ่มค้าง
 */
function notifyAccepted(trip, booking) {
  notify(
    'van_job_accepted',
    trip.companyId,
    vanJobFlex({
      closed: false,
      customerName: trip.customerName ?? booking.customerName ?? '-',
      customerPhone: booking.customerPhone ?? null,
      route: trip.destination ?? booking.dropoffLocation ?? 'งานรถ',
      startAt: booking.pickupAt ?? null,
      tripId: trip.id,
    }),
    { referenceType: 'van_trip', referenceId: String(trip.id) }
  ).catch(() => {});
}

/** จำนวนวันเช่า — เศษของวันปัดขึ้น เพราะคิดค่าเสื่อมเป็นรายวันเต็มวัน */
function daysBetween(from, to) {
  return Math.max(1, Math.ceil((new Date(to) - new Date(from)) / 86_400_000));
}

/**
 * PATCH /api/van/bookings/:id — แก้รายละเอียดงานที่เปิดไปแล้ว
 *
 * งานรถเปลี่ยนรายละเอียดหลังเปิดเป็นเรื่องปกติ: ลูกค้าเลื่อนเวลา เปลี่ยนจุดรับ
 * เพิ่มผู้โดยสาร หรือตกลงราคากันใหม่ — เดิมต้องยกเลิกแล้วเปิดใหม่ ซึ่งทำให้เลขงาน
 * เดินโดยเปล่าประโยชน์และประวัติมีงานยกเลิกปนเต็มไปหมด
 *
 * ใช้สิทธิ์ van.manage ไม่ใช่ van.jobs — การแก้ราคาและลูกค้าเป็นงานของผู้ดูแล
 * ส่วนคนขับมีหน้าที่รับงาน–เริ่ม–จบ ตามที่ตกลงไว้
 */
/**
 * ส่งแจ้งเตือนทริปซ้ำ
 *
 * กลุ่มแชทเลื่อนเร็วและข้อความแรกหายไปได้ง่าย — โดยเฉพาะเมื่อเพิ่งแก้รายละเอียด
 * ทริป (เปลี่ยนเวลา เปลี่ยนจุดรับ) แล้วอยากให้คนในกลุ่มเห็นของใหม่ ข้อความที่ส่ง
 * ประกอบจากการจองล่าสุดเสมอ จึงเป็นข้อมูลปัจจุบัน ไม่ใช่สำเนาของข้อความเดิม
 *
 * ไม่จำกัดจำนวนครั้ง แต่ลงบันทึกไว้ทุกครั้ง — ถ้ามีใครกดรัวจะเห็นได้ใน Audit Log
 */
async function resend({ session, bookingId, request }) {
  try {
    const booking = await prisma.vanBooking.findFirst({
      where: {
        id: bookingId,
        ...(crossCompany(session, 'van.jobs') ? {} : { companyId: session.companyId }),
      },
      select: { id: true, tripId: true, companyId: true, customerName: true },
    });
    if (!booking) return notFound('ไม่พบงานนี้');
    if (!booking.tripId) return badRequest('งานนี้ยังไม่ได้เปิดทริป จึงยังไม่มีอะไรให้แจ้ง');

    const result = await notifyVanTrip(booking.id);
    if (!result.ok) return fail(result.error ?? 'ส่งแจ้งเตือนไม่สำเร็จ', 502);

    await writeAudit({
      session,
      action: 'van.trip.notify',
      entityType: 'van_trip',
      entityId: String(booking.tripId),
      after: { customerName: booking.customerName },
      companyId: booking.companyId,
      request,
    });

    return ok({ sent: true });
  } catch (err) {
    return routeError('[api/van/bookings notify]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'van.manage');
  if (response) return response;

  const { id } = await params;
  const bookingId = Number(id);
  if (!Number.isInteger(bookingId)) return notFound('ไม่พบงานนี้');

  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const booking = await prisma.vanBooking.findFirst({
      where: { id: bookingId, ...(crossCompany(session, 'van.manage') ? {} : { companyId: session.companyId }) },
    });
    if (!booking) return notFound('ไม่พบงานนี้');
    if (booking.status === 'CANCELLED') return conflict('งานที่ยกเลิกแล้วแก้ไม่ได้');

    const data = {};

    if ('customerName' in body) {
      const name = String(body.customerName ?? '').trim();
      if (!name) return badRequest('กรุณาระบุชื่อลูกค้า');
      data.customerName = name;
    }
    if ('customerPhone' in body) data.customerPhone = body.customerPhone?.trim() || null;
    if ('passengerCount' in body) data.passengerCount = toInt(body.passengerCount);
    if ('category' in body) data.category = body.category?.trim() || null;
    if ('bookingType' in body) {
      data.bookingType = body.bookingType === 'TRANSFER' ? 'TRANSFER' : 'LONG_TERM';
    }
    if ('notes' in body) data.notes = body.notes?.trim() || null;
    if ('estimatedPrice' in body) data.estimatedPrice = toNumber(body.estimatedPrice);
    if ('depositAmount' in body) data.depositAmount = toNumber(body.depositAmount) ?? 0;
    if ('carId' in body) data.carId = toInt(body.carId);
    if ('driverId' in body) data.driverId = toInt(body.driverId);

    // จุดรับ–ส่ง: เก็บลิงก์แผนที่ให้ใหม่ทุกครั้งที่ข้อความเปลี่ยน
    if ('pickupLocation' in body) {
      data.pickupLocation = body.pickupLocation?.trim() || null;
      data.pickupMapUrl = resolvePlace(body.pickupLocation).url;
    }
    if ('dropoffLocation' in body) {
      data.dropoffLocation = body.dropoffLocation?.trim() || null;
      data.dropoffMapUrl = resolvePlace(body.dropoffLocation).url;
    }

    // เวลา: ตีความเป็นเวลาไทยเสมอ (ดู parseThaiLocal ใน lib/thai.js)
    const pickupAt = 'pickupAt' in body ? parseThaiLocal(body.pickupAt) : booking.pickupAt;
    const returnAt = 'returnAt' in body ? parseThaiLocal(body.returnAt) : booking.returnAt;
    if ('pickupAt' in body && !pickupAt) return badRequest('เวลารับรถไม่ถูกต้อง');
    if ('returnAt' in body && !returnAt) return badRequest('เวลาส่งคืนไม่ถูกต้อง');
    if (returnAt <= pickupAt) return badRequest('เวลาส่งคืนต้องอยู่หลังเวลารับรถ');
    if ('pickupAt' in body) data.pickupAt = pickupAt;
    if ('returnAt' in body) data.returnAt = returnAt;

    /**
     * ตรวจคิวชนใหม่เมื่อเวลา รถ หรือคนขับเปลี่ยน — ไม่งั้นแก้เวลาแล้วไปทับงานอื่นได้
     * โดยไม่มีอะไรเตือน ทั้งที่ตอนสร้างงานระบบกันไว้
     */
    const carId = 'carId' in body ? data.carId : booking.carId;
    const driverId = 'driverId' in body ? data.driverId : booking.driverId;
    if ((carId || driverId) && ('pickupAt' in body || 'returnAt' in body || 'carId' in body || 'driverId' in body)) {
      const conflicts = await findBookingConflicts({
        companyId: booking.companyId,
        carId,
        driverId,
        pickupAt,
        returnAt,
        excludeId: booking.id,
      });
      if (conflicts.length > 0) {
        return conflict(
          `ช่วงเวลานี้ชนกับงานของ ${conflicts[0].customerName ?? 'ลูกค้ารายอื่น'} — เปลี่ยนรถ คนขับ หรือเวลา แล้วลองใหม่`
        );
      }
    }

    /**
     * อ้างอิงเอกสาร — เพิ่มทีหลังได้สำหรับงานที่ตอนเปิด "ข้ามไปก่อน"
     *
     * ส่ง documentIds มาเมื่อไรถือว่าเป็นชุดใหม่ทั้งชุด (ส่ง [] = ปลดออกทั้งหมด)
     * ไม่ส่งมาเลย = ไม่แตะของเดิม — แบบเดียวกับช่องอื่นในปลายทางนี้
     */
    let sourceDocs = null;
    if ('documentIds' in body) {
      const companyIds = await pickableCompanyIds(session, 'van.manage');
      const result = await findUsableDocuments({
        ids: Array.isArray(body.documentIds) ? body.documentIds : [],
        companyIds,
        workLabel: 'งานรถตู้',
        businessLine: 'van',
        jobType: 'van_booking',
        // ใบที่ผูกกับงานนี้อยู่แล้วไม่ถือว่าถูกใช้ไปแล้ว
        excludeJobId: booking.id,
      });
      if (result.error) return badRequest(result.error);
      /**
       * ไม่บังคับว่าเอกสารต้องอยู่บริษัทเดียวกับงาน
       *
       * ของจริงในเครือนี้ งานถูกเปิดในนามบริษัทของพนักงานที่รับงาน แต่ใบเสนอราคา
       * ออกในนามอีกบริษัท — เดิมบล็อกไว้ทำให้งานที่ "ข้ามไปก่อน" ผูกเอกสารทีหลัง
       * ไม่ได้เลย ทั้งที่เป็นงานเดียวกัน (เจอจริง: งาน #78 อยู่ R3000 ส่วนใบอยู่ ORBIT)
       *
       * ความปลอดภัยยังอยู่ที่ findUsableDocuments ซึ่งอนุญาตเฉพาะบริษัทที่ผู้ใช้
       * มีสิทธิ์หยิบเอกสารมาเปิดงานได้จริง (pickableCompanyIds)
       */
      sourceDocs = result.docs;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.vanBooking.update({ where: { id: booking.id }, data });

      if (sourceDocs) {
        await linkDocumentsToJob(tx, {
          companyId: booking.companyId,
          jobType: 'van_booking',
          jobId: booking.id,
          // ส่งทั้งก้อนเพื่อให้ลิงก์เก็บบริษัทของเอกสารแต่ละใบ (ดู linkDocumentsToJob)
          documents: sourceDocs.map((d) => ({ id: d.id, companyId: d.companyId })),
        });
      }
      // ทริปถือข้อมูลบางส่วนซ้ำไว้เพื่อความเร็วในการอ่าน — ต้องอัปเดตตามให้ตรงกัน
      if (row.tripId) {
        // ราคาใหม่ของการจองแทนที่ "ราคาเดิม" เท่านั้น — ค่าเรียกเก็บเพิ่มจากการรีวิวต้องยังอยู่
        const extra = Number(
          (await tx.vanTrip.findUnique({ where: { id: row.tripId }, select: { extraChargeTotal: true } }))
            ?.extraChargeTotal ?? 0
        );
        await tx.vanTrip.update({
          where: { id: row.tripId },
          data: {
            customerName: row.customerName,
            destination: row.dropoffLocation,
            category: row.category,
            carId: row.carId,
            driverId: row.driverId,
            ...(data.estimatedPrice != null
              ? { estPrice: row.estimatedPrice, quotedTotal: Number(row.estimatedPrice) + extra }
              : {}),
          },
        });
      }
      return row;
    });

    await writeAudit({
      session,
      action: 'van.trip.update',
      entityType: 'van_booking',
      entityId: String(booking.id),
      before: {
        customerName: booking.customerName,
        pickupAt: booking.pickupAt,
        estimatedPrice: booking.estimatedPrice,
      },
      after: {
        customerName: updated.customerName,
        pickupAt: updated.pickupAt,
        estimatedPrice: updated.estimatedPrice,
      },
      companyId: booking.companyId,
      request,
    });

    return ok({ booking: updated, message: 'บันทึกการแก้ไขแล้ว' });
  } catch (err) {
    return routeError('[api/van/bookings/:id PATCH]', err);
  }
}

const toInt = (v) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

const toNumber = (v) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
