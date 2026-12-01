/**
 * Adapter: หม้อโปรด — ขายอาหารปิ่นโตออนไลน์
 *
 * ข้อมูลย้ายเข้ามาอยู่ใน cloud db แล้ว จึงอ่านผ่าน lib/catering.js (Prisma)
 *
 * วันที่ที่ขึ้นปฏิทินคือ `eventDate` (วันที่ลูกค้าต้องการอาหาร) ไม่ใช่วันที่สั่ง
 * เพราะนั่นคือวันที่ทีมครัวต้องเห็นบนปฏิทิน
 */

import { getOrders, getCateringKpi } from '../../catering.js';

export default {
  async fetchJobs({ companyIds, from, to, limit = 200 }) {
    // ตามขอบเขตของผู้ดู ไม่ใช่บริษัทที่จดสายธุรกิจไว้ (ดูเหตุผลใน registry.js)
    const orders = await getOrders({ companyIds, from, to, limit });

    return orders
      .filter((o) => !o.isTerminal || o.status === 'completed')
      .map((o) => ({
        id: o.id,
        title: o.title,
        subtitle: `${o.orderNumber} · ${o.statusName ?? ''}`.trim(),
        customerName: o.customerName,
        startAt: o.eventDate,
        endAt: o.eventDate,
        status: o.status,
        amount: o.amount,
        location: o.location,
        // สีตามสถานะของระบบเดิม — ทีมครัวคุ้นกับสีชุดนี้อยู่แล้ว
        colorHex: o.colorHex || undefined,
        href: '/catering',
      }));
  },

  async fetchKpi({ companyIds }) {
    const kpi = await getCateringKpi(companyIds);
    return [
      { label: 'งานวันนี้', value: kpi.ordersToday },
      { label: 'งานที่จะถึง', value: kpi.ordersUpcoming },
      { label: 'ออเดอร์ที่ทำอยู่', value: kpi.activeOrders },
      { label: 'รายได้เดือนนี้', value: kpi.revenueMonth, format: 'baht' },
      { label: 'กำไรเดือนนี้', value: kpi.profitMonth, format: 'baht' },
      { label: 'ค้างชำระ', value: kpi.outstanding, format: 'baht' },
    ];
  },

  /**
   * ข้อมูลอยู่ในฐานเดียวกับระบบแล้ว ถ้าหน้าเปิดได้แปลว่าเชื่อมต่อได้
   * (เหตุผลเดียวกับ adapter รถตู้ — pingCatering นับทั้งตารางโดยไม่จำเป็น)
   */
  async health() {
    return { ok: true, mode: 'local' };
  },
};
