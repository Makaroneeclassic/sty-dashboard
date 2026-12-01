/**
 * GET  /api/calendar/notes?year=&month= — โน้ตส่วนตัวของเดือนนั้น
 * POST /api/calendar/notes              — เพิ่มโน้ตใหม่
 *
 * โน้ตเป็นของคนเดียว ทุก query จึงกรองด้วย userId ของ session เสมอ ไม่มี
 * พารามิเตอร์ให้ระบุเจ้าของ — แม้แต่เจ้าของระบบก็อ่านโน้ตของคนอื่นผ่าน API นี้ไม่ได้
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { remindAtOf, normaliseTime, validateNote, toCalendarEvent, NOTE_COLORS } from '@/lib/calendar-note';
import { badRequest, created, ok, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'calendar.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const now = new Date();
  const year = Number(searchParams.get('year')) || now.getUTCFullYear();
  const month = Number(searchParams.get('month')) || now.getUTCMonth() + 1;

  const from = new Date(Date.UTC(year, month - 1, 1));
  const to = new Date(Date.UTC(year, month, 1));

  try {
    const notes = await prisma.calendarNote.findMany({
      where: { userId: session.sub, noteDate: { gte: from, lt: to } },
      orderBy: [{ noteDate: 'asc' }, { startTime: 'asc' }],
      take: 300,
    });

    return ok({ notes, events: notes.map(toCalendarEvent) });
  } catch (err) {
    return routeError('[api/calendar/notes GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'calendar.view');
  if (response) return response;

  const body = await readJson(request);
  const problem = validateNote(body ?? {});
  if (problem) return badRequest(problem);

  try {
    const remindTelegram = Boolean(body.remindTelegram);

    // ติ๊กแจ้งเตือนได้ต่อเมื่อผูกบอทไว้แล้ว — ไม่งั้นผู้ใช้จะติ๊กแล้วรอการเตือน
    // ที่ไม่มีวันมา โดยไม่มีอะไรบอกว่าทำไม
    if (remindTelegram) {
      const user = await prisma.user.findUnique({
        where: { id: session.sub },
        select: { telegramBotToken: true, telegramChatId: true },
      });
      if (!user?.telegramBotToken || !user?.telegramChatId) {
        return badRequest('ยังไม่ได้เชื่อมต่อ Telegram — ตั้งค่าได้ที่หน้า ข้อมูลของฉัน');
      }
    }

    const note = await prisma.calendarNote.create({
      data: {
        companyId: session.companyId,
        userId: session.sub,
        noteDate: new Date(`${String(body.noteDate).slice(0, 10)}T00:00:00.000Z`),
        startTime: normaliseTime(body.startTime),
        title: body.title.trim(),
        detail: body.detail?.trim() || null,
        colorHex: NOTE_COLORS.includes(body.colorHex) ? body.colorHex : NOTE_COLORS[0],
        remindTelegram,
        remindMinutes: Number(body.remindMinutes) || 0,
        remindAt: remindAtOf({ ...body, remindTelegram }),
      },
    });

    return created({ note, event: toCalendarEvent(note) });
  } catch (err) {
    return routeError('[api/calendar/notes POST]', err);
  }
}
