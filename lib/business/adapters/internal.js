/**
 * Adapter: ธุรกิจที่เก็บงานในระบบนี้เอง (ตาราง business_jobs)
 *
 * นี่คือ adapter เริ่มต้น — สายธุรกิจใหม่ที่ยังไม่มีระบบของตัวเองใช้ตัวนี้ได้ทันที
 * โดยไม่ต้องเขียนโค้ดเพิ่มและไม่ต้องสร้างตารางใหม่
 */

import { prisma } from '../../db.js';

export default {
  async fetchJobs({ line, from, to, limit = 200 }) {
    const rows = await prisma.businessJob.findMany({
      where: {
        businessLineId: line.id,
        deletedAt: null,
        status: { not: 'cancelled' },
        startAt: { lte: to ?? new Date(Date.now() + 90 * 86_400_000) },
        ...(from ? { OR: [{ endAt: null }, { endAt: { gte: from } }] } : {}),
      },
      orderBy: { startAt: 'asc' },
      take: limit,
    });

    return rows.map((r) => ({
      id: `job-${r.id}`,
      title: r.customerName ? `${r.title} · ${r.customerName}` : r.title,
      subtitle: r.location ?? undefined,
      customerName: r.customerName ?? undefined,
      startAt: r.startAt,
      endAt: r.endAt ?? r.startAt,
      status: r.status,
      amount: r.amount == null ? null : Number(r.amount),
      location: r.location ?? undefined,
      href: line.config?.href ?? undefined,
    }));
  },

  async fetchKpi({ line }) {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const [upcoming, month] = await Promise.all([
      prisma.businessJob.count({
        where: { businessLineId: line.id, deletedAt: null, startAt: { gte: now }, status: { not: 'cancelled' } },
      }),
      prisma.businessJob.aggregate({
        where: {
          businessLineId: line.id,
          deletedAt: null,
          status: { not: 'cancelled' },
          startAt: { gte: monthStart },
        },
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ]);

    return [
      { label: 'งานที่กำลังจะถึง', value: upcoming },
      { label: 'งานเดือนนี้', value: month._count._all },
      { label: 'มูลค่าเดือนนี้', value: Number(month._sum.amount ?? 0), format: 'baht' },
    ];
  },

  async health() {
    // ข้อมูลอยู่ในฐานเดียวกับระบบ ถ้าหน้าเปิดได้แปลว่าเชื่อมต่อได้
    return { ok: true, mode: 'internal' };
  },
};
