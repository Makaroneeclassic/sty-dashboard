import Link from 'next/link';
import { prisma } from '@/lib/db';
import { getSession, companyScope } from '@/lib/session';
import { applyCompanyView } from '@/lib/company-filter';
import { storageMode } from '@/lib/storage';
import { lineEnabled } from '@/lib/line';
import { turnstileStatus } from '@/lib/turnstile';
import { aiConfigured, AI_MODELS } from '@/lib/ai/providers';
import { chatStoreMode, chatStats } from '@/lib/ai/store';
import { pingD1 } from '@/lib/d1';
import { readPublic, recordDeleteEnabled } from '@/lib/settings';
import { serialise } from '@/lib/json';
import { PageHeader, Card, StatusBadge } from '@/components/ui';
import SystemSettingsForm from './SystemSettingsForm';
import RouterSettingsCard from './RouterSettingsCard';
import CalendarFeedsPanel from '@/components/CalendarFeedsPanel';
import { visibleFeeds, publicFeed } from '@/lib/calendar-feeds';
import { routerAdminState } from '@/lib/ai/router';
import ApprovalPolicyCard from './ApprovalPolicyCard';
import DeleteRecordsCard from './DeleteRecordsCard';
import AuditorAccounts from './AuditorAccounts';
import { isDisabledPermission } from '@/lib/rbac';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ตั้งค่าระบบ' };

export default async function SettingsPage() {
  const session = await getSession();
  const canManageSystem = session.role === 'owner' || session.role === 'management';

  const [
    companies,
    departments,
    leaveTypes,
    providers,
    storeMode,
    settings,
    d1Health,
    stats,
    lineReady,
    deleteEnabled,
    routerState,
    calendarFeeds,
  ] = await Promise.all([
      prisma.company.findMany({
        where: session.role === 'management' || session.role === 'owner' ? {} : { id: session.companyId },
        orderBy: { code: 'asc' },
      }),
      /**
       * แผนกและประเภทการลาแคบตามบริษัทที่เลือกบนแถบบนสุด
       *
       * การ์ด "บริษัท" ด้านล่างไม่กรองด้วย — เป็นทะเบียนของนิติบุคคลทั้งหมดที่ดูแลอยู่
       * กรองแล้วจะเหลือบริษัทเดียวแล้วไปแก้ของอีกบริษัทไม่ได้ ซึ่งเป็นงานของหน้านี้
       */
      prisma.department.findMany({
        where: await applyCompanyView(session, 'settings.manage', companyScope(session, 'settings.manage')),
        orderBy: { name: 'asc' },
      }),
      prisma.leaveType.findMany({
        where: await applyCompanyView(session, 'settings.manage', companyScope(session, 'settings.manage')),
        orderBy: { sortOrder: 'asc' },
      }),
      aiConfigured(),
      chatStoreMode(),
      canManageSystem ? readPublic() : Promise.resolve([]),
      canManageSystem ? pingD1() : Promise.resolve(null),
      canManageSystem ? chatStats() : Promise.resolve(null),
      lineEnabled(),
      recordDeleteEnabled(),
      canManageSystem ? routerAdminState() : Promise.resolve(null),
      canManageSystem ? visibleFeeds(session) : Promise.resolve([]),
    ]);

  const turnstile = turnstileStatus();

  const services = [
    {
      name: 'ฐานข้อมูลหลัก',
      value: 'PostgreSQL 18 · DigitalOcean (สิงคโปร์)',
      ok: true,
      note: 'Prisma 7 + driver adapter (pg) · TLS',
    },
    {
      name: 'ประวัติแชท AI',
      value: storeMode === 'd1' ? 'Cloudflare D1' : 'PostgreSQL (สำรอง)',
      ok: storeMode === 'd1',
      note: 'ตั้งค่าได้ที่ด้านล่างของหน้านี้',
    },
    {
      name: 'ที่เก็บไฟล์',
      value: storageMode() === 'r2' ? 'Cloudflare R2' : 'ดิสก์ในเครื่อง (./uploads)',
      ok: storageMode() === 'r2',
      note: storageMode() === 'r2' ? 'Presigned PUT/GET' : 'ตั้งค่า R2_* ใน .env',
    },
    {
      name: 'แจ้งเตือน LINE',
      value: lineReady ? 'พร้อมส่ง Flex Message' : 'ยังไม่ได้ตั้งค่า Channel Token',
      ok: lineReady,
      note: 'ตั้งค่าได้ที่ด้านล่างของหน้านี้',
    },
    {
      name: 'Cloudflare Turnstile',
      // ต้องแยก "ปิดอยู่" ออกจาก "เปิดแต่ตั้งค่าไม่ครบ" — อย่างหลังทำให้ล็อกอินไม่ได้ทั้งระบบ
      value: turnstile.problem
        ? 'ตั้งค่าไม่ครบ — หน้าล็อกอินใช้ไม่ได้'
        : turnstile.enabled
          ? 'เปิดใช้งานบนหน้า Login'
          : 'ปิด (โหมดพัฒนา)',
      ok: turnstile.enabled && turnstile.ready,
      note: turnstile.problem ?? 'TURNSTILE_SECRET_KEY + NEXT_PUBLIC_TURNSTILE_SITE_KEY',
    },
    {
      name: 'AI Assistant',
      value: providers.length ? providers.map((p) => p.label).join(' + ') : 'ยังไม่ได้ตั้งค่า API key',
      ok: providers.length > 0,
      note: `รองรับ ${AI_MODELS.length} โมเดล · ตั้งค่าได้ที่ด้านล่าง`,
    },
  ];

  return (
    <div className="space-y-5 max-w-5xl">
      <PageHeader
        title="ตั้งค่าระบบ"
        description="สถานะบริการภายนอก การเชื่อมต่อที่แก้ได้จากหน้านี้ และข้อมูลตั้งต้นของบริษัท"
      />

      <Card title="สถานะบริการ" bodyClass="">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>บริการ</th>
                <th>สถานะปัจจุบัน</th>
                <th>หมายเหตุ</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {services.map((s) => (
                <tr key={s.name}>
                  <td className="font-medium">{s.name}</td>
                  <td>{s.value}</td>
                  <td className="text-xs text-[var(--color-ink-muted)]">{s.note}</td>
                  <td>
                    <StatusBadge
                      status={s.ok ? 'success' : 'skipped'}
                      label={s.ok ? 'พร้อมใช้งาน' : 'ยังไม่ตั้งค่า'}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ---- บัญชีผู้ตรวจบัญชี (เจ้าของระบบเท่านั้น) ---- */}
      {/* เปิดบัญชีให้คนนอกเห็นเอกสารการเงินทั้งบริษัท — เจ้าของระบบเท่านั้น */}
      <AuditorAccounts canManage={session.role === 'owner'} />

      {/* ---- ปุ่มลบรายการ (เจ้าของระบบเท่านั้น) ----
           ปิดไว้เป็นค่าตั้งต้น เพราะเป็นอำนาจที่กว้างที่สุดในระบบ */}
      {session.role === 'owner' ? (
        <DeleteRecordsCard initialEnabled={deleteEnabled} />
      ) : null}

      {/* ---- สายอนุมัติตามวงเงิน ---- */}
      <ApprovalPolicyCard companyId={session.companyId} />

      {/* ---- การเชื่อมต่อที่แก้ได้จากหน้านี้ ---- */}
      {canManageSystem ? (
        <SystemSettingsForm
          settings={serialise(settings)}
          d1Health={serialise(d1Health)}
          stats={serialise(stats)}
          storeMode={storeMode}
        />
      ) : null}

      {/* ---- 9router (การ์ดของตัวเอง: มีปุ่มทดสอบ เลือกโมเดล และเพดานราย role) ---- */}
      {canManageSystem && routerState ? <RouterSettingsCard initial={serialise(routerState)} /> : null}

      {/* ---- Google Calendar กลางของบริษัท (ทุกคนในบริษัทเห็นในปฏิทินรวม) ---- */}
      {canManageSystem ? (
        <CalendarFeedsPanel scope="company" initialFeeds={serialise(calendarFeeds.map(publicFeed))} />
      ) : null}

      {canManageSystem ? null : (
        <Card>
          <p className="text-sm text-[var(--color-ink-soft)]">
            การตั้งค่าการเชื่อมต่อ (Cloudflare D1, AI, LINE) แก้ได้เฉพาะระดับบริหารขึ้นไป
          </p>
        </Card>
      )}

      {/* ---- ข้อมูลตั้งต้น ---- */}
      <div className="grid gap-5 md:grid-cols-2">
        <Card title={`บริษัท (${companies.length})`} bodyClass="">
          <ul className="divide-y divide-[var(--color-line)]">
            {companies.map((c) => (
              <li key={c.id} className="px-4 py-3 flex items-center gap-3">
                <span className="w-2 h-8 rounded-full shrink-0" style={{ background: c.colorHex }} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium truncate">{c.name}</span>
                  <span className="block text-xs text-[var(--color-ink-muted)]">
                    {c.code} · {c.vatRegistered ? `จด VAT ${Number(c.vatRate)}%` : 'ไม่จด VAT'}
                  </span>
                </span>
                <StatusBadge status={c.isActive ? 'active' : 'suspended'} />
              </li>
            ))}
          </ul>
        </Card>

        <Card title={`แผนก (${departments.length})`} bodyClass="">
          <ul className="divide-y divide-[var(--color-line)]">
            {departments.map((d) => (
              <li key={d.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                <span className="text-sm">{d.name}</span>
                {d.isVideoTeam && !isDisabledPermission('video.view') ? <span className="badge badge-violet">ฝ่ายตัดต่อ</span> : null}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title={`ประเภทการลา (${leaveTypes.length})`} bodyClass="">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>ประเภท</th>
                <th>รหัส</th>
                <th className="num">โควต้าเริ่มต้น</th>
                <th>หักยอด</th>
                <th>ต้องแนบเอกสาร</th>
                <th>สี</th>
              </tr>
            </thead>
            <tbody>
              {leaveTypes.map((t) => (
                <tr key={t.id}>
                  <td className="font-medium">{t.nameTh}</td>
                  <td className="font-mono text-xs text-[var(--color-ink-muted)]">{t.code}</td>
                  <td className="num tnum">{Number(t.defaultQuota)} วัน</td>
                  <td>{t.deductsBalance ? 'หัก' : 'ไม่หัก'}</td>
                  <td>{t.requiresAttachment ? `ตั้งแต่ ${t.attachmentAfterDays ?? 1} วันขึ้นไป` : '-'}</td>
                  <td>
                    <span className="inline-flex items-center gap-2">
                      <span className="w-4 h-4 rounded" style={{ background: t.colorHex }} />
                      <span className="font-mono text-xs">{t.colorHex}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <p className="text-sm text-[var(--color-ink-soft)]">
        ตั้งค่าหัวบริษัทและ VAT ที่{' '}
        <Link href="/settings/company" className="text-[var(--color-brand)]">
          ข้อมูลบริษัท + VAT
        </Link>{' '}
        · ผูกกลุ่ม LINE กับเหตุการณ์ที่{' '}
        <Link href="/settings/notifications" className="text-[var(--color-brand)]">
          แจ้งเตือน LINE
        </Link>{' '}
        · จัดการวันหยุดที่{' '}
        <Link href="/holidays" className="text-[var(--color-brand)]">
          วันหยุดประจำปี
        </Link>
      </p>
    </div>
  );
}
