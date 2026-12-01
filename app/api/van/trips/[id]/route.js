/**
 * POST /api/van/trips/:id — เดินขั้นตอนของทริปหนึ่งงาน
 *
 * body: { action: 'accept' | 'start' | 'finish' | 'review', ... }
 *
 * รวมสี่ขั้นไว้ใน route เดียวเพราะทุกขั้นต้องโหลดทริป ตรวจบริษัท และตรวจสถานะ
 * ด้วยตรรกะเดียวกัน — แยกเป็นสี่ไฟล์แล้วต้องคัดลอกส่วนนั้นสี่รอบ
 *
 * กติกาของแต่ละขั้นอยู่ใน lib/van-job.js ไม่ใช่ที่นี่ — ที่นี่แค่ต่อท่อระหว่างคำขอ
 * กับกติกา แล้วบันทึกผล
 */

import { prisma } from '@/lib/db';
import { authorize, can, crossCompany } from '@/lib/session';
import {
  canAccept,
  canTransition,
  reviewTotals,
  sumOtherCosts,
  validateFinish,
  validateStart,
} from '@/lib/van-job';
import { isPhotoKey } from '@/lib/photos';
import { notify } from '@/lib/notify';
import { vanJobFlex } from '@/lib/flex';
import { writeAudit } from '@/lib/audit';
import { badRequest, conflict, forbidden, notFound, ok, readJson, routeError } from '@/lib/json';

export async function POST(request, { params }) {
  /**
   * รับงาน–เริ่มงาน–จบงาน เป็นงานของคนขับ ใช้สิทธิ์ van.jobs
   * ส่วน "รีวิว/ปิดยอด" เป็นงานของผู้ดูแล ตรวจสิทธิ์ van.manage เพิ่มอีกชั้นด้านล่าง
   * — คนขับไม่ควรแก้ตัวเลขต้นทุนกับรายได้ของบริษัท
   */
  const { session, response } = await authorize(request, 'van.jobs');
  if (response) return response;

  const { id } = await params;
  const tripId = Number(id);
  if (!Number.isInteger(tripId)) return notFound('ไม่พบทริปนี้');

  const body = await readJson(request);
  const action = body?.action;

  try {
    /**
     * ขอบเขตบริษัทอ่านจากสิทธิ์ ไม่ใช่บริษัทที่ผู้กดสังกัด — เหมือนฝั่งการจอง
     *
     * คนขับที่ได้ van.jobs ระดับ "ทุกบริษัท" ต้องเริ่มงานและจบงานของทริปข้ามบริษัท
     * ที่ตัวเองเพิ่งกดรับได้ ไม่งั้นรับงานได้แต่ไปต่อไม่ได้ แล้วขึ้นว่า "ไม่พบทริปนี้"
     */
    const trip = await prisma.vanTrip.findFirst({
      where: {
        id: tripId,
        ...(crossCompany(session, 'van.jobs') ? {} : { companyId: session.companyId }),
      },
      include: { car: true, driver: true },
    });
    if (!trip) return notFound('ไม่พบทริปนี้');

    const booking = trip.bookingId
      ? await prisma.vanBooking.findUnique({ where: { id: trip.bookingId } })
      : null;

    switch (action) {
      case 'accept':
        return await accept({ session, request, trip, booking });
      /**
       * ยกเลิกการรับงาน — กดรับผิดคันหรือผิดงาน
       *
       * เกิดขึ้นจริงเพราะปุ่มรับงานอยู่ติดกันหลายแถวในคิว เดิมกดพลาดแล้วแก้ไม่ได้เลย
       * ต้องไปแก้สถานะในฐานข้อมูล — ย้อนได้เฉพาะตอนที่ยังไม่ออกรถ (ACCEPTED) เท่านั้น
       * เพราะหลังจากนั้นมีเลขไมล์และรูปสภาพรถผูกอยู่แล้ว การย้อนจะทำให้หลักฐานลอย
       */
      case 'unaccept':
        return await unaccept({ session, request, trip });
      case 'start':
        return await start({ session, request, trip, booking, body });
      case 'finish':
        return await finish({ session, request, trip, booking, body });
      /**
       * ปิดงานแทนคนขับพาร์ทไทม์
       *
       * คนขับพาร์ทไทม์ไม่มีบัญชีในระบบและไม่ได้ใช้แอป — ขั้นตอนปกติ (รับงาน → ถ่ายไมล์
       * และสภาพรถ → จบงาน) จึงไม่มีใครกดได้เลย งานพวกนี้เคยค้างอยู่ในคิว "รอรับงาน"
       * ตลอดไปจนกว่าแอดมินจะไปแก้สถานะในฐานข้อมูลเอง
       *
       * ข้ามการถ่ายรูปและเลขไมล์โดยตั้งใจ — ของพวกนั้นเป็นหลักฐานที่คนขับของบริษัท
       * ต้องทำ ไม่ใช่สิ่งที่บังคับคนนอกได้ ระยะทางจริงมากรอกตอนรีวิวแทน
       *
       * ไปหยุดที่ "รอแอดมินรีวิว" ไม่ใช่ปิดจบเลย เพราะค่าแรงที่ตกลงกับพาร์ทไทม์
       * ยังไม่ถูกบันทึก — ต้องผ่านกล่องรีวิวเพื่อใส่ค่าแรงและต้นทุนจริงก่อน
       */
      case 'finishParttime':
        return await finishParttime({ session, request, trip, booking });

      case 'review':
        if (!can(session, 'van.manage')) {
          return forbidden('ปิดยอดและตรวจต้นทุนต้องใช้สิทธิ์จัดการรถตู้');
        }
        // สิทธิ์รับงานข้ามบริษัทไม่ได้แปลว่าปิดยอดข้ามบริษัทได้ด้วย — ตรวจแยก
        if (!crossCompany(session, 'van.manage') && trip.companyId !== session.companyId) {
          return forbidden('ปิดยอดได้เฉพาะทริปของบริษัทตัวเอง');
        }
        return await review({ session, request, trip, body });
      default:
        return badRequest('ไม่รู้จักคำสั่งนี้');
    }
  } catch (err) {
    return routeError('[api/van/trips/:id POST]', err);
  }
}

// -----------------------------------------------------------------------------

async function accept({ session, request, trip, booking }) {
  if (!canTransition(trip.status, 'ACCEPTED')) {
    return conflict(`งานนี้อยู่ในสถานะ ${trip.status} จึงกดรับงานไม่ได้`);
  }

  // เวลาที่ใช้ตัดสินคือเวลารับรถของการจอง ไม่ใช่วันที่สร้างทริป
  const gate = canAccept(booking ?? { pickupAt: trip.travelStartAt ?? trip.createdAt, status: 'CONFIRMED' });
  if (!gate.ok) return conflict(gate.reason);

  const updated = await prisma.vanTrip.update({
    where: { id: trip.id },
    data: { status: 'ACCEPTED', acceptedAt: new Date(), acceptedById: session.sub },
  });

  await writeAudit({
    session,
    action: 'van.trip.accept',
    entityType: 'van_trip',
    entityId: String(trip.id),
    after: { customerName: trip.customerName },
    request,
  });

  notifyVanJob({ closed: false, trip, booking });

  return ok({ trip: updated });
}

async function start({ session, request, trip, booking, body }) {
  if (!canTransition(trip.status, 'IN_PROGRESS')) {
    return conflict('ต้องกดรับงานก่อนจึงจะเริ่มงานได้');
  }

  const exteriorImgs = keysOf(body.exteriorImgs, session.companyId);
  const interiorImgs = keysOf(body.interiorImgs, session.companyId);
  const odometerImg = keysOf([body.odometerImg], session.companyId)[0] ?? null;

  const problem = validateStart({ mileage: body.mileage, exteriorImgs, interiorImgs });
  if (problem) return badRequest(problem);

  const now = new Date();
  const [updated] = await prisma.$transaction([
    prisma.vanTrip.update({
      where: { id: trip.id },
      data: {
        status: 'IN_PROGRESS',
        travelStartAt: now,
        startMileage: Math.trunc(Number(body.mileage)),
        startMileageOcr: intOrNull(body.mileageOcr),
        startOdometerImg: odometerImg,
        startExteriorImgs: exteriorImgs,
        startInteriorImgs: interiorImgs,
      },
    }),
    ...(booking
      ? [
          prisma.vanBooking.update({
            where: { id: booking.id },
            data: { status: 'IN_PROGRESS', tripStartedAt: now },
          }),
        ]
      : []),
  ]);

  await writeAudit({
    session,
    action: 'van.trip.start',
    entityType: 'van_trip',
    entityId: String(trip.id),
    after: { startMileage: updated.startMileage, photos: exteriorImgs.length + interiorImgs.length },
    request,
  });

  return ok({ trip: updated });
}

async function finish({ session, request, trip, booking, body }) {
  if (!canTransition(trip.status, 'PENDING_REVIEW')) {
    return conflict('ต้องเริ่มงานก่อนจึงจะปิดงานได้');
  }

  const exteriorImgs = keysOf(body.exteriorImgs, session.companyId);
  const odometerImg = keysOf([body.odometerImg], session.companyId)[0] ?? null;

  const problem = validateFinish({
    mileage: body.mileage,
    exteriorImgs,
    startMileage: trip.startMileage,
  });
  if (problem) return badRequest(problem);

  const endMileage = Math.trunc(Number(body.mileage));
  const distance = trip.startMileage != null ? endMileage - Number(trip.startMileage) : null;
  const now = new Date();

  const [updated] = await prisma.$transaction([
    prisma.vanTrip.update({
      where: { id: trip.id },
      data: {
        // ยังไม่ใช่ COMPLETED — ต้นทุนจริงยังไม่ครบจนกว่าแอดมินจะรีวิว
        status: 'PENDING_REVIEW',
        endMileage,
        endMileageOcr: intOrNull(body.mileageOcr),
        endOdometerImg: odometerImg,
        endExteriorImgs: exteriorImgs,
        actualDistance: distance,
        driverRemarks: body.remarks?.trim() || trip.driverRemarks,
      },
    }),
    // เลขไมล์ล่าสุดของรถเดินตามงานที่เพิ่งจบ ใช้เป็นค่าตั้งต้นของงานถัดไปและงานซ่อม
    ...(trip.carId
      ? [prisma.vanCar.update({ where: { id: trip.carId }, data: { currentMileage: endMileage } })]
      : []),
    ...(booking
      ? [
          prisma.vanBooking.update({
            where: { id: booking.id },
            data: { status: 'COMPLETED', tripCompletedAt: now },
          }),
        ]
      : []),
  ]);

  await writeAudit({
    session,
    action: 'van.trip.finish',
    entityType: 'van_trip',
    entityId: String(trip.id),
    after: { endMileage, distance },
    request,
  });

  notifyVanJob({ closed: true, trip, booking });

  return ok({ trip: updated });
}

/**
 * แจ้งกลุ่มว่างานรถถูกรับ / ปิดแล้ว
 *
 * ยิงแบบไม่รอผล — การแจ้งเตือนไม่ควรทำให้การกดปุ่มค้างหรือพังถ้า LINE/Telegram
 * ล่ม ตัว notify() บันทึกความล้มเหลวไว้ในตารางล็อกอยู่แล้ว
 */
function notifyVanJob({ closed, trip, booking }) {
  notify(
    closed ? 'van_job_closed' : 'van_job_accepted',
    trip.companyId,
    vanJobFlex({
      closed,
      customerName: trip.customerName ?? booking?.customerName ?? '-',
      route: trip.destination ?? booking?.dropoffLocation ?? 'งานรถ',
      startAt: booking?.pickupAt ?? trip.travelStartAt ?? null,
      driverName: trip.driver ? `${trip.driver.firstName ?? ''} ${trip.driver.lastName ?? ''}`.trim() : null,
      tripId: trip.id,
    }),
    { referenceType: 'van_trip', referenceId: String(trip.id) }
  ).catch(() => {});
}



async function unaccept({ session, request, trip }) {
  if (trip.status !== 'ACCEPTED') {
    return conflict(
      trip.status === 'ESTIMATED'
        ? 'งานนี้ยังไม่ได้กดรับ'
        : 'ย้อนได้เฉพาะงานที่รับแล้วแต่ยังไม่ออกรถ — งานนี้เลยขั้นนั้นไปแล้ว'
    );
  }

  const updated = await prisma.vanTrip.update({
    where: { id: trip.id },
    data: { status: 'ESTIMATED', acceptedAt: null, acceptedById: null },
  });

  await writeAudit({
    session,
    action: 'van.trip.unaccept',
    entityType: 'van_trip',
    entityId: String(trip.id),
    before: { status: 'ACCEPTED' },
    after: { status: 'ESTIMATED', customerName: trip.customerName },
    companyId: trip.companyId,
    request,
  });

  return ok({ trip: updated, message: 'ย้อนกลับเป็น "รอรับงาน" แล้ว' });
}

async function finishParttime({ session, request, trip, booking }) {
  if (booking?.driverId == null && trip.driverId == null) {
    return badRequest('งานนี้ยังไม่ได้กำหนดคนขับ');
  }

  const driver = await prisma.vanDriver.findUnique({
    where: { id: trip.driverId ?? booking.driverId },
    select: { fullName: true, employmentType: true },
  });
  if (driver?.employmentType !== 'parttime') {
    return badRequest('ปุ่มนี้ใช้กับงานที่คนขับเป็นพาร์ทไทม์เท่านั้น');
  }
  if (trip.status === 'PENDING_REVIEW' || trip.status === 'COMPLETED') {
    return conflict('งานนี้ปิดไปแล้ว');
  }
  if (trip.status === 'CANCELLED') return conflict('งานนี้ถูกยกเลิกแล้ว');

  const now = new Date();
  const updated = await prisma.vanTrip.update({
    where: { id: trip.id },
    data: {
      status: 'PENDING_REVIEW',
      // ข้ามขั้นรับงาน/เริ่มงานมาเลย — เติมเวลาให้ครบเพื่อให้ไทม์ไลน์อ่านได้
      acceptedAt: trip.acceptedAt ?? now,
      acceptedById: trip.acceptedById ?? session.sub,
      travelStartAt: trip.travelStartAt ?? booking?.pickupAt ?? now,
      driverRemarks: trip.driverRemarks ?? `ปิดงานแทนคนขับพาร์ทไทม์ (${driver.fullName})`,
    },
  });

  await writeAudit({
    session,
    action: 'van.trip.finish_parttime',
    entityType: 'van_trip',
    entityId: String(trip.id),
    after: { customerName: trip.customerName, driver: driver.fullName },
    companyId: trip.companyId,
    request,
  });

  return ok({
    trip: updated,
    message: `ปิดงานของ ${driver.fullName} แล้ว — กรอกค่าแรงที่ตกลงกันในขั้นรีวิวงาน`,
  });
}

/** ช่องที่การรีวิวกำหนด — เก็บก่อน/หลังลงประวัติการแก้ไข */
const REVIEW_FIELDS = [
  'actualDistance',
  'actualTollCost',
  'actualOtHours',
  'actualFuelCost',
  'driverWageUsed',
  'otherCosts',
  'extraCharges',
  'extraChargeTotal',
  'quotedTotal',
  'actualTotalCost',
  'netProfit',
  'reviewNote',
];

function reviewSnapshot(trip) {
  return Object.fromEntries(
    REVIEW_FIELDS.map((key) => {
      const v = trip[key];
      if (v == null) return [key, null];
      if (Array.isArray(v) || typeof v === 'object') return [key, v];
      return [key, typeof v === 'string' ? v : Number(v)];
    })
  );
}

async function review({ session, request, trip, body }) {
  /**
   * แก้รีวิวย้อนหลังของทริปที่ปิดยอดแล้ว
   *
   * เจอจริง: ปิดยอดไปแล้วเพิ่งได้ใบเสร็จทางด่วน/ลูกค้าแจ้งค่า OT ทีหลัง — เดิมแก้ไม่ได้เลย
   * ต้องแก้ในฐานข้อมูลเอง ตัวเลขกำไรของเดือนนั้นจึงผิดค้างไว้
   *
   * ต้องระบุเหตุผลทุกครั้ง และเก็บค่าก่อน/หลังลงประวัติ — ตัวเลขที่ปิดยอดแล้วถูกใช้
   * ในรายงานไปแล้ว ใครแก้ ทำไม เมื่อไร ต้องย้อนดูได้
   * วันปิดงาน (completedAt) ไม่เปลี่ยน ทริปยังอยู่เดือนเดิมในรายงาน
   */
  const editing = trip.status === 'COMPLETED';
  if (!editing && !canTransition(trip.status, 'COMPLETED')) {
    return conflict('ทริปนี้ยังไม่อยู่ในขั้นรอรีวิว');
  }
  const editReason = String(body.editReason ?? '').trim();
  if (editing && editReason.length < 5) {
    return badRequest('กรุณาระบุเหตุผลที่แก้ไขรีวิว (อย่างน้อย 5 ตัวอักษร)');
  }
  const before = reviewSnapshot(trip);

  const otherCosts = (Array.isArray(body.otherCosts) ? body.otherCosts : [])
    .map((item) => ({ label: String(item?.label ?? '').trim(), amount: Number(item?.amount) }))
    .filter((item) => item.label && Number.isFinite(item.amount) && item.amount > 0);

  /**
   * ค่าใช้จ่ายที่เรียกเก็บลูกค้าเพิ่ม (เช่น OT คนขับที่ลูกค้าขอให้รอต่อ)
   *
   * บวกเข้า quotedTotal ซึ่งเป็นยอดที่ทุกรายงานใช้เป็นรายได้ของทริป — ไม่ต้องไล่แก้
   * ทุกที่ที่อ่านรายได้ · ราคาเดิมคืนได้จาก quotedTotal − extraChargeTotal เดิม
   * จึงรีวิวซ้ำได้โดยยอดไม่บวกทบ
   */
  const extraCharges = (Array.isArray(body.extraCharges) ? body.extraCharges : [])
    .map((item) => ({ label: String(item?.label ?? '').trim(), amount: Number(item?.amount) }))
    .filter((item) => item.label && Number.isFinite(item.amount) && item.amount > 0);
  const extraChargeTotal = sumOtherCosts(extraCharges);
  const basePrice = Number(trip.quotedTotal ?? 0) - Number(trip.extraChargeTotal ?? 0);
  const billedTotal = Math.round((basePrice + extraChargeTotal) * 100) / 100;

  const tollCost = Number(body.tollCost);
  const fuelCost = Number(body.fuelCost);
  const otHours = Number(body.otHours);

  const merged = {
    ...trip,
    actualTollCost: Number.isFinite(tollCost) ? tollCost : Number(trip.actualTollCost ?? 0),
    actualOtHours: Number.isFinite(otHours) ? otHours : Number(trip.actualOtHours ?? 0),
    actualDistance: Number(body.distance ?? trip.actualDistance ?? 0),
    quotedTotal: billedTotal,
  };

  /**
   * ค่าแรงคนขับ — พาร์ทไทม์ตกลงกันเป็นงาน ไม่มีอัตรารายวันตายตัว
   *
   * ส่งค่ามาเมื่อไรใช้ค่านั้นแทนสูตร (วัน × ค่าแรงรายวัน) ไม่ส่งมาก็คิดตามสูตรเดิม
   * — คนขับประจำจึงไม่ต้องกรอกอะไรเพิ่ม
   */
  const driverWage = Number(body.driverWage);
  const totals = reviewTotals({
    car: trip.car,
    driverDailyWage: Number(trip.driver?.dailyWage ?? 0),
    customDriverWage: Number.isFinite(driverWage) && driverWage >= 0 ? driverWage : undefined,
    trip: merged,
    otherCosts,
  });

  const now = new Date();
  const updated = await prisma.vanTrip.update({
    where: { id: trip.id },
    data: {
      status: 'COMPLETED',
      // completedAt คือตัวที่รายงานรายเดือนใช้ — ตั้งตอนรีวิวครั้งแรกเท่านั้น
      // การแก้ย้อนหลังต้องไม่ย้ายทริปไปเดือนที่แก้
      ...(editing ? {} : { completedAt: now, reviewedAt: now, reviewedById: session.sub }),
      actualDistance: merged.actualDistance,
      actualTollCost: merged.actualTollCost,
      actualOtHours: merged.actualOtHours,
      // ค่าน้ำมันคิดจากสูตรของรถ แต่ให้แอดมินทับได้ถ้ามีใบเสร็จจริง
      actualFuelCost: Number.isFinite(fuelCost) ? fuelCost : Number(totals.fuelCost ?? 0),
      // แก้ย้อนหลังต้องใช้ราคาน้ำมัน ณ วันปิดยอดเดิม — ราคาวันนี้จะทำให้ต้นทุนเปลี่ยนเองโดยไม่มีใครแก้
      fuelPriceUsed: editing ? (trip.fuelPriceUsed ?? trip.car?.currentFuelPrice ?? null) : (trip.car?.currentFuelPrice ?? null),
      otherCosts,
      actualOtherCost: sumOtherCosts(otherCosts),
      extraCharges,
      extraChargeTotal,
      quotedTotal: billedTotal,
      actualTotalCost: totals.totalCost,
      netProfit: totals.netProfit,
      // เก็บค่าแรงที่ใช้จริง — อัตราในทะเบียนคนขับเปลี่ยนได้ทีหลัง ต้นทุนย้อนหลังต้องอ่านตรง
      driverWageUsed: totals.driverWage ?? null,
      reviewNote: body.reviewNote?.trim() || null,
    },
  });

  const after = reviewSnapshot(updated);
  await writeAudit({
    session,
    action: editing ? 'van.trip.reviewEdit' : 'van.trip.review',
    entityType: 'van_trip',
    entityId: String(trip.id),
    // ครั้งแรกไม่มี "ก่อน" ที่มีความหมาย (ยังเป็นตัวเลขประเมิน) — เก็บเฉพาะตอนแก้
    before: editing ? before : null,
    after: { ...after, ...(editing ? { reason: editReason } : {}) },
    companyId: trip.companyId,
    request,
  });

  return ok({ trip: updated, totals: { ...totals, basePrice, extraChargeTotal, billedTotal } });
}

// -----------------------------------------------------------------------------

/** รับเฉพาะ storage key ที่อยู่ใต้บริษัทของผู้เรียก — ค่านี้มาจากฝั่งหน้าเว็บ */
function keysOf(value, companyId) {
  return (Array.isArray(value) ? value : [])
    .filter((key) => isPhotoKey(key, companyId))
    .slice(0, 12);
}

function intOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}
