/**
 * GET /api/calendar?year=2026&month=8
 *
 * Feeds the month grid. `month` is 1-indexed in the query string (what a human
 * types) and 0-indexed internally.
 */

import { authorize } from '@/lib/session';
import { getCalendarEvents } from '@/lib/calendar';
import { ok, badRequest, serverError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'calendar.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const now = new Date();
  const year = Number(searchParams.get('year') ?? now.getFullYear());
  const month = Number(searchParams.get('month') ?? now.getMonth() + 1) - 1;

  if (!Number.isInteger(year) || year < 2000 || year > 2100) return badRequest('ปีไม่ถูกต้อง');
  if (!Number.isInteger(month) || month < 0 || month > 11) return badRequest('เดือนไม่ถูกต้อง');

  try {
    const events = await getCalendarEvents(session, { year, month });
    return ok({ year, month: month + 1, events });
  } catch (err) {
    console.error('[api/calendar]', err);
    return serverError();
  }
}
