/**
 * GET /api/sales/confirmed?module=venue|project&q= — ใบเสนอราคาที่ยืนยันแล้ว
 * สำหรับเปิดงานในโมดูลธุรกิจ
 *
 * ปลายทางกลางที่ใช้ร่วมกันได้ทุกโมดูล ต่างกันแค่ "ใบไหนถูกใช้ไปแล้ว" ซึ่งอยู่คนละ
 * ตาราง — รถตู้และหม้อโปรดมีปลายทางของตัวเองอยู่ก่อนแล้วจึงยังใช้ของเดิม
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { listConfirmed } from '@/lib/quotation-source';
import { MODULE_TO_LINE } from '@/lib/business-line';
import { badRequest, ok, routeError } from '@/lib/json';

/** โมดูลที่เปิดงานจากใบเสนอราคาได้ — สิทธิ์และวิธีหา "ใบที่ใช้ไปแล้ว" */
const MODULES = {
  venue: {
    permission: 'venue.view',
    async usedBy(companyId) {
      const rows = await prisma.venueBooking.findMany({
        where: { companyId, salesDocumentId: { not: null } },
        select: { salesDocumentId: true, customerName: true, startAt: true },
      });
      return new Map(rows.map((r) => [r.salesDocumentId, r.customerName]));
    },
  },
  project: {
    permission: 'project.view',
    async usedBy(companyId) {
      const rows = await prisma.marketingProject.findMany({
        where: { companyId, salesDocumentId: { not: null } },
        select: { salesDocumentId: true, code: true },
      });
      return new Map(rows.map((r) => [r.salesDocumentId, r.code]));
    },
  },
};

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const key = searchParams.get('module') ?? '';
  const mod = MODULES[key];
  if (!mod) return badRequest('ไม่รู้จักโมดูลนี้');

  const { session, response } = await authorize(request, mod.permission);
  if (response) return response;

  try {
    // ผูกกับบริษัทของผู้ใช้ ให้ตรงกับที่ฝั่งบันทึกยอมรับ (ดู lib/quotation-source.js)
    const companyId = session.companyId;
    const usedBy = await mod.usedBy(companyId);
    const quotations = await listConfirmed({
      companyId,
      q: searchParams.get('q')?.trim() || undefined,
      usedBy,
      // เห็นเฉพาะใบของสายธุรกิจนี้ (และใบที่ยังไม่ได้ระบุสาย)
      businessLine: MODULE_TO_LINE[key] ?? null,
    });

    return ok({ quotations });
  } catch (err) {
    return routeError('[api/sales/confirmed GET]', err);
  }
}
