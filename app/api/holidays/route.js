/**
 * GET  /api/holidays?year=2026 — the company's holiday calendar
 * POST /api/holidays            — add one (บริหาร/แอดมิน)
 *
 * Holidays are what makes a leave request cost 2 days instead of 4, so this is
 * the table HR must keep current before each year starts.
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, conflict, readJson, serverError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'calendar.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const year = Number(searchParams.get('year')) || new Date().getFullYear();

  try {
    const holidays = await prisma.companyHoliday.findMany({
      where: {
        ...await viewScope(session, 'calendar.view'),
        OR: [{ year }, { year: null }, { isRecurring: true }],
      },
      include: { createdBy: { select: { fullName: true } } },
      orderBy: { holidayDate: 'asc' },
    });
    return ok({ year, holidays });
  } catch (err) {
    console.error('[api/holidays GET]', err);
    return serverError();
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'holiday.manage');
  if (response) return response;

  const body = await readJson(request);
  if (!body?.title?.trim() || !body?.holidayDate) {
    return badRequest('กรุณากรอกชื่อวันหยุดและวันที่');
  }

  const date = new Date(`${body.holidayDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return badRequest('รูปแบบวันที่ไม่ถูกต้อง');

  const companyId = body.companyId && session.role === 'management' ? body.companyId : session.companyId;

  try {
    const duplicate = await prisma.companyHoliday.findFirst({
      where: { companyId, holidayDate: date, title: body.title.trim() },
    });
    if (duplicate) return conflict('มีวันหยุดชื่อนี้ในวันที่นี้อยู่แล้ว');

    const holiday = await prisma.companyHoliday.create({
      data: {
        companyId,
        title: body.title.trim(),
        holidayDate: date,
        isRecurring: Boolean(body.isRecurring),
        year: body.isRecurring ? null : date.getUTCFullYear(),
        isPublic: body.isPublic !== false,
        note: body.note?.trim() || null,
        createdById: session.sub,
      },
    });

    await writeAudit({
      session,
      action: 'holiday.create',
      entityType: 'company_holiday',
      entityId: holiday.id,
      after: { title: holiday.title, holidayDate: holiday.holidayDate },
      companyId,
      request,
    });

    return created({ holiday });
  } catch (err) {
    console.error('[api/holidays POST]', err);
    return serverError();
  }
}
