/**
 * GET /api/attendance — ประวัติการเข้างาน
 *
 *   ?month=YYYY-MM   เดือนที่ต้องการ (ค่าเริ่มต้น: เดือนนี้)
 *   ?employeeId=…    ดูของคนอื่น (ต้องมีสิทธิ์กว้างพอ)
 *
 * ขอบเขตมาจาก ownerScope() เหมือนโมดูลอื่น: พนักงานเห็นของตัวเอง แอดมินเห็นทั้ง
 * บริษัท ผู้บริหารเห็นทุกบริษัท
 */

import { prisma } from '@/lib/db';
import { authorize, ownerScope } from '@/lib/session';
import { viewOwnerScope } from '@/lib/company-filter';
import { monthRange, summarise } from '@/lib/attendance';
import { ok, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'attendance.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const { from, to, key } = monthRange(searchParams.get('month'));
  const employeeId = searchParams.get('employeeId');

  try {
    const scope = await viewOwnerScope(session, 'attendance.view');
    const rows = await prisma.attendance.findMany({
      where: {
        ...scope,
        // ระบุตัวคนได้เฉพาะในขอบเขตที่ตัวเองเห็นอยู่แล้ว — scope ทับทีหลังไม่ได้
        ...(employeeId && scope.employeeId == null ? { employeeId } : {}),
        workDate: { gte: from, lt: to },
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, nickname: true, employeeCode: true } },
      },
      orderBy: [{ workDate: 'desc' }, { checkInAt: 'desc' }],
      take: 500,
    });

    return ok({ month: key, rows, summary: summarise(rows) });
  } catch (err) {
    return routeError('[api/attendance GET]', err);
  }
}
