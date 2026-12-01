/**
 * Adapter: thenext vip — รถตู้ให้เช่าพร้อมคนขับ
 *
 * ข้อมูลย้ายเข้ามาอยู่ใน cloud db แล้ว จึงอ่านผ่าน lib/van.js (Prisma)
 * ไม่ต้องเชื่อมต่อฐานข้อมูลของระบบเดิมอีก
 */

import { getUpcomingBookings, getVanKpi } from '../../van.js';

export default {
  async fetchJobs({ companyIds, from, to, limit = 200 }) {
    // ดูตามขอบเขตของผู้ดู ไม่ใช่บริษัทที่จดสายธุรกิจไว้ (ดูเหตุผลใน registry.js)
    const bookings = await getUpcomingBookings({
      companyIds,
      from,
      to,
      limit,
    });
    return bookings.map((b) => ({
      id: b.id,
      title: b.title,
      subtitle: b.driverName ? `คนขับ: ${b.driverName}` : (b.carName ?? 'รถตู้ให้เช่า'),
      customerName: b.customerName,
      startAt: b.startAt,
      endAt: b.endAt,
      status: b.status,
      amount: b.amount,
      location: b.location,
      href: '/van',
    }));
  },

  async fetchKpi({ companyIds }) {
    // undefined = เห็นได้ทุกบริษัท (ดูเหตุผลใน registry.js)
    const kpi = await getVanKpi(companyIds);
    return [
      { label: 'จองวันนี้', value: kpi.bookingsToday },
      { label: 'จองล่วงหน้า', value: kpi.upcoming },
      { label: 'ทริปที่ทำอยู่', value: kpi.activeTrips },
      { label: 'รายได้เดือนนี้', value: kpi.monthRevenue, format: 'baht' },
      { label: 'กำไรเดือนนี้', value: kpi.monthProfit, format: 'baht' },
      { label: 'รถในระบบ', value: kpi.fleetSize },
    ];
  },

  /**
   * ข้อมูลอยู่ในฐานเดียวกับระบบแล้ว ถ้าหน้าเปิดได้แปลว่าเชื่อมต่อได้
   *
   * เดิมเรียก pingVan ซึ่งนับทั้งตาราง van_bookings เพื่อพิสูจน์ว่าต่อฐานข้อมูลได้ —
   * สมัยที่ธุรกิจนี้ยังอยู่บน MySQL คนละเครื่องมันมีเหตุผล แต่ตอนนี้อยู่ฐานเดียวกัน
   * ถ้าฐานล่มทั้งหน้าก็เปิดไม่ได้อยู่แล้ว จึงเหลือแค่ count(*) ที่ไม่มีเงื่อนไข
   * และช้าลงเรื่อย ๆ ตามจำนวนงานที่สะสม โดยที่หน้าแรกใช้แค่ ok เท่านั้น
   */
  async health() {
    return { ok: true, mode: 'local' };
  },
};
