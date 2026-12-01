/**
 * Adapter: ให้เช่าสถานที่ (Private Party & กองถ่าย)
 *
 * ธุรกิจนี้มีตารางเฉพาะของตัวเอง (venues / venue_bookings) เพราะต้องเก็บ
 * ความจุ อัตราค่าเช่ารายชั่วโมง–รายวัน และเงินมัดจำ ซึ่ง business_jobs
 * ไม่ควรแบกไว้ให้ทุกธุรกิจ — adapter จึงแปลงข้อมูลให้อยู่ในรูปเดียวกัน
 */

import { prisma } from '../../db.js';

/**
 * เงื่อนไขบริษัท — undefined = เห็นได้ทุกบริษัท (ดูเหตุผลใน lib/business/registry.js)
 */
function companyScope(companyIds) {
  if (companyIds == null) return {};
  const list = [].concat(companyIds).filter(Boolean);
  return { companyId: { in: list } };
}

export default {
  async fetchJobs({ companyIds, from, to, limit = 200 }) {
    const rows = await prisma.venueBooking.findMany({
      where: {
        // ตามขอบเขตของผู้ดู ไม่ใช่บริษัทที่จดสายธุรกิจไว้ (ดูเหตุผลใน registry.js)
        ...companyScope(companyIds),
        status: { not: 'cancelled' },
        startAt: { lte: to ?? new Date(Date.now() + 90 * 86_400_000) },
        endAt: { gte: from ?? new Date(Date.now() - 30 * 86_400_000) },
      },
      include: { venue: { select: { name: true } } },
      orderBy: { startAt: 'asc' },
      take: limit,
    });

    return rows.map((b) => ({
      id: `venue-${b.id}`,
      title: `${b.venue?.name ?? 'สถานที่'} · ${b.customerName}`,
      subtitle: b.bookingType === 'filming' ? 'กองถ่าย' : 'Private Party',
      customerName: b.customerName,
      startAt: b.startAt,
      endAt: b.endAt,
      status: b.status,
      amount: b.quotedAmount == null ? null : Number(b.quotedAmount),
      location: b.venue?.name,
      href: '/venue',
    }));
  },

  async fetchKpi({ companyIds }) {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const [upcoming, month, venues] = await Promise.all([
      prisma.venueBooking.count({
        where: { ...companyScope(companyIds), startAt: { gte: now }, status: { not: 'cancelled' } },
      }),
      prisma.venueBooking.aggregate({
        where: { ...companyScope(companyIds), startAt: { gte: monthStart }, status: { not: 'cancelled' } },
        _sum: { quotedAmount: true },
        _count: { _all: true },
      }),
      prisma.venue.count({ where: { ...companyScope(companyIds), isActive: true } }),
    ]);

    return [
      { label: 'จองล่วงหน้า', value: upcoming },
      { label: 'งานเดือนนี้', value: month._count._all },
      { label: 'มูลค่าเดือนนี้', value: Number(month._sum.quotedAmount ?? 0), format: 'baht' },
      { label: 'สถานที่ในระบบ', value: venues },
    ];
  },

  async health() {
    return { ok: true, mode: 'internal' };
  },
};
