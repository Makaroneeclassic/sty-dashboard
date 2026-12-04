import { prisma } from '@/lib/db';
import { getSession } from '@/lib/session';
import { roleLabel } from '@/lib/rbac';
import { PageHeader, Card, StatusBadge } from '@/components/ui';
import { formatDateTh, formatDateTimeTh, formatDays } from '@/lib/thai';
import { decrypt } from '@/lib/crypto';
import { maskToken } from '@/lib/telegram';
import TelegramPanel from './TelegramPanel';
import PasswordPanel from './PasswordPanel';
import CalendarFeedsPanel from '@/components/CalendarFeedsPanel';
import { visibleFeeds, publicFeed } from '@/lib/calendar-feeds';
import { serialise } from '@/lib/json';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ข้อมูลของฉัน' };

export default async function ProfilePage() {
  const session = await getSession();
  const year = new Date().getFullYear();

  const user = await prisma.user.findUnique({
    where: { id: session.sub },
    include: {
      company: { select: { name: true, code: true } },
      employee: {
        include: {
          department: { select: { name: true } },
          leaveBalances: { where: { year }, include: { leaveType: true } },
        },
      },
    },
  });

  const balances = user?.employee?.leaveBalances ?? [];
  const feeds = (await visibleFeeds(session)).map(publicFeed);

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader title="ข้อมูลของฉัน" description="ข้อมูลบัญชีและสิทธิ์การใช้งานในระบบ" />

      <Card title="บัญชีผู้ใช้">
        <dl className="grid gap-4 sm:grid-cols-2 text-sm">
          <Row label="ชื่อ-นามสกุล" value={user?.fullName} />
          <Row label="อีเมล" value={user?.email} />
          <Row label="สิทธิ์" value={<span className="badge badge-brand">{roleLabel(user?.role)}</span>} />
          <Row label="สถานะบัญชี" value={<StatusBadge status={user?.status} />} />
          <Row label="บริษัท" value={`${user?.company?.name} (${user?.company?.code})`} />
          <Row label="ยืนยันตัวตน 2 ชั้น" value={user?.twoFactorEnabled ? 'เปิดใช้งาน' : 'ยังไม่เปิดใช้งาน'} />
          <Row label="เข้าสู่ระบบล่าสุด" value={user?.lastLoginAt ? formatDateTimeTh(user.lastLoginAt) : '-'} />
          <Row label="สร้างบัญชีเมื่อ" value={formatDateTh(user?.createdAt)} />
        </dl>
      </Card>

      <PasswordPanel />

      <TelegramPanel
        initial={{
          connected: Boolean(user?.telegramBotToken && user?.telegramChatId),
          // ค่าเต็มของ token ไม่เคยออกจากเซิร์ฟเวอร์ — ปิดบังตั้งแต่ตรงนี้
          tokenMasked: user?.telegramBotToken ? maskToken(decrypt(user.telegramBotToken)) : null,
          chatId: user?.telegramChatId ?? null,
          linkedAt: user?.telegramLinkedAt ? user.telegramLinkedAt.toISOString() : null,
        }}
      />

      {/* Google Calendar ส่วนตัว — ขึ้นในหน้าปฏิทินรวม เห็นคนเดียว */}
      <CalendarFeedsPanel scope="personal" initialFeeds={serialise(feeds)} />

      {user?.employee ? (
        <Card title="ข้อมูลพนักงาน">
          <dl className="grid gap-4 sm:grid-cols-2 text-sm">
            <Row label="รหัสพนักงาน" value={user.employee.employeeCode} />
            <Row label="ชื่อเล่น" value={user.employee.nickname ?? '-'} />
            <Row label="แผนก" value={user.employee.department?.name ?? '-'} />
            <Row label="ตำแหน่ง" value={user.employee.position ?? '-'} />
            <Row label="ประเภทการจ้าง" value={user.employee.employmentType} />
            <Row label="วันที่เริ่มงาน" value={user.employee.hireDate ? formatDateTh(user.employee.hireDate) : '-'} />
          </dl>
        </Card>
      ) : null}

      {balances.length > 0 ? (
        <Card title={`วันลาคงเหลือ ปี ${year + 543}`} bodyClass="">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>ประเภท</th>
                  <th className="num">โควต้า</th>
                  <th className="num">ใช้ไป</th>
                  <th className="num">คงเหลือ</th>
                </tr>
              </thead>
              <tbody>
                {balances.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <span className="inline-flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full" style={{ background: b.leaveType.colorHex }} />
                        {b.leaveType.nameTh}
                      </span>
                    </td>
                    <td className="num tnum">{formatDays(b.totalQuota)}</td>
                    <td className="num tnum">{formatDays(b.used)}</td>
                    <td className="num tnum font-semibold">{formatDays(b.remaining)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div>
      <dt className="text-xs text-[var(--color-ink-muted)]">{label}</dt>
      <dd className="mt-0.5">{value ?? '-'}</dd>
    </div>
  );
}
