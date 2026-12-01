/**
 * PATCH  /api/calendar/notes/:id — แก้ไขโน้ตส่วนตัว
 * DELETE /api/calendar/notes/:id — ลบทิ้ง (ลบจริง ไม่ใช่ soft delete)
 *
 * เงื่อนไข `userId` อยู่ในทุก where — คนอื่นแก้หรือลบโน้ตของเราไม่ได้แม้จะรู้ id
 * และผลลัพธ์ที่ได้คือ 404 เหมือนโน้ตไม่มีอยู่ ไม่ใช่ 403 ซึ่งจะเป็นการยืนยันว่ามีอยู่จริง
 *
 * โน้ตส่วนตัวลบแล้วหายเลย ไม่เก็บไว้ตรวจสอบเหมือนเอกสารการเงิน — เป็นบันทึกช่วยจำ
 * ของคนคนเดียว ไม่ใช่หลักฐานทางบัญชี
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { remindAtOf, normaliseTime, validateNote, toCalendarEvent, NOTE_COLORS } from '@/lib/calendar-note';
import { badRequest, noContent, notFound, ok, readJson, routeError } from '@/lib/json';

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'calendar.view');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  try {
    const current = await prisma.calendarNote.findFirst({ where: { id, userId: session.sub } });
    if (!current) return notFound('ไม่พบโน้ตนี้');

    // รวมค่าเดิมกับค่าใหม่ก่อนตรวจ เพราะการแก้ทีละช่องต้องผ่านการตรวจทั้งใบเสมอ
    const merged = {
      noteDate: body?.noteDate ?? current.noteDate.toISOString().slice(0, 10),
      startTime: 'startTime' in (body ?? {}) ? body.startTime : current.startTime,
      title: body?.title ?? current.title,
      detail: 'detail' in (body ?? {}) ? body.detail : current.detail,
      colorHex: body?.colorHex ?? current.colorHex,
      remindTelegram:
        'remindTelegram' in (body ?? {}) ? Boolean(body.remindTelegram) : current.remindTelegram,
      remindMinutes: body?.remindMinutes ?? current.remindMinutes,
    };

    const problem = validateNote(merged);
    if (problem) return badRequest(problem);

    if (merged.remindTelegram) {
      const user = await prisma.user.findUnique({
        where: { id: session.sub },
        select: { telegramBotToken: true, telegramChatId: true },
      });
      if (!user?.telegramBotToken || !user?.telegramChatId) {
        return badRequest('ยังไม่ได้เชื่อมต่อ Telegram — ตั้งค่าได้ที่หน้า ข้อมูลของฉัน');
      }
    }

    const remindAt = remindAtOf(merged);

    const note = await prisma.calendarNote.update({
      where: { id },
      data: {
        noteDate: new Date(`${String(merged.noteDate).slice(0, 10)}T00:00:00.000Z`),
        startTime: normaliseTime(merged.startTime),
        title: String(merged.title).trim(),
        detail: merged.detail ? String(merged.detail).trim() : null,
        colorHex: NOTE_COLORS.includes(merged.colorHex) ? merged.colorHex : NOTE_COLORS[0],
        remindTelegram: merged.remindTelegram,
        remindMinutes: Number(merged.remindMinutes) || 0,
        remindAt,
        // เลื่อนเวลาแล้วต้องเตือนใหม่ได้ — ล้างประวัติการส่งเมื่อเวลาเตือนเปลี่ยนไป
        remindedAt:
          remindAt?.getTime() !== current.remindAt?.getTime() ? null : current.remindedAt,
      },
    });

    return ok({ note, event: toCalendarEvent(note) });
  } catch (err) {
    return routeError('[api/calendar/notes/:id PATCH]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'calendar.view');
  if (response) return response;

  const { id } = await params;
  try {
    const deleted = await prisma.calendarNote.deleteMany({ where: { id, userId: session.sub } });
    if (deleted.count === 0) return notFound('ไม่พบโน้ตนี้');
    return noContent();
  } catch (err) {
    return routeError('[api/calendar/notes/:id DELETE]', err);
  }
}
