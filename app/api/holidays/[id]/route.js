/**
 * DELETE /api/holidays/:id — remove a holiday (บริหาร/แอดมิน)
 *
 * Deleting is a hard delete: a holiday row carries no history worth keeping,
 * and leaving tombstones behind would complicate the working-day calculation
 * that reads this table on every leave submission.
 */

import { prisma } from '@/lib/db';
import { authorize, crossCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { ok, notFound, forbidden, routeError } from '@/lib/json';

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'holiday.manage');
  if (response) return response;

  const { id } = await params;
  try {
    const holiday = await prisma.companyHoliday.findUnique({ where: { id } });
    if (!holiday) return notFound('ไม่พบวันหยุดนี้');
    if (!crossCompany(session, 'holiday.manage') && holiday.companyId !== session.companyId) {
      return forbidden();
    }

    await prisma.companyHoliday.delete({ where: { id } });
    await writeAudit({
      session,
      action: 'holiday.delete',
      entityType: 'company_holiday',
      entityId: id,
      before: { title: holiday.title, holidayDate: holiday.holidayDate },
      companyId: holiday.companyId,
      request,
    });

    return ok({ success: true });
  } catch (err) {
    return routeError('[api/holidays/:id DELETE]', err);
  }
}
