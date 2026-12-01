import { prisma } from '@/lib/db';
import { getSession, companyScope } from '@/lib/session';
import { applyCompanyView } from '@/lib/company-filter';
import { lineEnabled } from '@/lib/line';
import { telegramEnabled } from '@/lib/notify';
import { EVENT_TYPES } from '@/lib/flex';
import { PageHeader, Card, StatusBadge, EmptyState } from '@/components/ui';
import { formatDateTimeTh } from '@/lib/thai';
import { serialise } from '@/lib/json';
import { readPublic } from '@/lib/settings';
import ConnectionCard from './ConnectionCard';
import ChannelManager from './ChannelManager';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ระบบแจ้งเตือน' };

/**
 * ตั้งค่าการแจ้งเตือนทุกช่องทางในหน้าเดียว
 *
 * โครงหน้าเป็นสามชั้นตามลำดับที่คนตั้งค่าทำจริง:
 *   1. เชื่อมต่อบริการภายนอก (การ์ดเดียว แยกแถบตามช่องทาง)
 *   2. เพิ่มปลายทาง แล้วติ๊กว่าเหตุการณ์ไหนส่งไปที่ไหน (ตารางเดียวรวมทุกช่องทาง)
 *   3. ดูประวัติว่าส่งออกไปแล้วผลเป็นอย่างไร
 */
export default async function NotificationSettingsPage() {
  const session = await getSession();
  const scope = await applyCompanyView(
    session,
    'notification.manage',
    companyScope(session, 'notification.manage')
  );

  const [lineReady, telegramReady, lineSettings, telegramSettings, logs] = await Promise.all([
    lineEnabled(),
    telegramEnabled(),
    // ค่าที่เป็นความลับถูกปิดบังมาแล้วจาก readPublic() — ค่าเต็มไม่เคยออกจากเซิร์ฟเวอร์
    readPublic('line'),
    readPublic('telegram'),
    prisma.notificationLog.findMany({
      where: scope,
      include: {
        lineGroup: { select: { name: true } },
        telegramChat: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
  ]);

  return (
    <div className="space-y-5 max-w-5xl">
      <PageHeader
        title="ระบบแจ้งเตือน"
        description="ผูกเหตุการณ์ในระบบเข้ากับกลุ่ม LINE และห้อง Telegram — เหตุการณ์เดียวส่งพร้อมกันได้ทั้งสองช่องทาง"
      />

      <ConnectionCard
        channels={[
          {
            key: 'line',
            label: 'LINE',
            ready: lineReady,
            settings: serialise(lineSettings),
            readyHint: 'เชื่อมต่อแล้ว — เหตุการณ์ที่ผูกไว้จะถูกส่งเข้ากลุ่ม LINE ที่กำหนด',
            notReadyHint:
              'ยังไม่ได้ตั้ง Channel Access Token — ระบบจะบันทึกการแจ้งเตือนทุกครั้งลงประวัติด้วยสถานะ skipped แทนการส่งจริง ทำให้ทดสอบขั้นตอนงานได้โดยไม่ต้องมี LINE OA',
            footerNote: 'กลุ่มที่ตั้ง token ของตัวเองไว้จะใช้ token ของกลุ่มนั้นแทนค่านี้',
          },
          {
            key: 'telegram',
            label: 'Telegram',
            ready: telegramReady,
            settings: serialise(telegramSettings),
            readyHint: 'เชื่อมต่อแล้ว — เหตุการณ์ที่ผูกไว้จะถูกส่งเข้าห้อง Telegram ที่กำหนด',
            notReadyHint:
              'ยังไม่ได้ตั้งบอทกลาง — สร้างบอทกับ @BotFather ใน Telegram แล้วคัดลอก token มาใส่ที่นี่ ห้องที่ไม่ได้ตั้งบอทของตัวเองจะใช้บอทนี้ส่ง',
            footerNote: 'ห้องที่ตั้งบอทของตัวเองไว้จะใช้บอทของห้องนั้นแทนค่านี้',
          },
        ]}
      />

      <ChannelManager eventTypes={EVENT_TYPES} lineReady={lineReady} telegramReady={telegramReady} />

      <Card title={`ประวัติการส่ง (${logs.length})`} bodyClass="">
        {logs.length === 0 ? (
          <EmptyState icon="BellOff" title="ยังไม่มีการส่งแจ้งเตือน" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>เวลา</th>
                  <th>เหตุการณ์</th>
                  <th>ช่องทาง</th>
                  <th>ปลายทาง</th>
                  <th>สถานะ</th>
                  <th>ข้อความผิดพลาด</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="text-xs whitespace-nowrap text-[var(--color-ink-muted)]">
                      {formatDateTimeTh(l.createdAt)}
                    </td>
                    <td className="text-xs">
                      {EVENT_TYPES.find((e) => e.key === l.eventType)?.labelTh ?? l.eventType}
                    </td>
                    <td className="text-xs">
                      {/* 'none' = ยังไม่ได้ตั้งปลายทางของเหตุการณ์นี้ ไม่ใช่ช่องทางที่ลองส่งจริง */}
                      <span
                        className={`badge ${
                          l.channel === 'telegram'
                            ? 'badge-info'
                            : l.channel === 'none'
                              ? 'badge-neutral'
                              : 'badge-ok'
                        }`}
                      >
                        {l.channel === 'telegram'
                          ? 'Telegram'
                          : l.channel === 'none'
                            ? 'ยังไม่ตั้งปลายทาง'
                            : 'LINE'}
                      </span>
                    </td>
                    <td className="text-xs">{l.telegramChat?.name ?? l.lineGroup?.name ?? '-'}</td>
                    <td>
                      <StatusBadge status={l.status} />
                    </td>
                    <td className="text-xs text-[var(--color-ink-muted)] max-w-64">
                      <span className="block truncate">{l.errorMessage ?? '-'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
