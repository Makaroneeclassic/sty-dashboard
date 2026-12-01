/**
 * POST /api/cash-advance/reminders — ส่งการเตือนเคลียร์บิล
 *
 * ตั้ง cron ยิงมาวันละครั้ง (เช่น 09:00) หรือกดจากหน้าจอก็ได้ ระบบจะหา
 * รายการที่รับเงินไปแล้วแต่ยังไม่เคลียร์ แล้วส่ง Flex เข้ากลุ่ม LINE
 *
 * สองกลุ่มที่เตือน:
 *   ใกล้ครบกำหนด  เหลือ 1 วันสุดท้าย — เตือนก่อนสาย
 *   เลยกำหนดแล้ว  ทวงซ้ำได้ แต่ไม่เกินวันละครั้ง
 *
 * `remindedAt` กันการส่งซ้ำในวันเดียวกัน — ถ้า cron ยิงซ้ำหรือมีคนกดปุ่มเพิ่ม
 * ก็ไม่ทำให้กลุ่ม LINE ถูกยิงรัวโดยไม่จำเป็น
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope } from '@/lib/session';
import { clearingStatus } from '@/lib/advance';
import { notify } from '@/lib/notify';
import { advanceReminderFlex } from '@/lib/flex';
import { ok, routeError } from '@/lib/json';

/** เตือนล่วงหน้ากี่วันก่อนครบกำหนด */
const WARN_DAYS_BEFORE = 1;

export async function POST(request) {
  const { session, response } = await authorize(request, 'advance.approve');
  if (response) return response;

  const dryRun = new URL(request.url).searchParams.get('dryRun') === '1';

  try {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const candidates = await prisma.cashAdvance.findMany({
      where: {
        ...companyScope(session, 'advance.view'),
        status: 'advance_paid',
        clearingDueAt: { not: null },
      },
      include: {
        requester: { select: { firstName: true, lastName: true, nickname: true } },
      },
      orderBy: { clearingDueAt: 'asc' },
      take: 200,
    });

    const due = [];
    for (const advance of candidates) {
      const clearing = clearingStatus(advance, now);
      if (!clearing) continue;
      if (!clearing.overdue && clearing.days > WARN_DAYS_BEFORE) continue;

      // ส่งไปแล้ววันนี้ก็พอ — ทวงถี่กว่านี้กลายเป็นเสียงรบกวนที่คนเลิกอ่าน
      if (advance.remindedAt && new Date(advance.remindedAt) >= startOfToday) continue;

      due.push({ advance, clearing });
    }

    if (dryRun) {
      return ok({
        dryRun: true,
        wouldSend: due.length,
        items: due.map(({ advance, clearing }) => ({
          requestNo: advance.requestNo,
          amount: Number(advance.requestedAmount),
          clearing,
        })),
      });
    }

    let sent = 0;
    for (const { advance, clearing } of due) {
      const who =
        advance.requester?.nickname ||
        `${advance.requester?.firstName ?? ''} ${advance.requester?.lastName ?? ''}`.trim();

      await notify(
        'advance_reminder',
        advance.companyId,
        advanceReminderFlex({
          employeeName: who,
          requestNo: advance.requestNo,
          amount: Number(advance.requestedAmount),
          clearingDueAt: advance.clearingDueAt,
          overdueDays: clearing.overdue ? clearing.days : 0,
          advanceId: advance.id,
        }),
        { referenceType: 'cash_advance', referenceId: advance.id }
      ).catch(() => {});

      await prisma.cashAdvance.update({ where: { id: advance.id }, data: { remindedAt: now } });
      sent += 1;
    }

    return ok({
      checked: candidates.length,
      sent,
      overdue: due.filter((d) => d.clearing.overdue).length,
      dueSoon: due.filter((d) => !d.clearing.overdue).length,
    });
  } catch (err) {
    return routeError('[api/cash-advance/reminders POST]', err);
  }
}
