/**
 * ธุรกิจรถตู้ให้เช่าพร้อมคนขับ — thenext vip
 *
 * ข้อมูลย้ายเข้ามาอยู่ใน cloud db แล้ว (ตาราง van_*) โมดูลนี้จึงอ่านผ่าน Prisma
 * ตรง ๆ ไม่ต้องเชื่อมต่อฐานข้อมูลของระบบเดิมอีก
 *
 * สูตรต้นทุนคัดลอกจากระบบเดิมทุกตัวแปร เพื่อให้ตัวเลขที่ทีมเคยเห็นไม่เปลี่ยน:
 *   ต้นทุน = ค่าเสื่อม/วัน + ค่าใช้จ่ายอื่น/วัน + ค่าน้ำมัน + ทางด่วน + ค่าแรงคนขับ + OT
 *   กำไร   = ราคาที่เสนอ − ต้นทุนรวม
 */

import { prisma } from './db.js';
// ป้ายชื่อและค่าคงที่อยู่ในไฟล์แยกที่ไม่แตะฐานข้อมูล เพื่อให้ฝั่งเบราว์เซอร์ import ได้
// (import แล้ว export ต่อ ไม่ใช่ `export ... from` เพราะไฟล์นี้ใช้ค่าพวกนี้เองด้วย)
import {
  ACTIVE_BOOKING_STATUSES,
  BOOKING_LABEL,
  BOOKING_STATUSES,
  CONFIRMED_QUOTATION_STATUSES,
  TRIP_LABEL,
} from './van-labels.js';
// สูตรต้นทุนอยู่ใน van-cost.js เพื่อให้ฝั่งเบราว์เซอร์ import ได้โดยไม่ลาก prisma มาด้วย
import { computeTripCost } from './van-cost.js';

export {
  ACTIVE_BOOKING_STATUSES,
  BOOKING_LABEL,
  BOOKING_STATUSES,
  CONFIRMED_QUOTATION_STATUSES,
  TRIP_LABEL,
  computeTripCost,
};

/**
 * ช่องข้อมูลลูกค้าที่แก้ได้ — ใช้ร่วมกันระหว่างตอนเพิ่มและตอนแก้ไข
 * อยู่ที่เดียวเพื่อไม่ให้สองทางรับคนละชุดแล้วมีช่องที่แก้ได้ตอนเพิ่มแต่แก้ทีหลังไม่ได้
 */
export function customerFieldsOf(body = {}) {
  return {
    fullName: body.fullName?.trim() || null,
    phone: body.phone?.trim() || null,
    email: body.email?.trim() || null,
    lineId: body.lineId?.trim() || null,
    contactChannel: body.contactChannel?.trim() || null,
    organisation: body.organisation?.trim() || null,
    taxId: body.taxId?.trim() || null,
    address: body.address?.trim() || null,
    notes: body.notes?.trim() || null,
  };
}

const scope = (companyIds) => {
  if (Array.isArray(companyIds) && companyIds.length) return { companyId: { in: companyIds } };
  if (typeof companyIds === 'string') return { companyId: companyIds };
  return {};
};

// -----------------------------------------------------------------------------
// สรุปตัวเลข
// -----------------------------------------------------------------------------

export async function getVanKpi(companyIds) {
  const where = scope(companyIds);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayEnd = new Date(todayStart.getTime() + 86_400_000);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [bookingsToday, upcoming, activeTrips, month, fleetSize] = await Promise.all([
    prisma.vanBooking.count({
      where: { ...where, pickupAt: { gte: todayStart, lt: todayEnd }, status: { not: 'CANCELLED' } },
    }),
    prisma.vanBooking.count({
      where: { ...where, pickupAt: { gt: now }, status: { in: ['PENDING', 'CONFIRMED'] } },
    }),
    prisma.vanTrip.count({ where: { ...where, status: { notIn: ['COMPLETED', 'CANCELLED'] } } }),
    prisma.vanTrip.aggregate({
      where: { ...where, completedAt: { gte: monthStart } },
      _sum: { quotedTotal: true, netProfit: true },
      _count: { _all: true },
    }),
    prisma.vanCar.count({ where: { ...where, isActive: true } }),
  ]);

  return {
    bookingsToday,
    upcoming,
    activeTrips,
    fleetSize,
    monthTrips: month._count._all,
    monthRevenue: Number(month._sum.quotedTotal ?? 0),
    monthProfit: Number(month._sum.netProfit ?? 0),
  };
}

/** การจองในช่วงวันที่ — ใช้ทั้งบนปฏิทินหน้าแรกและหน้าโมดูล */
export async function getUpcomingBookings({ companyIds, from, to, limit = 100 } = {}) {
  const rows = await prisma.vanBooking.findMany({
    where: {
      ...scope(companyIds),
      status: { not: 'CANCELLED' },
      pickupAt: {
        gte: from ?? new Date(Date.now() - 7 * 86_400_000),
        lte: to ?? new Date(Date.now() + 60 * 86_400_000),
      },
    },
    include: {
      // employmentType — คิวงานใช้ตัดสินว่าจะโชว์ปุ่ม "ปิดงานแทนพาร์ทไทม์" ไหม
      driver: { select: { fullName: true, employmentType: true } },
      car: { select: { carName: true } },
      // เอาแค่ว่ามีสัญญาหรือยัง ไม่ต้องดึงลายเซ็นทั้งก้อนมาทุกแถว
      contract: { select: { id: true, contractType: true, signedAt: true } },
    },
    orderBy: { pickupAt: 'asc' },
    take: limit,
  });

  // สถานะของทริปที่ผูกกับการจอง — หน้าเว็บใช้ตัดสินว่าจะแสดงปุ่ม รับงาน/เริ่มงาน/จบงาน
  // ดึงแยกเพราะ tripId ในระบบเดิมเป็นคอลัมน์ธรรมดา ไม่ได้ประกาศเป็นความสัมพันธ์
  const tripIds = rows.map((r) => r.tripId).filter(Boolean);
  const trips = tripIds.length
    ? await prisma.vanTrip.findMany({
        where: { id: { in: tripIds } },
        // ตัวเลขเงินของทริป — สรุปต้นทุน/กำไรรายเดือนบนปฏิทิน (มีค่าเมื่อรีวิวปิดงานแล้ว)
        select: {
          id: true,
          status: true,
          startMileage: true,
          endMileage: true,
          acceptedAt: true,
          quotedTotal: true,
          actualTotalCost: true,
          netProfit: true,
        },
      })
    : [];
  const tripById = new Map(trips.map((t) => [t.id, t]));

  return rows.map((r) => ({
    id: `van-${r.id}`,
    source: 'van',
    bookingId: r.id,
    tripId: r.tripId ?? null,
    trip: r.tripId ? (tripById.get(r.tripId) ?? null) : null,
    title: `รถตู้: ${r.customerName ?? 'ลูกค้า'}`,
    customerName: r.customerName,
    customerPhone: r.customerPhone,
    startAt: r.pickupAt,
    endAt: r.returnAt,
    status: r.status,
    bookingType: r.bookingType,
    driverName: r.driver?.fullName ?? null,
    driverEmploymentType: r.driver?.employmentType ?? null,
    carName: r.car?.carName ?? null,
    // id ของรถและคนขับ — ฟอร์มแก้ไขรายละเอียดต้องใช้เลือกค่าเดิมใน dropdown
    carId: r.carId,
    driverId: r.driverId,
    passengerCount: r.passengerCount,
    amount: r.estimatedPrice == null ? null : Number(r.estimatedPrice),
    location: r.pickupLocation,
    dropoff: r.dropoffLocation,
    // รายละเอียดที่หน้าต่างของงานต้องใช้ — ส่งมาพร้อมรายการเลยเพราะเป็นข้อมูลของ
    // แถวเดียวกัน การเปิดดูรายละเอียดจึงไม่ต้องยิงเซิร์ฟเวอร์ใหม่ทีละงาน
    pickupMapUrl: r.pickupMapUrl,
    dropoffMapUrl: r.dropoffMapUrl,
    category: r.category,
    notes: r.notes,
    depositAmount: r.depositAmount == null ? null : Number(r.depositAmount),
    paidAmount: r.paidAmount == null ? null : Number(r.paidAmount),
    createdAt: r.createdAt,
    confirmedAt: r.confirmedAt,
    hasContract: Boolean(r.contract),
    contractType: r.contract?.contractType ?? null,
  }));
}

/** รายได้ กำไร และจำนวนทริปต่อเดือน */
export async function getMonthlyTrend(companyIds, months = 6) {
  const since = new Date();
  since.setMonth(since.getMonth() - months, 1);
  since.setHours(0, 0, 0, 0);

  const trips = await prisma.vanTrip.findMany({
    where: { ...scope(companyIds), completedAt: { gte: since } },
    select: { completedAt: true, quotedTotal: true, netProfit: true },
  });

  const byPeriod = new Map();
  for (const t of trips) {
    const d = new Date(t.completedAt);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const acc = byPeriod.get(key) ?? { period: key, trips: 0, revenue: 0, profit: 0 };
    acc.trips += 1;
    acc.revenue += Number(t.quotedTotal ?? 0);
    acc.profit += Number(t.netProfit ?? 0);
    byPeriod.set(key, acc);
  }

  return [...byPeriod.values()].sort((a, b) => a.period.localeCompare(b.period));
}

/** ค่าซ่อมบำรุงรวมต่อเดือน — ประกบกับกำไรเพื่อดูกำไรสุทธิจริง */
export async function getMaintenanceTrend(companyIds, months = 6) {
  const since = new Date();
  since.setMonth(since.getMonth() - months, 1);
  since.setHours(0, 0, 0, 0);

  const rows = await prisma.vanMaintenance.findMany({
    where: { ...scope(companyIds), isCancelled: false, date: { gte: since } },
    select: { date: true, cost: true },
  });

  const byPeriod = new Map();
  for (const m of rows) {
    const d = new Date(m.date);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const acc = byPeriod.get(key) ?? { period: key, jobs: 0, cost: 0 };
    acc.jobs += 1;
    acc.cost += Number(m.cost ?? 0);
    byPeriod.set(key, acc);
  }

  return [...byPeriod.values()].sort((a, b) => a.period.localeCompare(b.period));
}

/**
 * รายได้ กำไร และค่าซ่อมของ "หนึ่งเดือน" แยกเป็นรายวัน
 *
 * ใช้ตอนกดเข้าไปดูรายละเอียดของเดือนหนึ่งจากตารางแนวโน้ม — ตัวเลขรายเดือนบอกได้แค่
 * ว่าเดือนไหนดีหรือแย่ แต่คำถามถัดไปเสมอคือ "แย่เพราะวันไหน" ซึ่งต้องดูรายวัน
 *
 * รวมทั้งทริปและงานซ่อมไว้ในผลลัพธ์ชุดเดียว เรียงตามวัน — วันที่มีแต่ค่าซ่อมโดยไม่มี
 * งานก็ยังปรากฏ เพราะเป็นวันที่เงินออกจริง
 *
 * @param {string} period 'YYYY-MM'
 */
export async function getDailyBreakdown(companyIds, period) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(period ?? ''));
  if (!match) return { period: null, days: [] };

  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const from = new Date(year, monthIndex, 1);
  const to = new Date(year, monthIndex + 1, 1);

  const [trips, maintenance] = await Promise.all([
    prisma.vanTrip.findMany({
      where: { ...scope(companyIds), completedAt: { gte: from, lt: to } },
      select: {
        id: true,
        completedAt: true,
        customerName: true,
        category: true,
        actualDistance: true,
        quotedTotal: true,
        actualTotalCost: true,
        netProfit: true,
        car: { select: { carName: true } },
        driver: { select: { fullName: true } },
      },
      orderBy: { completedAt: 'asc' },
    }),
    prisma.vanMaintenance.findMany({
      where: { ...scope(companyIds), isCancelled: false, date: { gte: from, lt: to } },
      select: { id: true, date: true, description: true, cost: true, car: { select: { carName: true } } },
      orderBy: { date: 'asc' },
    }),
  ]);

  const byDay = new Map();
  const dayOf = (value) => {
    const d = new Date(value);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const bucket = (key) => {
    if (!byDay.has(key)) {
      byDay.set(key, { date: key, trips: [], maintenance: [], revenue: 0, profit: 0, cost: 0, maintenanceCost: 0 });
    }
    return byDay.get(key);
  };

  for (const t of trips) {
    const day = bucket(dayOf(t.completedAt));
    day.trips.push(t);
    day.revenue += Number(t.quotedTotal ?? 0);
    day.profit += Number(t.netProfit ?? 0);
    day.cost += Number(t.actualTotalCost ?? 0);
  }

  for (const m of maintenance) {
    const day = bucket(dayOf(m.date));
    day.maintenance.push(m);
    day.maintenanceCost += Number(m.cost ?? 0);
  }

  return {
    period,
    days: [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

// -----------------------------------------------------------------------------
// รายการหลัก
// -----------------------------------------------------------------------------

export async function getFleet(companyIds) {
  const cars = await prisma.vanCar.findMany({
    where: scope(companyIds),
    orderBy: { id: 'asc' },
    include: {
      _count: { select: { trips: true } },
    },
  });

  const activeByCarr = await prisma.vanBooking.groupBy({
    by: ['carId'],
    where: { ...scope(companyIds), status: { in: ACTIVE_BOOKING_STATUSES } },
    _count: { _all: true },
  });
  const activeMap = new Map(activeByCarr.map((r) => [r.carId, r._count._all]));

  return cars.map((c) => ({ ...c, tripCount: c._count.trips, activeBookings: activeMap.get(c.id) ?? 0 }));
}

export async function getDrivers(companyIds) {
  const drivers = await prisma.vanDriver.findMany({
    where: scope(companyIds),
    orderBy: { fullName: 'asc' },
    // ระบุคอลัมน์เอง ไม่ใช้ค่าเริ่มต้นที่คืนมาทุกช่อง — ตารางนี้มีคอลัมน์ password
    // (bcrypt hash ของแอปคนขับเดิม) ซึ่งเคยถูกส่งไปถึงเบราว์เซอร์พร้อมข้อมูลหน้าจอ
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
      employeeId: true,
      createdAt: true,
    },
  });

  const stats = await prisma.vanTrip.groupBy({
    by: ['driverId'],
    where: { ...scope(companyIds), status: 'COMPLETED' },
    _count: { _all: true },
    _sum: { netProfit: true, actualDistance: true },
    _max: { completedAt: true },
  });
  const byDriver = new Map(stats.map((s) => [s.driverId, s]));

  return drivers
    .map((d) => {
      const s = byDriver.get(d.id);
      return {
        ...d,
        tripCount: s?._count._all ?? 0,
        totalProfit: Number(s?._sum.netProfit ?? 0),
        totalDistance: Number(s?._sum.actualDistance ?? 0),
        lastTripAt: s?._max.completedAt ?? null,
      };
    })
    .sort((a, b) => b.tripCount - a.tripCount);
}

export async function getTrips({ companyIds, limit = 40, status } = {}) {
  const trips = await prisma.vanTrip.findMany({
    where: { ...scope(companyIds), ...(status ? { status } : {}) },
    include: {
      // employmentType — กล่องรีวิวใช้ตัดสินว่าต้องกรอกค่าแรงเองไหม (พาร์ทไทม์)
      driver: { select: { fullName: true, employmentType: true } },
      car: { select: { carName: true } },
    },
    orderBy: [{ completedAt: 'desc' }, { createdAt: 'desc' }],
    take: limit,
  });

  /**
   * ทริปไหนยังไม่ได้ผูกเอกสารอ้างอิง
   *
   * งานที่เปิดแบบ "ข้ามไปก่อน" ไม่มีใบเสนอราคา/ใบแจ้งหนี้ผูกอยู่ — ยอดขายของงาน
   * นั้นจึงไม่เชื่อมกับเอกสารขาย ทำให้ตัวเลขสองฝั่งไม่ตรงกันและตามเก็บเงินยาก
   * หน้าจอเอาไปทำเครื่องหมายให้เห็นชัดว่าต้องกลับมาใส่
   *
   * ลิงก์ผูกกับ "การจอง" ไม่ใช่ทริป (ดู linkDocumentsToJob) จึงเทียบด้วย bookingId
   */
  const bookingIds = trips.map((t) => t.bookingId).filter(Boolean).map(String);
  const linked = bookingIds.length
    ? new Set(
        (
          await prisma.salesDocumentJobLink.findMany({
            where: { jobType: 'van_booking', jobId: { in: bookingIds } },
            select: { jobId: true },
          })
        ).map((l) => l.jobId)
      )
    : new Set();

  return trips.map((t) => ({
    ...t,
    hasDocument: t.bookingId ? linked.has(String(t.bookingId)) : false,
  }));
}

export async function getMaintenance({ companyIds, limit = 30 } = {}) {
  return prisma.vanMaintenance.findMany({
    where: { ...scope(companyIds), isCancelled: false },
    include: {
      driver: { select: { fullName: true } },
      car: { select: { carName: true } },
    },
    orderBy: { date: 'desc' },
    take: limit,
  });
}

export async function getCustomers({ companyIds, limit = 20 } = {}) {
  const customers = await prisma.vanCustomer.findMany({
    where: scope(companyIds),
    orderBy: { createdAt: 'desc' },
    take: 200,
  });

  const stats = await prisma.vanBooking.groupBy({
    by: ['customerId'],
    where: { ...scope(companyIds), status: { not: 'CANCELLED' } },
    _count: { _all: true },
    _sum: { estimatedPrice: true },
    _max: { pickupAt: true },
  });
  const byCustomer = new Map(stats.map((s) => [s.customerId, s]));

  return customers
    .map((c) => {
      const s = byCustomer.get(c.id);
      return {
        ...c,
        bookingCount: s?._count._all ?? 0,
        totalValue: Number(s?._sum.estimatedPrice ?? 0),
        lastBookingAt: s?._max.pickupAt ?? null,
      };
    })
    .sort((a, b) => b.bookingCount - a.bookingCount || b.totalValue - a.totalValue)
    .slice(0, limit);
}

export async function getBookingSummary(companyIds) {
  const rows = await prisma.vanBooking.groupBy({
    by: ['status'],
    where: scope(companyIds),
    _count: { _all: true },
    _sum: { estimatedPrice: true },
  });

  // เรียงตามลำดับของ workflow ไม่ใช่ตามตัวอักษร
  return BOOKING_STATUSES.map((status) => {
    const row = rows.find((r) => r.status === status);
    return { status, count: row?._count._all ?? 0, value: Number(row?._sum.estimatedPrice ?? 0) };
  });
}

// -----------------------------------------------------------------------------
// ตรรกะธุรกิจที่ยกมาจากระบบเดิม
// -----------------------------------------------------------------------------

/**
 * ตรวจการจองชนกัน — รถหรือคนขับคันเดียวถูกจองซ้อนช่วงเวลาหรือไม่
 * ระบบเดิมเช็คเรื่องนี้ก่อนบันทึกทุกครั้ง เพราะเป็นข้อผิดพลาดที่แพงที่สุด
 */
export async function findBookingConflicts({ companyId, carId, driverId, pickupAt, returnAt, excludeId }) {
  const overlap = {
    companyId,
    status: { in: ACTIVE_BOOKING_STATUSES },
    pickupAt: { lt: new Date(returnAt) },
    returnAt: { gt: new Date(pickupAt) },
    ...(excludeId ? { id: { not: excludeId } } : {}),
  };

  const [carConflicts, driverConflicts] = await Promise.all([
    carId
      ? prisma.vanBooking.findMany({
          where: { ...overlap, carId },
          select: { id: true, customerName: true, pickupAt: true, returnAt: true, status: true },
        })
      : [],
    driverId
      ? prisma.vanBooking.findMany({
          where: { ...overlap, driverId },
          select: { id: true, customerName: true, pickupAt: true, returnAt: true, status: true },
        })
      : [],
  ]);

  return [
    ...carConflicts.map((c) => ({ ...c, conflictType: 'CAR' })),
    ...driverConflicts.map((c) => ({ ...c, conflictType: 'DRIVER' })),
  ];
}

/** ตรวจสุขภาพ — ตอนนี้ข้อมูลอยู่ในฐานเดียวกับระบบ จึงเช็คแค่ว่ามีข้อมูลไหม */
/**
 * หมายเหตุ: หน้าแรกไม่ได้เรียกตัวนี้แล้ว — ข้อมูลย้ายมาอยู่ฐานเดียวกับระบบ
 * การนับทั้งตารางเพื่อพิสูจน์ว่าต่อได้จึงไม่คุ้ม (ดู lib/business/adapters/van.js)
 * เก็บไว้สำหรับหน้าตรวจสถานะระบบที่อยากได้ทั้ง latency และจำนวนแถวจริง ๆ
 */
export async function pingVan(companyIds) {
  const started = Date.now();
  try {
    const count = await prisma.vanBooking.count({ where: scope(companyIds) });
    return { ok: true, mode: 'local', latencyMs: Date.now() - started, recordCount: count };
  } catch (err) {
    return { ok: false, mode: 'local', latencyMs: Date.now() - started, error: err?.message };
  }
}
