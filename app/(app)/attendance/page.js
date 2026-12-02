import { prisma } from '@/lib/db';
import { getSession, ownerScope } from '@/lib/session';
import { applyCompanyView } from '@/lib/company-filter';
import { can, scopeOf, isDisabledPermission } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { canDeleteRecords } from '@/lib/record-delete';
import { monthRange, summarise, formatMinutes, findOpenShift } from '@/lib/attendance';
import { PageHeader, Stat } from '@/components/ui';
import ExportButton from '@/components/ExportButton';
import CheckInPanel from './CheckInPanel';
import AttendanceHistory from './AttendanceHistory';
import DeviceImport from './DeviceImport';

/** YYYY-MM-DD สำหรับส่งเป็นช่วงวันที่ให้ปุ่มดาวน์โหลด */
const toISO = (d) => new Date(d).toISOString().slice(0, 10);

export const dynamic = 'force-dynamic';

/** ลงเวลาผ่านเว็บถูกปิดไว้ใน lib/rbac.js (ร้านใช้เครื่องสแกนนิ้ว) */
const webCheckIn = !isDisabledPermission('attendance.checkIn');
export const metadata = { title: 'เวลาเข้างาน' };

/**
 * หน้าลงเวลาเข้างาน
 *
 * ปุ่มเช็คอินอยู่บนสุดเสมอ — คนเปิดหน้านี้ตอนเช้ามีเจตนาเดียวคือกดเช็คอิน
 * ประวัติอยู่ล่างลงมาเพราะเป็นเรื่องที่ดูเดือนละครั้ง ไม่ใช่ทุกเช้า
 */
export default async function AttendancePage({ searchParams }) {
  const session = await getSession();
  const params = await searchParams;
  const { from, to, key } = monthRange(params?.month);

  const scope = await applyCompanyView(
    session,
    'attendance.view',
    ownerScope(session, 'attendance.view')
  );
  const wide = scopeOf(session, 'attendance.view') !== 'self';

  /**
   * ปุ่มลบรายการลงเวลา — เจ้าของระบบเท่านั้น และต้องเปิดสวิตช์ลบรายการไว้
   *
   * การลงเวลาเป็นหลักฐานว่าใครมาทำงานวันไหน ซึ่งผูกกับเงินเดือนและ OT — ให้คนทั่วไป
   * ลบได้เท่ากับเปิดช่องให้แก้ประวัติตัวเอง (ลบแบบกู้คืนได้และบันทึกไว้ในบันทึกการใช้งาน)
   */
  const canDelete = await canDeleteRecords(session);

  const [todayRow, rows, me] = await Promise.all([
    session.employeeId
      ? prisma.attendance.findUnique({
          where: {
            employeeId_workDate: {
              employeeId: session.employeeId,
              workDate: new Date(`${todayKey()}T00:00:00.000Z`),
            },
          },
        })
      : null,
    prisma.attendance.findMany({
      where: { ...scope, workDate: { gte: from, lt: to } },
      include: {
        employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
      },
      orderBy: [{ workDate: 'desc' }, { checkInAt: 'desc' }],
      take: 500,
    }),
    session.employeeId
      ? prisma.employee.findUnique({ where: { id: session.employeeId }, select: { attendanceExempt: true } })
      : null,
  ]);

  const summary = summarise(rows);
  const monthLabel = new Date(from).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });

  // กะเมื่อวานที่ยังไม่ได้ลงเวลาออก (ทำงานข้ามเที่ยงคืน) — แผงเช็คอินจะถามว่าออกงานหรือเข้างานวันใหม่
  const openShift = session.employeeId && !todayRow ? await findOpenShift(prisma, session.employeeId) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="เวลาเข้างาน"
        description={webCheckIn ? 'กดเช็คอินเมื่อถึงที่ทำงาน ระบบจะบันทึกเวลาพร้อมตำแหน่งที่ตั้ง' : 'เวลาเข้า–ออกงานจากเครื่องสแกนนิ้ว · สาย · ชั่วโมงทำงาน'}
        actions={<ExportButton type="attendance" params={{ from: toISO(from), to: toISO(new Date(to.getTime() - 1)) }} />}
      />

      {webCheckIn && me?.attendanceExempt ? (
        <p className="rounded-lg bg-[var(--color-surface-muted)] px-4 py-3 text-sm">
          บัญชีนี้ถูกตั้งไว้ว่า <strong>ไม่ต้องกดลงเวลาเข้างาน</strong> — จะลงเวลาเองด้านล่างก็ได้ถ้าต้องการ
        </p>
      ) : null}

{webCheckIn ? (
            <CheckInPanel
        today={serialise(todayRow)}
        openShift={serialise(openShift)}
        canCheckIn={can(session, 'attendance.checkIn') && Boolean(session.employeeId)}
        blockedReason={
          session.employeeId
            ? 'บัญชีนี้ไม่มีสิทธิ์ลงเวลาเข้างาน'
            : 'บัญชีนี้ยังไม่ได้ผูกกับข้อมูลพนักงาน — ติดต่อฝ่ายบุคคลเพื่อผูกบัญชีก่อนลงเวลา'
        }
      />
      ) : (
        <p className="rounded-lg bg-[var(--color-surface-muted)] px-4 py-3 text-sm">
          ลงเวลาเข้า–ออกงานด้วย<strong>เครื่องสแกนนิ้ว</strong>ที่ร้าน — ฝ่ายบุคคลนำเข้าข้อมูลจากเครื่องเป็นระยะ เวลาของคุณจะแสดงด้านล่างหลังนำเข้า
        </p>
      )}

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
        <Stat label={`วันที่มาทำงาน (${monthLabel})`} value={summary.days} icon="CalendarCheck" />
        <Stat label="ตรงเวลา" value={summary.onTime} icon="CircleCheckBig" tone="ok" />
        <Stat label="สาย" value={summary.late} icon="Clock" tone={summary.late > 0 ? 'warn' : undefined} />
        <Stat label="รวมเวลาสาย" value={`${summary.lateMinutes} นาที`} icon="Timer" />
        <Stat
          label="ชั่วโมงทำงานรวม"
          value={`${formatMinutes(summary.workedMinutes)} ชม.`}
          sub={summary.openDays > 0 ? `${summary.openDays} วันยังไม่ได้ลงเวลาออก` : undefined}
          icon="Hourglass"
          tone={summary.openDays > 0 ? 'warn' : undefined}
        />
      </div>

      {/* ร้าน STY ลงเวลาด้วยเครื่องสแกนนิ้ว ZKTeco LX50 — ฝ่ายบุคคลนำไฟล์จากเครื่องเข้ามาที่นี่ */}
      {can(session, 'attendance.manage') ? <DeviceImport /> : null}

      <AttendanceHistory
        rows={serialise(rows)}
        wide={wide}
        monthKey={key}
        monthLabel={monthLabel}
        canDelete={canDelete}
      />

      <p className="text-xs text-[var(--color-ink-muted)]">
        ชั่วโมงทำงานคิดจาก เวลาออก − เวลาเข้า − เวลาพักที่ตั้งไว้ในโปรไฟล์บริษัท
        และไหลเข้าสลิปเงินเดือนของรอบนั้นโดยอัตโนมัติ
      </p>
    </div>
  );
}

/** วันนี้ตามเวลาไทย — ตรงกับที่ฝั่ง API ใช้ตัดสินว่าเป็นวันไหน */
function todayKey() {
  const shifted = new Date(Date.now() + 7 * 60 * 60_000);
  return shifted.toISOString().slice(0, 10);
}
