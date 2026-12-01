/**
 * ส่งการเตือนโน้ตส่วนตัวที่ถึงเวลาแล้ว
 *
 * เรียกได้จากสองทาง — cron (ทุกคน) และหน้าเว็บของผู้ใช้เอง (เฉพาะโน้ตของตัวเอง)
 * ตรรกะจึงอยู่ที่นี่ที่เดียว ไม่ใช่คัดลอกไว้ในสอง route
 *
 * ที่ให้หน้าเว็บเรียกได้ด้วยเพราะออฟฟิศเล็กที่ยังไม่ได้ตั้ง cron ก็ควรได้ใช้งาน
 * ฟีเจอร์นี้ — เปิดปฏิทินเมื่อไหร่ การเตือนที่ค้างอยู่ก็ถูกส่งตอนนั้น ดีกว่าไม่ส่งเลย
 *
 * โน้ตที่เลยเวลามานานเกิน MAX_LATE_HOURS ถูกข้ามแล้วตีตราว่าส่งแล้ว — การเตือน
 * "ประชุม 9 โมง" ตอนเที่ยงคืนไม่ได้ช่วยอะไร มีแต่จะกวน
 */

import { prisma } from './db';
import { decrypt } from './crypto';
import { noteReminderText, sendMessage } from './telegram';

export const MAX_LATE_HOURS = 6;

/**
 * @param {{userId?: string, dryRun?: boolean, now?: Date}} opts
 *        userId ที่ไม่ระบุ = ส่งของทุกคน (ใช้กับ cron เท่านั้น)
 */
export async function dispatchReminders({ userId, dryRun = false, now = new Date() } = {}) {
  const tooLate = new Date(now.getTime() - MAX_LATE_HOURS * 3_600_000);

  const due = await prisma.calendarNote.findMany({
    where: {
      remindTelegram: true,
      remindedAt: null,
      remindAt: { lte: now },
      ...(userId ? { userId } : {}),
    },
    include: {
      user: { select: { id: true, fullName: true, telegramBotToken: true, telegramChatId: true } },
    },
    orderBy: { remindAt: 'asc' },
    take: 200,
  });

  if (dryRun) {
    return {
      dryRun: true,
      checked: due.length,
      wouldSend: due.filter((n) => n.remindAt >= tooLate).length,
      expired: due.filter((n) => n.remindAt < tooLate).length,
    };
  }

  let sent = 0;
  let failed = 0;
  let expired = 0;
  let unlinked = 0;

  for (const note of due) {
    if (note.remindAt < tooLate) {
      await prisma.calendarNote.update({ where: { id: note.id }, data: { remindedAt: now } });
      expired += 1;
      continue;
    }

    const token = note.user?.telegramBotToken ? decrypt(note.user.telegramBotToken) : null;
    if (!token || !note.user?.telegramChatId) {
      // ผู้ใช้ยกเลิกการเชื่อมต่อหลังตั้งเตือนไว้ — ปิดการเตือนของโน้ตนี้ทิ้ง
      await prisma.calendarNote.update({
        where: { id: note.id },
        data: { remindTelegram: false, remindAt: null },
      });
      unlinked += 1;
      continue;
    }

    const result = await sendMessage({
      token,
      chatId: note.user.telegramChatId,
      text: noteReminderText(note),
    });

    if (result.ok) {
      await prisma.calendarNote.update({ where: { id: note.id }, data: { remindedAt: now } });
      sent += 1;
    } else {
      // ส่งไม่ผ่านแล้วไม่ตีตราว่าส่งแล้ว — รอบหน้าจะลองใหม่จนกว่าจะเลยเวลา
      console.warn('[calendar] ส่งเตือนไม่สำเร็จ', note.id, result.error);
      failed += 1;
    }
  }

  return { checked: due.length, sent, failed, expired, unlinked };
}
