import { prisma } from '@/lib/db';
import { getSession, companyScope } from '@/lib/session';
import { applyCompanyView } from '@/lib/company-filter';
import { PageHeader } from '@/components/ui';
import { serialise } from '@/lib/json';
import HolidayManager from './HolidayManager';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'วันหยุดประจำปี' };

export default async function HolidaysPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  const year = Number(sp?.year) || new Date().getFullYear();

  const holidays = await prisma.companyHoliday.findMany({
    where: {
      ...(await applyCompanyView(session, 'calendar.view', companyScope(session, 'calendar.view'))),
      OR: [{ year }, { year: null }, { isRecurring: true }],
    },
    include: { createdBy: { select: { fullName: true } } },
    orderBy: { holidayDate: 'asc' },
  });

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="วันหยุดประจำปี"
        description="วันหยุดที่ตั้งไว้ที่นี่จะไม่ถูกนับเป็นวันลา และจะแสดงบนปฏิทินหน้าแรกของทุกคนในบริษัท"
      />
      <HolidayManager year={year} initialHolidays={serialise(holidays)} />
    </div>
  );
}
