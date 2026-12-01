import { getSession } from '@/lib/session';
import { can, scopeOf } from '@/lib/rbac';
import { viewingCompanyId } from '@/lib/company-filter';
import { canDeleteRecords } from '@/lib/record-delete';
import { serialise } from '@/lib/json';
import {
  getVanKpi,
  getFleet,
  getDrivers,
  getTrips,
  getMaintenance,
  getCustomers,
  getBookingSummary,
  getUpcomingBookings,
  getMonthlyTrend,
  getMaintenanceTrend,
  BOOKING_LABEL,
} from '@/lib/van';
import { PageHeader, Card, Stat, EmptyState } from '@/components/ui';
import { formatBaht } from '@/lib/thai';
import ExportButton from '@/components/ExportButton';
import VanWorkspace from './VanWorkspace';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'รถตู้ (thenext vip)' };

/**
 * โมดูลรถตู้ — ข้อมูลอยู่ใน cloud db เดียวกับระบบหลังบ้านแล้ว
 *
 * หน้านี้ทำหน้าที่ดึงข้อมูลอย่างเดียว ส่วนการแสดงผลอยู่ใน VanWorkspace ซึ่งเป็น
 * client component เพราะผู้ใช้ต้องกดสลับเรื่องที่ดูและเปิดปฏิทินไป–มาได้ทันที
 *
 * ปฏิทินใช้การจองย้อนหลัง 3 เดือนถึงล่วงหน้า 6 เดือน — กว้างพอให้เลื่อนดูได้
 * โดยไม่ต้องยิงเซิร์ฟเวอร์ใหม่ทุกครั้งที่เปลี่ยนเดือน
 */
export default async function VanPage() {
  const session = await getSession();
  /**
   * ขอบเขตบริษัทของทั้งหน้า — บริษัทที่เลือกบนแถบบนสุดชนะ scope
   *
   * ทริปรถตู้เป็นกรณีที่ต้องแยกบริษัทให้ได้จริง: งานของสายธุรกิจเดียวถูกเปิดในนาม
   * หลายนิติบุคคล (ทริปอยู่กับบริษัทที่ออกใบให้ลูกค้า ไม่ใช่บริษัทที่จดสายธุรกิจไว้)
   * ยอดรวมจึงเอาไปยื่นภาษีของบริษัทใดบริษัทหนึ่งตรง ๆ ไม่ได้
   */
  const viewingId = await viewingCompanyId(session, 'van.view');
  const companyIds =
    viewingId ?? (scopeOf(session, 'van.view') === 'all' ? undefined : session.companyId);

  /**
   * คนขับได้สิทธิ์ van.jobs อย่างเดียว — เห็นเฉพาะคิวงานของตัวเอง ไม่เห็นตัวเลขเงิน
   *
   * กันตั้งแต่ฝั่งเซิร์ฟเวอร์ ไม่ใช่แค่ซ่อนด้วย CSS: ตัวเลขรายได้ กำไร ต้นทุนทริป
   * และแนวโน้มไม่ถูกส่งลงไปที่เบราว์เซอร์เลยเมื่อไม่มีสิทธิ์ดู
   */
  const canDelete = await canDeleteRecords(session);
  const canSeeRevenue = can(session, 'van.revenue');
  const canSeeAll = can(session, 'van.view');

  const day = 86_400_000;
  const [kpi, fleet, drivers, trips, maintenance, customers, bookingSummary, bookings, trend, maintTrend] =
    await Promise.all([
      getVanKpi(companyIds).catch(() => null),
      getFleet(companyIds).catch(() => []),
      getDrivers(companyIds).catch(() => []),
      // ดึงมาเยอะพอให้ค้นหาและแบ่งหน้าฝั่งเบราว์เซอร์ได้ — ธุรกิจนี้มีทริปหลักร้อย
      // ไม่คุ้มที่จะยิงเซิร์ฟเวอร์ใหม่ทุกครั้งที่พิมพ์คำค้นหรือเปลี่ยนหน้า
      getTrips({ companyIds, limit: 500 }).catch(() => []),
      // ดึงมาเยอะแล้วแบ่งหน้าฝั่งเบราว์เซอร์ — เหตุผลเดียวกับรายการทริป
      getMaintenance({ companyIds, limit: 300 }).catch(() => []),
      // รายชื่อเต็ม ไม่ใช่แค่ลูกค้าประจำ — หน้านี้ใช้จัดการข้อมูลลูกค้าด้วย ไม่ใช่ดูสถิติอย่างเดียว
      getCustomers({ companyIds, limit: 200 }).catch(() => []),
      getBookingSummary(companyIds).catch(() => []),
      getUpcomingBookings({
        companyIds,
        from: new Date(Date.now() - 90 * day),
        to: new Date(Date.now() + 180 * day),
        limit: 400,
      }).catch(() => []),
      getMonthlyTrend(companyIds, 6).catch(() => []),
      getMaintenanceTrend(companyIds, 6).catch(() => []),
    ]);

  if ((kpi?.fleetSize ?? 0) === 0 && fleet.length === 0 && trips.length === 0) {
    return (
      <div>
        <PageHeader
          title="รถตู้ให้เช่าพร้อมคนขับ (thenext vip)"
          description="ข้อมูลอยู่ใน cloud db เดียวกับระบบหลังบ้าน"
        />
        <Card>
          <EmptyState
            icon="BusFront"
            title="ยังไม่มีข้อมูลรถตู้ในระบบ"
            description="นำเข้าข้อมูลจากฐานข้อมูลเดิมด้วยคำสั่ง  npm run import:van"
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="รถตู้ให้เช่าพร้อมคนขับ (thenext vip)"
        // คำอธิบายบอกเฉพาะสิ่งที่คนคนนี้เปิดดูได้จริง — เขียนรวมทุกอย่างไว้แล้ว
        // คนขับที่เห็นแค่คิวงานจะงงว่าต้นทุน–กำไรที่พูดถึงอยู่ตรงไหน
        description={
          canSeeAll
            ? 'จอง · ทริปพร้อมต้นทุน–กำไร · คนขับ · ลูกค้า · ซ่อมบำรุง'
            : 'คิวงานของคุณ — กดรับงาน เซ็นสัญญากับลูกค้า เริ่มงาน และปิดงาน'
        }
        actions={canSeeAll ? <ExportButton type="van-trips" label="ดาวน์โหลดทริป (Excel)" /> : null}
      />

      <div className={`grid gap-3 grid-cols-2 ${canSeeRevenue ? 'lg:grid-cols-6' : 'lg:grid-cols-4'}`}>
        <Stat label="จองวันนี้" value={kpi?.bookingsToday ?? 0} icon="CalendarCheck" tone="brand" />
        <Stat label="จองล่วงหน้า" value={kpi?.upcoming ?? 0} icon="CalendarClock" tone="info" />
        <Stat label="ทริปที่ทำอยู่" value={kpi?.activeTrips ?? 0} icon="Route" tone="warn" />
        <Stat label="รถในระบบ" value={kpi?.fleetSize ?? 0} icon="BusFront" tone="violet" />
        {canSeeRevenue ? (
          <>
            <Stat label="รายได้เดือนนี้" value={formatBaht(kpi?.monthRevenue ?? 0, { decimals: 0 })} icon="TrendingUp" tone="ok" />
            <Stat label="กำไรเดือนนี้" value={formatBaht(kpi?.monthProfit ?? 0, { decimals: 0 })} icon="Coins" tone="ok" />
          </>
        ) : null}
      </div>

      {canSeeAll ? (
        <Card title="สถานะการจองทั้งหมด">
          <div className="grid gap-2 grid-cols-2 sm:grid-cols-5">
            {bookingSummary.map((s) => (
              <div key={s.status} className="rounded-lg bg-[var(--color-surface-muted)] px-3 py-2.5">
                <p className="text-[0.6875rem] text-[var(--color-ink-muted)]">{BOOKING_LABEL[s.status] ?? s.status}</p>
                <p className="text-lg font-bold tnum">{s.count}</p>
                {canSeeRevenue ? (
                  <p className="text-xs text-[var(--color-ink-muted)] tnum">{formatBaht(s.value, { decimals: 0 })}</p>
                ) : null}
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      <VanWorkspace
        fleet={serialise(canSeeAll ? fleet : [])}
        drivers={serialise(canSeeAll ? drivers : [])}
        trips={serialise(canSeeAll ? trips : [])}
        maintenance={serialise(canSeeAll ? maintenance : [])}
        customers={serialise(canSeeAll ? customers : [])}
        upcoming={serialise(bookings)}
        trend={serialise(canSeeRevenue ? trend : [])}
        maintTrend={serialise(canSeeRevenue ? maintTrend : [])}
        canManage={can(session, 'van.manage')}
        canHandleJobs={can(session, 'van.jobs')}
        canSeeRevenue={canSeeRevenue}
        canSeeAll={canSeeAll}
        canDelete={canDelete}
      />
    </div>
  );
}
