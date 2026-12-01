/**
 * Adapter: ฟิล์มดอทคอม (ติดฟิล์มกรองแสงอาคาร)
 *
 * ปฏิทินหน้าแรก = ใบงานติดตั้ง (film_jobs) ตามวันนัด · การ์ดหน้าแรกนับงานติดตั้ง
 * ใบประเมิน และใบเสนอราคาของเดือนนี้
 */

import { prisma } from '../../db.js';

function companyScope(companyIds) {
  if (companyIds == null) return {};
  return { companyId: { in: [].concat(companyIds).filter(Boolean) } };
}

export default {
  async fetchJobs({ companyIds, from, to, limit = 200 }) {
    const rows = await prisma.filmJob.findMany({
      where: {
        ...companyScope(companyIds),
        status: { not: 'cancelled' },
        scheduledAt: { gte: from ?? new Date(Date.now() - 30 * 86_400_000), lte: to ?? new Date(Date.now() + 90 * 86_400_000) },
      },
      orderBy: { scheduledAt: 'asc' },
      take: limit,
    });
    return rows.map((j) => ({
      id: `film-${j.id}`,
      title: `ติดฟิล์ม · ${j.customerName}`,
      subtitle: [j.siteName, `${Number(j.totalSqft).toLocaleString('th-TH')} ตร.ฟ.`].filter(Boolean).join(' · '),
      customerName: j.customerName,
      startAt: j.scheduledAt,
      endAt: j.scheduledEndAt,
      status: j.status,
      amount: Number(j.amount),
      location: j.siteName ?? j.installAddress,
      href: `/film?tab=jobs&job=${j.id}`,
    }));
  },

  async fetchKpi({ companyIds }) {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const [upcoming, estimates, quoted, accepted] = await Promise.all([
      prisma.filmJob.count({ where: { ...companyScope(companyIds), status: { in: ['scheduled', 'in_progress'] } } }),
      prisma.filmEstimate.count({ where: { ...companyScope(companyIds), createdAt: { gte: monthStart } } }),
      prisma.salesDocument.aggregate({
        where: { ...companyScope(companyIds), deletedAt: null, businessLine: 'film', docType: 'quotation', issueDate: { gte: monthStart } },
        _sum: { grandTotal: true },
        _count: { _all: true },
      }),
      prisma.salesDocument.count({
        where: { ...companyScope(companyIds), deletedAt: null, businessLine: 'film', docType: 'quotation', status: { in: ['accepted', 'converted'] }, issueDate: { gte: monthStart } },
      }),
    ]);
    return [
      { label: 'งานติดตั้งรอดำเนินการ', value: upcoming },
      { label: 'ใบประเมินเดือนนี้', value: estimates },
      { label: 'เสนอราคาเดือนนี้', value: Number(quoted._sum.grandTotal ?? 0), format: 'baht', sub: `${quoted._count._all} ใบ · ปิดได้ ${accepted}` },
    ];
  },
};
