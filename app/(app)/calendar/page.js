import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { getCalendarEvents, calendarFilters } from '@/lib/calendar';
import MonthCalendar from '@/components/MonthCalendar';
import { PageHeader } from '@/components/ui';
import { serialise } from '@/lib/json';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ปฏิทิน' };

export default async function CalendarPage() {
  const session = await getSession();
  const now = new Date();
  const [events, filters, user] = await Promise.all([
    getCalendarEvents(session, { year: now.getFullYear(), month: now.getMonth() }),
    calendarFilters(session),
    prisma.user.findUnique({
      where: { id: session.sub },
      select: { telegramBotToken: true, telegramChatId: true },
    }),
  ]);

  const telegramReady = Boolean(user?.telegramBotToken && user?.telegramChatId);

  return (
    <div>
      <PageHeader
        title="ปฏิทินรวม"
        description="วันหยุด วันลาของทีม งานประชุม และนัดหมายต่าง ๆ ในมุมมองเดียว"
      />
      <MonthCalendar
        initialEvents={serialise(events)}
        initialYear={now.getFullYear()}
        initialMonth={now.getMonth()}
        filters={serialise(filters)}
        notes
        telegramReady={telegramReady}
      />
      <p className="mt-3 text-xs text-[var(--color-ink-muted)]">
        คลิกที่วันเพื่อดูรายละเอียดทั้งหมดของวันนั้น · คลิกที่ป้ายสีด้านบนเพื่อซ่อน/แสดงแต่ละประเภท ·
        โน้ตส่วนตัวที่เพิ่มไว้เห็นได้เฉพาะคุณคนเดียว
        {telegramReady ? ' และแจ้งเตือนไปยัง Telegram ส่วนตัวได้' : ' — เชื่อมต่อ Telegram ที่หน้า ข้อมูลของฉัน เพื่อเปิดการแจ้งเตือน'}
        {' · ดึงนัดจาก Google Calendar มาแสดงได้ที่หน้า ข้อมูลของฉัน'}
      </p>
    </div>
  );
}
