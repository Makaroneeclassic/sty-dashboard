/**
 * GET /api/purchases/pay-to?supplierId= — บัญชีที่เคยโอนจ่ายผู้จำหน่ายรายนี้ (จากใบรับล่าสุดที่มีค่า)
 * ใช้เติมช่อง "โอนจ่ายเข้าบัญชี" ให้เองตอนรับสินค้า — ผู้จำหน่ายส่วนใหญ่ใช้บัญชีเดิมทุกครั้ง
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { ok, routeError, isUuid } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'receiving.view');
  if (response) return response;
  const supplierId = new URL(request.url).searchParams.get('supplierId');
  if (!isUuid(supplierId ?? '')) return ok({ payToAccount: null });
  try {
    const last = await prisma.purchaseDocument.findFirst({
      where: { companyId: session.companyId, supplierId, payToAccount: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { payToAccount: true },
    });
    return ok({ payToAccount: last?.payToAccount ?? null });
  } catch (err) {
    return routeError('[api/purchases/pay-to]', err);
  }
}
