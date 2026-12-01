import { prisma } from '@/lib/db';
import { getSession, companyScope } from '@/lib/session';
import { applyCompanyView } from '@/lib/company-filter';
import { can } from '@/lib/rbac';
import { serialise } from '@/lib/json';
import { BOOKING_TYPE_LABEL } from '@/lib/venue';
import { PageHeader, Card, StatusBadge, EmptyState } from '@/components/ui';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import { canDeleteRecords } from '@/lib/record-delete';
import { formatBaht, formatDateTimeTh } from '@/lib/thai';
import BookingForm from './BookingForm';
import VenueCreate from './VenueCreate';
import VenueActions from './VenueActions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'สถานที่ให้เช่า' };

export default async function VenuePage() {
  const session = await getSession();
  const canDelete = await canDeleteRecords(session);
  const scope = await applyCompanyView(session, 'venue.view', companyScope(session, 'venue.view'));
  const canManage = can(session, 'venue.manage');

  const [venues, bookings] = await Promise.all([
    prisma.venue.findMany({ where: { ...scope, isActive: true }, orderBy: { name: 'asc' } }),
    prisma.venueBooking.findMany({
      where: scope,
      include: { venue: { select: { name: true } } },
      orderBy: { startAt: 'desc' },
      take: 50,
    }),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="สถานที่ให้เช่า"
        description="Private Party และกองถ่าย — การจองจะแสดงบนปฏิทินหน้าแรกโดยอัตโนมัติ"
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <VenueCreate />
              <BookingForm venues={serialise(venues)} />
            </div>
          ) : null
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {venues.length === 0 ? (
          <Card>
            <EmptyState icon="Building2" title="ยังไม่มีสถานที่ในระบบ" />
          </Card>
        ) : (
          venues.map((v) => (
            <Card
              key={v.id}
              title={v.name}
              action={canManage ? <VenueActions venue={serialise(v)} /> : null}
            >
              <p className="text-sm text-[var(--color-ink-soft)] mb-3">{v.description ?? '-'}</p>
              <dl className="grid grid-cols-3 gap-2 text-sm">
                <div>
                  <dt className="text-xs text-[var(--color-ink-muted)]">ความจุ</dt>
                  <dd className="tnum">{v.capacity ?? '-'} คน</dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--color-ink-muted)]">รายชั่วโมง</dt>
                  <dd className="tnum">{v.hourlyRate ? formatBaht(v.hourlyRate, { decimals: 0 }) : '-'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--color-ink-muted)]">รายวัน</dt>
                  <dd className="tnum">{v.dailyRate ? formatBaht(v.dailyRate, { decimals: 0 }) : '-'}</dd>
                </div>
              </dl>
            </Card>
          ))
        )}
      </div>

      <Card title={`การจองล่าสุด (${bookings.length})`} bodyClass="">
        {bookings.length === 0 ? (
          <EmptyState icon="CalendarClock" title="ยังไม่มีการจอง" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>สถานที่</th>
                  <th>ลูกค้า</th>
                  <th>ประเภท</th>
                  <th>ช่วงเวลา</th>
                  <th className="num">แขก</th>
                  <th className="num">มูลค่า</th>
                  <th>สถานะ</th>
                  {canDelete ? <th style={{ width: '2.5rem' }} /> : null}
                </tr>
              </thead>
              <tbody>
                {bookings.map((b) => (
                  <tr key={b.id}>
                    <td className="font-medium">{b.venue?.name}</td>
                    <td>
                      <span className="block">{b.customerName}</span>
                      <span className="block text-xs text-[var(--color-ink-muted)]">{b.customerPhone ?? '-'}</span>
                    </td>
                    <td>
                      <span className="badge badge-neutral">
                        {BOOKING_TYPE_LABEL[b.bookingType] ?? b.bookingType}
                      </span>
                    </td>
                    <td className="text-xs whitespace-nowrap">
                      {formatDateTimeTh(b.startAt)}
                      <span className="block text-[var(--color-ink-muted)]">ถึง {formatDateTimeTh(b.endAt)}</span>
                    </td>
                    <td className="num tnum">{b.guestCount ?? '-'}</td>
                    <td className="num tnum">{b.quotedAmount ? formatBaht(b.quotedAmount, { decimals: 0 }) : '-'}</td>
                    <td>
                      <StatusBadge status={b.status} />
                    </td>
                    {canDelete ? (
                      <td className="text-end">
                        <DeleteRecordButton type="venue_booking" id={b.id} name="การจองนี้" />
                      </td>
                    ) : null}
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
