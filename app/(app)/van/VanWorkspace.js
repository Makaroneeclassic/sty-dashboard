'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import {
  BusFront,
  CalendarClock,
  ChartColumn,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Flag,
  HandMetal,
  FileCheck2,
  PenLine,
  Pencil,
  Play,
  Plus,
  Route,
  Search,
  Undo2,
  Users,
  UserRound,
  Wrench,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useRouter } from 'next/navigation';
import { Card, StatusBadge, EmptyState } from '@/components/ui';
import Pagination, { usePaged } from '@/components/Pagination';
import { formatBaht, formatDateTimeTh, formatDateTh, formatCompact } from '@/lib/thai';
import { BOOKING_LABEL, TRIP_LABEL } from '@/lib/van-labels';
import { JOB_STATUS, canAccept } from '@/lib/van-job';
import { resolvePlace } from '@/lib/maps';
import VanCalendar from './VanCalendar';
import TripDialog from './TripDialog';
import RecordDialog from './RecordDialog';
import JobDialog from './JobDialog';
import JobDetailDialog from './JobDetailDialog';
import TripEditDialog from './TripEditDialog';
import ContractDialog from './ContractDialog';
import ReviewDialog from './ReviewDialog';
import TrendSection from './TrendSection';
import { CAR_FIELDS, DRIVER_FIELDS, DRIVER_EDIT_FIELDS, CUSTOMER_FIELDS } from './formFields';

/**
 * หน้ารถตู้ — เลือกดูทีละเรื่อง แทนที่จะกองทุกตารางไว้หน้าเดียว
 *
 * เดิมหน้านี้แสดงแปดตารางเรียงลงมาจนต้องเลื่อนหาสิ่งที่ต้องการ ตอนนี้เป็นตาราง
 * ไอคอนให้กดเลือกเรื่องที่สนใจ แล้วค่อยแสดงข้อมูลเรื่องนั้นเรื่องเดียว
 * ตัวเลขสรุปยังอยู่บนสุดเสมอเพราะเป็นสิ่งที่ทุกคนดูไม่ว่าจะเข้ามาทำอะไร
 *
 * ทุกส่วนอยู่ในหน้าเดียวและข้อมูลถูกส่งมาพร้อมกันตั้งแต่ต้น การสลับเรื่องจึงทันที
 * ไม่ต้องรอโหลด — ปริมาณข้อมูลของธุรกิจนี้อยู่ระดับหลักร้อยแถว ไม่คุ้มที่จะแยก
 * เป็นการเรียกทีละส่วน
 */
export default function VanWorkspace({
  fleet,
  drivers,
  trips,
  maintenance,
  customers,
  upcoming,
  trend,
  maintTrend,
  canManage,
  // คนขับที่ได้แค่ van.jobs เห็นเฉพาะคิวงาน ไม่เห็นตัวเลขเงินและข้อมูลหลังบ้าน
  canHandleJobs = canManage,
  canSeeRevenue = true,
  canSeeAll = true,
  canDelete = false,
}) {
  const router = useRouter();
  const [section, setSection] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  /** กล่องที่เปิดอยู่: {kind: 'car'|'driver'|'customer'|'job'|'review', ...} */
  const [modal, setModal] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [customerQuery, setCustomerQuery] = useState('');

  /**
   * ค้นลูกค้าจากทุกช่องที่คนจำได้จริง
   *
   * คนรับงานมักจำได้แค่อย่างใดอย่างหนึ่ง — เบอร์ที่โทรเข้ามา ชื่อเล่นที่บันทึกไว้
   * หรือชื่อหน่วยงานที่ออกใบเสนอราคาให้ การค้นทีละช่องจึงพลาดบ่อย
   */
  const matchedCustomers = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) =>
      [c.fullName, c.name, c.phone, c.lineId, c.organisation, c.contactChannel]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [customers, customerQuery]);

  const pagedCustomers = usePaged(matchedCustomers, undefined, customerQuery);

  /**
   * กดรับงาน — ยิงตรงโดยไม่มีฟอร์ม เพราะเป็นการยืนยันอย่างเดียว
   *
   * ยิงไปที่การจอง ไม่ใช่ทริป เพราะงานที่ย้ายมาจากระบบเดิมยังไม่มีแถวทริป —
   * ฝั่งเซิร์ฟเวอร์จะสร้างให้เองตอนกดรับ (ดู /api/van/bookings/[id])
   */
  /**
   * ปิดงานแทนคนขับพาร์ทไทม์
   *
   * คนขับพาร์ทไทม์ไม่มีบัญชีในระบบ ขั้นตอนปกติ (รับงาน → ถ่ายรูป → จบงาน) จึงไม่มี
   * ใครกดได้ งานเลยค้างในคิวตลอดไป — ปุ่มนี้พาไปที่ "รอแอดมินรีวิว" เพื่อไปกรอก
   * ค่าแรงที่ตกลงกันและต้นทุนจริงต่อ
   */
  async function finishParttime(row) {
    if (!confirm(`ยืนยันว่างานของ ${row.driverName} จบแล้ว?\n\nจะข้ามขั้นถ่ายรูปและเลขไมล์ ไปที่ขั้นรีวิวงานเพื่อกรอกค่าแรงที่ตกลงกัน`)) {
      return;
    }
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/van/trips/${row.tripId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'finishParttime' }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ปิดงานไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'ปิดงานแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusyId(null);
    }
  }

  /** ย้อน "รับงาน" ที่กดพลาด — ได้เฉพาะตอนยังไม่ออกรถ */
  async function unaccept(row) {
    if (!confirm(`ย้อนงานของ ${row.customerName ?? 'ลูกค้า'} กลับเป็น "รอรับงาน"?`)) return;
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/van/trips/${row.tripId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'unaccept' }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ย้อนสถานะไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'ย้อนกลับแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusyId(null);
    }
  }

  async function accept(row) {
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/van/bookings/${row.bookingId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'accept' }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'รับงานไม่สำเร็จ');
        return;
      }
      toast.success('รับงานแล้ว — ถ่ายไมล์และสภาพรถก่อนออกรถ');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusyId(null);
    }
  }

  /**
   * งานที่ยังต้องทำอะไรต่อ — งานในอนาคต และงานในอดีตที่ยังค้างอยู่
   *
   * งานที่ปิดแล้ว (รีวิวเสร็จหรือยกเลิก) ถูกซ่อนออกไป เพราะรายการนี้คือคิวงาน
   * ไม่ใช่ประวัติ — ประวัติดูได้ที่หัวข้อ "ทริป" ซึ่งมีค้นหาและแบ่งหน้าให้แล้ว
   *
   * เรียงตามเวลารับรถจากเก่าไปใหม่ งานที่เลยเวลาแล้วแต่ยังไม่ได้กดรับจึงลอยขึ้นบนสุด
   * ซึ่งตรงกับที่ควรรีบจัดการที่สุด
   */
  const openJobs = upcoming.filter((b) => {
    const tripStatus = b.trip?.status;
    if (tripStatus === 'COMPLETED' || tripStatus === 'CANCELLED') return false;
    return b.status !== 'COMPLETED' && b.status !== 'CANCELLED';
  });

  /**
   * เปิดหน้าต่างรายละเอียดจากตาราง "ทริป"
   *
   * ปุ่มแก้ไขรายละเอียดและส่งแจ้งเตือนซ้ำอยู่ในหน้าต่างนี้ ซึ่งเดิมเปิดได้จากตาราง
   * "งานที่ต้องทำ" ทางเดียว — คนที่เข้ามาทางหัวข้อ "ทริป" จึงหาไม่เจอทั้งที่เป็น
   * งานเดียวกัน ตอนนี้กดแถวไหนก็เปิดได้เหมือนกัน
   *
   * ใช้ข้อมูลที่หน้าส่งมาแล้วก่อน (เปิดทันทีไม่ต้องรอ) ตารางทริปย้อนหลังได้ไกลกว่า
   * ช่วงนั้น จึงค่อยขอทีละใบเมื่อไม่มีในมือ
   */
  async function openTripDetail(trip) {
    /**
     * ขอจากเซิร์ฟเวอร์เสมอ แม้จะมีข้อมูลในมืออยู่แล้ว
     *
     * ข้อมูลที่หน้าส่งมาพร้อมกันมีแค่ที่ตารางต้องใช้ ไม่มีหลักฐานของงาน (รูปเลขไมล์
     * สภาพรถ ลายเซ็นสัญญา) ซึ่งเป็นก้อนใหญ่เกินกว่าจะส่งมาทุกแถวตั้งแต่ต้น —
     * ขอทีละใบตอนกดจึงถูกกว่า และได้ตัวเลขล่าสุดเสมอด้วย
     */
    if (!trip.bookingId) {
      toast.error('ทริปนี้ไม่ได้ผูกกับใบจอง จึงเปิดรายละเอียดไม่ได้');
      return;
    }
    try {
      const res = await fetch(`/api/van/bookings/${trip.bookingId}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'เปิดรายละเอียดไม่สำเร็จ');
        return;
      }
      setModal({ kind: 'detail', booking: data.booking, editable: true });
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    }
  }

  /** ข้อมูลทริปเต็มของการจองแถวหนึ่ง — กล่องรีวิวต้องใช้ค่าต้นทุนที่กรอกไว้แล้ว */
  const tripOf = (booking) =>
    trips.find((t) => t.id === booking.tripId) ?? {
      id: booking.tripId,
      customerName: booking.customerName,
      quotedTotal: booking.amount,
      car: { carName: booking.carName },
      ...(booking.trip ?? {}),
    };

  /**
   * เปิด/ปิดการใช้งานรถหรือคนขับ
   *
   * ไม่ใช่การลบ — ทริปและงานซ่อมเก่ายังอ้างถึงอยู่ การปิดแค่ทำให้ไม่ถูกเสนอให้เลือก
   * ในงานใหม่ ส่วนประวัติต้นทุนย้อนหลังยังอ่านได้เหมือนเดิม
   */
  async function toggleRecord(kind, id, isActive) {
    setBusyId(`${kind}-${id}`);
    try {
      const res = await fetch(`/api/van/${kind === 'car' ? 'cars' : 'drivers'}/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ isActive }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'เปลี่ยนสถานะไม่สำเร็จ');
        return;
      }
      toast.success(isActive ? 'เปิดใช้งานแล้ว' : 'ปิดใช้งานแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusyId(null);
    }
  }

  /**
   * เมนูของหน้านี้ — กรองตามสิทธิ์ ไม่ใช่แสดงทุกอันแล้วให้กดไปเจอหน้าว่าง
   *
   * คนที่มีแค่ van.jobs จะเหลือเรื่องเดียวคือ "งานที่ต้องทำ" ซึ่งเป็นทั้งหมดที่คนขับ
   * ต้องใช้จริง — และไม่มีทางเห็นตัวเลขต้นทุน–กำไรเพราะข้อมูลไม่ได้ถูกส่งมาด้วยซ้ำ
   */
  const TILES = [
    { key: 'upcoming', label: 'งานที่ต้องทำ', icon: CalendarClock, count: openJobs.length, hint: 'รับงาน เริ่มงาน ปิดงาน' },
    canSeeRevenue && { key: 'trips', label: 'ทริป', icon: Route, count: trips.length, hint: 'ต้นทุนและกำไรรายทริป' },
    canSeeAll && { key: 'fleet', label: 'รถในระบบ', icon: BusFront, count: fleet.length, hint: 'ค่าเสื่อม ค่าน้ำมัน เลขไมล์' },
    canSeeAll && { key: 'drivers', label: 'คนขับ', icon: UserRound, count: drivers.length, hint: 'ค่าแรง ระยะทาง กำไรที่ทำได้' },
    canSeeAll && { key: 'customers', label: 'ลูกค้า', icon: Users, count: customers.length, hint: 'ใครใช้บริการบ่อย' },
    canSeeAll && { key: 'maintenance', label: 'ซ่อมบำรุง', icon: Wrench, count: maintenance.length, hint: 'ค่าใช้จ่ายและเลขไมล์' },
    canSeeRevenue && { key: 'trend', label: 'รายได้–กำไร', icon: ChartColumn, count: trend.length, hint: 'ย้อนหลัง 6 เดือน' },
  ].filter(Boolean);

  const active = TILES.find((t) => t.key === section);

  return (
    <>
      {/* ---- ปฏิทินอยู่บนสุดเสมอ ไม่ต้องกดเข้าไปดู ---- */}
      <Card title="ปฏิทินงานรถตู้">
        <VanCalendar bookings={upcoming} showMoney={canSeeRevenue} />
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {active ? (
          <button className="btn btn-ghost btn-sm" onClick={() => setSection(null)}>
            <ChevronLeft size={15} /> กลับไปเมนูรถตู้
          </button>
        ) : (
          <p className="text-sm text-[var(--color-ink-soft)]">เลือกเรื่องที่ต้องการดู</p>
        )}

        {canManage ? (
          <button className="btn btn-primary btn-sm" onClick={() => setDialogOpen(true)}>
            <Plus size={15} /> เพิ่มทริปรถ
          </button>
        ) : null}
      </div>

      {active ? null : (
        <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
          {TILES.map((tile) => {
            const Icon = tile.icon;
            return (
              <button
                key={tile.key}
                type="button"
                onClick={() => setSection(tile.key)}
                className="card text-start p-4 hover:border-[var(--color-brand)] transition-colors"
              >
                <span className="flex items-center justify-between">
                  <span className="w-10 h-10 rounded-xl grid place-items-center bg-[var(--color-brand-soft)] text-[var(--color-brand)]">
                    <Icon size={20} />
                  </span>
                  <span className="text-lg font-bold tnum">{tile.count}</span>
                </span>
                <span className="mt-2.5 block font-medium">{tile.label}</span>
                <span className="block text-xs text-[var(--color-ink-muted)]">{tile.hint}</span>
              </button>
            );
          })}
        </div>
      )}

      {section === 'upcoming' ? (
        <Card title={`งานที่ต้องทำ (${openJobs.length})`} bodyClass="">
          {openJobs.length === 0 ? (
            <EmptyState
              icon="CalendarClock"
              title="ไม่มีงานค้าง"
              description="งานที่ปิดยอดแล้วดูได้ที่หัวข้อ ทริป"
            />
          ) : (
            <Table
              head={['ลูกค้า', 'รับรถ', 'รถ / คนขับ', 'มูลค่า', 'สถานะ', 'การทำงาน']}
              numeric={[3]}
              // กดที่แถวเพื่อดูรายละเอียดครบ — ตารางแสดงได้แค่ไม่กี่คอลัมน์
              onRowClick={(index) => setModal({ kind: 'detail', booking: openJobs[index] })}
              rows={openJobs.map((b) => [
                <>
                  <span className="block truncate font-medium">{b.customerName ?? '-'}</span>
                  <MapLink value={b.location} />
                  {b.dropoff ? <MapLink value={b.dropoff} prefix="→ " /> : null}
                </>,
                <span className="text-xs whitespace-nowrap">{formatDateTimeTh(b.startAt)}</span>,
                <span className="text-xs">
                  {b.carName ?? 'ยังไม่กำหนด'}
                  <span className="block text-[var(--color-ink-muted)]">{b.driverName ?? 'ยังไม่กำหนดคนขับ'}</span>
                </span>,
                b.amount != null ? formatBaht(b.amount, { decimals: 0 }) : '-',
                <JobBadge booking={b} />,
                <JobActions
                  booking={b}
                  busy={busyId === b.id}
                  canManage={canHandleJobs}
                  onAccept={() => accept(b)}
                  onStart={() => setModal({ kind: 'job', mode: 'start', trip: tripOf(b) })}
                  onFinish={() => setModal({ kind: 'job', mode: 'finish', trip: tripOf(b) })}
                  onReview={() => setModal({ kind: 'review', trip: tripOf(b) })}
                  onContract={() => setModal({ kind: 'contract', booking: b })}
                  onFinishParttime={() => finishParttime(b)}
                  onUnaccept={() => unaccept(b)}
                />,
              ])}
              keys={openJobs.map((b) => b.id)}
              del={
                canDelete
                  ? (i) => (
                      <DeleteRecordButton
                        type="van_booking"
                        // แถวนี้มาจาก lib/van.js ซึ่งเก็บเลขจองจริงไว้ที่ bookingId
                        id={openJobs[i].bookingId ?? openJobs[i].id}
                        name={openJobs[i].customerName ?? 'การจองนี้'}
                      />
                    )
                  : undefined
              }
            />
          )}
        </Card>
      ) : null}

      {section === 'trips' ? (
        <TripsSection
          trips={trips}
          canManage={canManage}
          canDelete={canDelete}
          onOpen={openTripDetail}
          onReview={(trip) => setModal({ kind: 'review', trip })}
        />
      ) : null}

      {section === 'fleet' ? (
        <Card
          title={`รถในระบบ (${fleet.length})`}
          bodyClass=""
          action={
            canManage ? (
              <button className="btn btn-primary btn-sm" onClick={() => setModal({ kind: 'car' })}>
                <Plus size={14} /> เพิ่มรถ
              </button>
            ) : null
          }
        >
          <Table
            head={['ชื่อรถ', 'ประเภท', 'เลขไมล์', 'ค่าเสื่อม/วัน', 'ค่าใช้จ่ายอื่น/วัน', 'OT/ชม.', 'ราคาน้ำมัน', 'ทริป', 'จองค้าง', 'ใช้งาน', '']}
            numeric={[2, 3, 4, 5, 6, 7, 8]}
            keys={fleet.map((c) => c.id)}
            rows={fleet.map((c) => [
              <span className={c.isActive ? 'font-medium' : 'font-medium text-[var(--color-ink-muted)]'}>
                {c.carName}
              </span>,
              <span className="badge badge-neutral">{c.carType === 'ELECTRIC' ? 'ไฟฟ้า' : 'น้ำมัน'}</span>,
              Number(c.currentMileage ?? 0).toLocaleString('th-TH'),
              formatBaht(Number(c.depreciationPerDay ?? 0), { decimals: 0 }),
              formatBaht(Number(c.otherDailyCost ?? 0), { decimals: 0 }),
              formatBaht(Number(c.driverOtRate ?? 0), { decimals: 0 }),
              formatBaht(Number(c.currentFuelPrice ?? 0)),
              c.tripCount,
              c.activeBookings,
              <Toggle
                on={c.isActive}
                disabled={!canManage || busyId === `car-${c.id}`}
                label={`เปิด-ปิดการใช้งาน ${c.carName}`}
                onChange={(next) => toggleRecord('car', c.id, next)}
              />,
              canManage ? (
                <button
                  className="p-1.5 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                  onClick={() => setModal({ kind: 'car', record: carFormOf(c) })}
                  aria-label={`แก้ไข ${c.carName}`}
                >
                  <Pencil size={14} />
                </button>
              ) : null,
            ])}
            del={
              canDelete
                ? (i) => <DeleteRecordButton type="van_car" id={fleet[i].id} name={fleet[i].carName} />
                : undefined
            }
          />
        </Card>
      ) : null}

      {section === 'drivers' ? (
        <Card
          title={`คนขับ (${drivers.length})`}
          bodyClass=""
          action={
            canManage ? (
              <button className="btn btn-primary btn-sm" onClick={() => setModal({ kind: 'driver' })}>
                <Plus size={14} /> เพิ่มคนขับ
              </button>
            ) : null
          }
        >
          <Table
            head={['ชื่อ', 'การจ้าง', 'ค่าแรง/วัน', 'ทริป', 'ระยะทางสะสม', 'กำไรที่ทำได้', 'ใช้งาน', '']}
            numeric={[2, 3, 4, 5]}
            keys={drivers.map((d) => d.id)}
            rows={drivers.map((d) => [
              <>
                <span className={d.isBanned ? 'font-medium text-[var(--color-ink-muted)]' : 'font-medium'}>
                  {d.fullName}
                </span>
                <span className="block text-xs text-[var(--color-ink-muted)]">
                  @{d.username}
                  {d.phone ? ` · ${d.phone}` : ''}
                </span>
              </>,
              <span className="badge badge-neutral">
                {d.employmentType === 'parttime' ? 'พาร์ทไทม์' : 'ประจำ'}
              </span>,
              formatBaht(Number(d.dailyWage ?? 0), { decimals: 0 }),
              d.tripCount,
              `${formatCompact(d.totalDistance)} กม.`,
              formatBaht(d.totalProfit, { decimals: 0 }),
              <Toggle
                on={!d.isBanned}
                disabled={!canManage || busyId === `driver-${d.id}`}
                label={`เปิด-ปิดการใช้งาน ${d.fullName}`}
                onChange={(next) => toggleRecord('driver', d.id, next)}
              />,
              canManage ? (
                <button
                  className="p-1.5 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                  onClick={() => setModal({ kind: 'driver', record: driverFormOf(d) })}
                  aria-label={`แก้ไข ${d.fullName}`}
                >
                  <Pencil size={14} />
                </button>
              ) : null,
            ])}
            del={
              canDelete
                ? (i) => <DeleteRecordButton type="van_driver" id={drivers[i].id} name={drivers[i].fullName} />
                : undefined
            }
          />
        </Card>
      ) : null}

      {section === 'customers' ? (
        <Card
          title={
            customerQuery.trim()
              ? `ลูกค้า (${matchedCustomers.length} จาก ${customers.length})`
              : `ลูกค้า (${customers.length})`
          }
          bodyClass=""
          action={
            canManage ? (
              <button className="btn btn-primary btn-sm" onClick={() => setModal({ kind: 'customer' })}>
                <Plus size={14} /> เพิ่มลูกค้า
              </button>
            ) : null
          }
        >
          <div className="px-3 pt-3">
            <div className="relative">
              <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
              <input
                className="input ps-9"
                placeholder="ค้นหาชื่อลูกค้า เบอร์โทร LINE หรือหน่วยงาน…"
                value={customerQuery}
                onChange={(e) => setCustomerQuery(e.target.value)}
              />
            </div>
          </div>

          <Table
            head={['ชื่อ', 'ติดต่อ', 'บริษัท/หน่วยงาน', 'จอง', 'มูลค่ารวม', 'จองล่าสุด', '']}
            numeric={[3, 4]}
            keys={pagedCustomers.slice.map((c) => c.id)}
            rows={pagedCustomers.slice.map((c) => [
              <>
                <span className="font-medium">{c.fullName || c.name}</span>
                <span className="block text-xs text-[var(--color-ink-muted)]">{c.phone ?? '-'}</span>
              </>,
              <span className="text-xs">
                {c.contactChannel ?? '-'}
                {c.lineId ? <span className="block text-[var(--color-ink-muted)]">LINE: {c.lineId}</span> : null}
              </span>,
              <span className="text-xs">{c.organisation ?? '-'}</span>,
              c.bookingCount,
              formatBaht(c.totalValue, { decimals: 0 }),
              <span className="whitespace-nowrap text-xs">
                {c.lastBookingAt ? formatDateTh(c.lastBookingAt) : '-'}
              </span>,
              canManage ? (
                <button
                  className="p-1.5 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                  onClick={() => setModal({ kind: 'customer', record: c })}
                  aria-label={`แก้ไข ${c.name}`}
                >
                  <Pencil size={14} />
                </button>
              ) : null,
            ])}
            del={
              canDelete
                ? (i) => (
                    <DeleteRecordButton
                      type="van_customer"
                      id={pagedCustomers.slice[i].id}
                      name={pagedCustomers.slice[i].fullName || pagedCustomers.slice[i].name}
                    />
                  )
                : undefined
            }
          />
          <Pagination
            page={pagedCustomers.page}
            pages={pagedCustomers.pages}
            total={pagedCustomers.total}
            onChange={pagedCustomers.setPage}
            unit="ราย"
          />
        </Card>
      ) : null}

      {section === 'maintenance' ? (
        <Card
          title={`ซ่อมบำรุงล่าสุด (${maintenance.length})`}
          bodyClass=""
          action={
            canManage ? (
              // ค่าซ่อมเข้าระบบผ่านใบเบิกจ่ายเหมือนค่าใช้จ่ายอื่นของบริษัท จะได้ผ่าน
              // การอนุมัติและเข้าไปอยู่ในรายงานการเงินชุดเดียวกัน ไม่ใช่ตัวเลขลอย ๆ
              // ที่มีแต่ในโมดูลรถตู้
              <Link
                href="/finance?new=1&category=maintenance&businessLine=van&title=ค่าซ่อมบำรุงรถตู้"
                className="btn btn-primary btn-sm"
              >
                <Plus size={14} /> เพิ่มค่าซ่อม
              </Link>
            ) : null
          }
        >
          {maintenance.length === 0 ? (
            <EmptyState icon="Wrench" title="ยังไม่มีบันทึกซ่อมบำรุง" />
          ) : (
            <Paged
              items={maintenance}
              perPage={15}
              unit="รายการ"
              render={(rows) => (
                <Table
                  head={['วันที่', 'รายการ', 'หมวด', 'เลขไมล์', 'ค่าใช้จ่าย', 'ผู้แจ้ง']}
                  numeric={[3, 4]}
                  keys={rows.map((m) => m.id)}
                  rows={rows.map((m) => [
                    <span className="whitespace-nowrap">{formatDateTh(m.date)}</span>,
                    <span className="block truncate max-w-72">{m.description}</span>,
                    <span className="text-xs">{m.category ?? '-'}</span>,
                    Number(m.mileageAtService ?? 0).toLocaleString('th-TH'),
                    <span className="font-medium">{formatBaht(Number(m.cost ?? 0), { decimals: 0 })}</span>,
                    <span className="text-xs">{m.driver?.fullName ?? '-'}</span>,
                  ])}
                  del={
                    canDelete
                      ? (i) => (
                          <DeleteRecordButton
                            type="van_maintenance"
                            id={rows[i].id}
                            name={rows[i].description}
                          />
                        )
                      : undefined
                  }
                />
              )}
            />
          )}
        </Card>
      ) : null}

      {section === 'trend' ? (
        <TrendSection initialTrend={trend} initialMaintTrend={maintTrend} />
      ) : null}

      <TripDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        cars={fleet.map((c) => ({ id: c.id, carName: c.carName }))}
        drivers={drivers.map((d) => ({ id: d.id, fullName: d.fullName }))}
        customers={customers.map((c) => ({
          id: c.id,
          name: c.fullName || c.name,
          phone: c.phone,
          address: c.address,
        }))}
      />

      <RecordDialog
        open={modal?.kind === 'car'}
        title={modal?.record ? `แก้ไข ${modal.record.carName}` : 'เพิ่มรถเข้าระบบ'}
        description="ค่าต้นทุนที่กรอกไว้จะถูกใช้คิดกำไรของทุกทริปที่ใช้รถคันนี้"
        fields={CAR_FIELDS}
        initial={modal?.record}
        endpoint={modal?.record ? `/api/van/cars/${modal.record.id}` : '/api/van/cars'}
        method={modal?.record ? 'PATCH' : 'POST'}
        onClose={() => setModal(null)}
      />

      <RecordDialog
        open={modal?.kind === 'driver'}
        title={modal?.record ? `แก้ไข ${modal.record.fullName}` : 'เพิ่มคนขับ'}
        description="เลือกได้ว่าเป็นพนักงานประจำหรือพาร์ทไทม์ — มีผลกับวิธีคิดค่าแรงในต้นทุน"
        // ตอนแก้ไขไม่บังคับให้กรอกรหัสผ่าน — เว้นว่างไว้คือไม่เปลี่ยนของเดิม
        fields={modal?.record ? DRIVER_EDIT_FIELDS : DRIVER_FIELDS}
        initial={modal?.record}
        endpoint={modal?.record ? `/api/van/drivers/${modal.record.id}` : '/api/van/drivers'}
        method={modal?.record ? 'PATCH' : 'POST'}
        onClose={() => setModal(null)}
      />

      <RecordDialog
        open={modal?.kind === 'customer'}
        title={modal?.record ? `แก้ไขข้อมูล ${modal.record.name}` : 'เพิ่มลูกค้า'}
        fields={CUSTOMER_FIELDS}
        initial={modal?.record}
        endpoint={modal?.record ? `/api/van/customers/${modal.record.id}` : '/api/van/customers'}
        method={modal?.record ? 'PATCH' : 'POST'}
        onClose={() => setModal(null)}
      />

      {modal?.kind === 'contract' ? (
        <ContractDialog
          booking={modal.booking}
          onClose={() => setModal(null)}
          onSaved={() => router.refresh()}
        />
      ) : null}

      {modal?.kind === 'detail' ? (
        <JobDetailDialog
          open
          booking={modal.booking}
          onClose={() => setModal(null)}
          /**
           * แก้ไขทริปและส่งแจ้งเตือนซ้ำ ทำได้จากหัวข้อ "ทริป" ทางเดียว
           *
           * หน้าต่างเดียวกันนี้เปิดจาก "งานที่ต้องทำ" ได้ด้วย แต่ที่นั่นเป็นคิวของ
           * คนขับซึ่งมีหน้าที่รับงาน–เริ่ม–จบ ไม่ใช่ที่สำหรับแก้เงื่อนไขงานหรือ
           * ยิงข้อความเข้ากลุ่ม — ปุ่มสองตัวนี้จึงไม่โผล่เมื่อเปิดมาจากทางนั้น
           */
          canManage={canManage && modal.editable === true}
          onEdit={
            modal.editable ? () => setModal({ kind: 'editTrip', booking: modal.booking }) : undefined
          }
          // ไม่มีสิทธิ์จัดการก็ดูรายละเอียดได้ แต่ไม่มีแถบปุ่มด้านล่างให้เกะกะ
          actions={
            !canManage ? null : (
            <JobActions
              booking={modal.booking}
              busy={busyId === modal.booking.id}
              canManage={canManage}
              onAccept={async () => {
                await accept(modal.booking);
                setModal(null);
              }}
              onStart={() => setModal({ kind: 'job', mode: 'start', trip: tripOf(modal.booking) })}
              onFinish={() => setModal({ kind: 'job', mode: 'finish', trip: tripOf(modal.booking) })}
              onReview={() => setModal({ kind: 'review', trip: tripOf(modal.booking) })}
            />
            )
          }
        />
      ) : null}

      {modal?.kind === 'editTrip' ? (
        <TripEditDialog
          open
          booking={modal.booking}
          cars={fleet}
          drivers={drivers}
          onClose={() => setModal(null)}
        />
      ) : null}

      {modal?.kind === 'job' ? (
        <JobDialog open mode={modal.mode} trip={modal.trip} onClose={() => setModal(null)} />
      ) : null}

      {modal?.kind === 'review' ? (
        <ReviewDialog open trip={modal.trip} onClose={() => setModal(null)} />
      ) : null}
    </>
  );
}

/**
 * แปลงแถวรถเป็นค่าตั้งต้นของฟอร์ม
 *
 * ฐานข้อมูลเก็บ kmPerLiter เป็น "ลิตรต่อกิโลเมตร" (ชื่อกำกวมมาแต่เดิม) ส่วนฟอร์มถาม
 * เป็น "กม./ลิตร" ตามที่คนเข้าใจ จึงต้องกลับค่าตอนเปิดฟอร์มเหมือนที่ API กลับตอนบันทึก
 */
function carFormOf(car) {
  const perLitre = Number(car.kmPerLiter);
  return {
    id: car.id,
    carName: car.carName,
    carType: car.carType ?? 'PETROL',
    fuelEfficiency: perLitre > 0 ? String(Math.round((1 / perLitre) * 100) / 100) : '',
    currentFuelPrice: numText(car.currentFuelPrice),
    currentMileage: numText(car.currentMileage),
    depreciationPerDay: numText(car.depreciationPerDay),
    otherDailyCost: numText(car.otherDailyCost),
    driverOtRate: numText(car.driverOtRate),
    inServiceAt: car.inServiceAt ? String(car.inServiceAt).slice(0, 10) : '',
  };
}

function driverFormOf(driver) {
  return {
    id: driver.id,
    fullName: driver.fullName,
    employmentType: driver.employmentType ?? 'fulltime',
    dailyWage: numText(driver.dailyWage),
    phone: driver.phone ?? '',
    licenseNo: driver.licenseNo ?? '',
    username: driver.username,
    password: '',
    note: driver.note ?? '',
  };
}

function numText(value) {
  return value == null ? '' : String(Number(value));
}

/** สวิตช์เปิด–ปิด ใช้กับรถและคนขับ */
function Toggle({ on, disabled, label, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:opacity-50 ${
        on ? 'bg-[var(--color-ok)]' : 'bg-[var(--color-line)]'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
          on ? 'translate-x-[1.15rem]' : 'translate-x-[0.15rem]'
        }`}
      />
    </button>
  );
}

/**
 * ห่อรายการยาว ๆ ให้แบ่งหน้า
 *
 * รับฟังก์ชันวาดตารางเข้ามา แทนที่จะรู้จักโครงของข้อมูล — ใช้ซ้ำกับตารางไหนก็ได้
 * โดยไม่ต้องเขียนตัวนับหน้าใหม่ทุกครั้ง
 */
function Paged({ items, perPage = 15, unit = 'รายการ', render }) {
  const [page, setPage] = useState(1);

  const totalPages = Math.max(1, Math.ceil(items.length / perPage));
  const current = Math.min(page, totalPages);
  const rows = items.slice((current - 1) * perPage, current * perPage);

  return (
    <>
      {render(rows)}
      {totalPages > 1 ? (
        <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-t border-[var(--color-line)]">
          <span className="text-xs text-[var(--color-ink-muted)] tnum">
            แสดง {(current - 1) * perPage + 1}–{Math.min(current * perPage, items.length)} จาก {items.length} {unit}
          </span>
          <span className="flex items-center gap-1">
            <button
              className="btn btn-ghost btn-sm px-2"
              onClick={() => setPage(current - 1)}
              disabled={current <= 1}
              aria-label="หน้าก่อนหน้า"
            >
              <ChevronLeft size={15} />
            </button>
            <span className="text-sm tnum px-1">
              {current} / {totalPages}
            </span>
            <button
              className="btn btn-ghost btn-sm px-2"
              onClick={() => setPage(current + 1)}
              disabled={current >= totalPages}
              aria-label="หน้าถัดไป"
            >
              <ChevronRight size={15} />
            </button>
          </span>
        </div>
      ) : null}
    </>
  );
}

/** จำนวนทริปต่อหนึ่งหน้า */
const TRIPS_PER_PAGE = 20;

/**
 * รายการทริปพร้อมค้นหา ตัวกรอง และแบ่งหน้า
 *
 * กรองในเครื่องทั้งหมด เพราะหน้าแม่ส่งทริปมาให้แล้วทั้งชุด (หลักร้อยแถว) — พิมพ์
 * คำค้นแล้วเห็นผลทันทีโดยไม่ต้องรอเซิร์ฟเวอร์ และเปลี่ยนหน้าไป–มาก็ไม่โหลดใหม่
 *
 * ปุ่มกรองหมวดงานสร้างจากข้อมูลจริง ไม่ได้เขียนชื่อหมวดตายไว้ในโค้ด — หม้อโปรด
 * เพิ่มหมวดใหม่เมื่อไหร่ ปุ่มก็ขึ้นเองโดยไม่ต้องแก้ไฟล์นี้
 */
function TripsSection({ trips, canManage, canDelete, onReview, onOpen }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);

  // หมวดที่ใช้บ่อยที่สุดหกอันดับแรก — มากกว่านี้แถวปุ่มจะยาวจนอ่านยาก
  const categories = useMemo(() => {
    const counts = new Map();
    for (const t of trips) {
      if (!t.category) continue;
      counts.set(t.category, (counts.get(t.category) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [trips]);

  const pendingReview = trips.filter((t) => t.status === 'PENDING_REVIEW').length;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return trips.filter((t) => {
      if (filter === 'pending' && t.status !== 'PENDING_REVIEW') return false;
      if (filter.startsWith('cat:') && t.category !== filter.slice(4)) return false;
      if (!needle) return true;
      return [t.customerName, t.destination, t.category, t.car?.carName, t.driver?.fullName]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(needle));
    });
  }, [trips, query, filter]);

  // เปลี่ยนคำค้นหรือตัวกรองแล้วต้องกลับหน้าแรก ไม่งั้นจะค้างอยู่หน้าที่ไม่มีข้อมูลแล้ว
  const totalPages = Math.max(1, Math.ceil(filtered.length / TRIPS_PER_PAGE));
  const current = Math.min(page, totalPages);
  const rows = filtered.slice((current - 1) * TRIPS_PER_PAGE, current * TRIPS_PER_PAGE);

  const chip = (key, label, count) => (
    <button
      key={key}
      type="button"
      onClick={() => {
        setFilter(key);
        setPage(1);
      }}
      className={`badge cursor-pointer ${
        filter === key ? 'badge-brand' : 'badge-neutral'
      }`}
    >
      {label}
      {count != null ? <span className="tnum ms-1">{count}</span> : null}
    </button>
  );

  return (
    <Card title={`ทริป (${filtered.length}${filtered.length !== trips.length ? ` จาก ${trips.length}` : ''})`} bodyClass="">
      <div className="p-3 space-y-2.5 border-b border-[var(--color-line)]">
        <div className="relative">
          <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
          <input
            className="input ps-9"
            placeholder="ค้นหาชื่อลูกค้า ปลายทาง หมวดงาน รถ หรือคนขับ…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {chip('all', 'ทั้งหมด', trips.length)}
          {chip('pending', 'ยังไม่ได้รีวิว', pendingReview)}
          {categories.map(([name, count]) => chip(`cat:${name}`, name, count))}
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon="Route"
          title={trips.length === 0 ? 'ยังไม่มีทริป' : 'ไม่พบทริปที่ตรงกับเงื่อนไข'}
          description={trips.length === 0 ? 'กดปุ่ม เพิ่มทริปรถ ด้านบนเพื่อบันทึกงานใหม่' : undefined}
        />
      ) : (
        <>
          <Table
            head={['ลูกค้า / ปลายทาง', 'รถ / คนขับ', 'ระยะทาง', 'ราคาที่เสนอ', 'ต้นทุนจริง', 'กำไร', 'สถานะ', '']}
            numeric={[2, 3, 4, 5]}
            // กดที่แถวเพื่อดูรายละเอียด แก้ไขทริป และส่งแจ้งเตือนซ้ำ
            onRowClick={onOpen ? (index) => onOpen(rows[index]) : undefined}
            keys={rows.map((t) => t.id)}
            /* ทั้งแถวเป็นสีแดงจาง ๆ กระพริบ — เห็นได้จากการกวาดตาโดยไม่ต้องอ่านทีละช่อง */
            rowClass={(i) => (rows[i].hasDocument === false ? 'van-row-warn' : undefined)}
            rows={rows.map((t) => {
              const profit = Number(t.netProfit ?? 0);
              return [
                <>
                  <span className="block truncate font-medium">{t.customerName ?? '-'}</span>
                  <span className="block truncate text-xs text-[var(--color-ink-muted)]">
                    {t.destination ?? '-'}
                    {t.category ? ` · ${t.category}` : ''}
                  </span>
                </>,
                <span className="text-xs">
                  {t.car?.carName ?? '-'}
                  <span className="block text-[var(--color-ink-muted)]">{t.driver?.fullName ?? '-'}</span>
                </span>,
                t.actualDistance ? `${Number(t.actualDistance).toLocaleString('th-TH')} กม.` : '-',
                formatBaht(Number(t.quotedTotal ?? 0), { decimals: 0 }),
                formatBaht(Number(t.actualTotalCost ?? 0), { decimals: 0 }),
                <span className={profit < 0 ? 'text-[var(--color-danger)] font-medium' : 'font-medium'}>
                  {formatBaht(profit, { decimals: 0 })}
                </span>,
                <span className="flex flex-wrap items-center gap-1">
                  <span className={`badge ${JOB_STATUS[t.status]?.tone ?? 'badge-neutral'}`}>
                    {JOB_STATUS[t.status]?.label ?? TRIP_LABEL[t.status] ?? t.status}
                  </span>
                  {/* งานที่เปิดแบบ "ข้ามไปก่อน" — ยอดขายไม่ผูกกับเอกสารขาย ทำให้ตัวเลข
                      สองฝั่งไม่ตรงและตามเก็บเงินยาก ต้องเห็นชัดว่ายังต้องกลับมาใส่ */}
                  {t.hasDocument === false ? (
                    <span className="badge badge-danger animate-pulse whitespace-nowrap">
                      ขาดเอกสารอ้างอิง
                    </span>
                  ) : null}
                </span>,
                t.status === 'PENDING_REVIEW' && canManage ? (
                  <button className="btn btn-primary btn-sm whitespace-nowrap" onClick={() => onReview(t)}>
                    <ClipboardCheck size={13} /> รีวิวงาน
                  </button>
                ) : t.status === 'COMPLETED' && canManage ? (
                  // แก้รีวิวย้อนหลัง — ต้องระบุเหตุผล และเก็บประวัติก่อน/หลังทุกครั้ง
                  <button className="btn btn-secondary btn-sm whitespace-nowrap" onClick={() => onReview(t)}>
                    <ClipboardCheck size={13} /> แก้ไขรีวิว
                  </button>
                ) : null,
              ];
            })}
            del={
              canDelete
                ? (i) => (
                    <DeleteRecordButton
                      type="van_trip"
                      id={rows[i].id}
                      name={rows[i].customerName ?? `ทริป #${rows[i].id}`}
                    />
                  )
                : undefined
            }
          />

          {totalPages > 1 ? (
            <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-t border-[var(--color-line)]">
              <span className="text-xs text-[var(--color-ink-muted)] tnum">
                แสดง {(current - 1) * TRIPS_PER_PAGE + 1}–{Math.min(current * TRIPS_PER_PAGE, filtered.length)} จาก{' '}
                {filtered.length} ทริป
              </span>
              <span className="flex items-center gap-1">
                <button
                  className="btn btn-ghost btn-sm px-2"
                  onClick={() => setPage(current - 1)}
                  disabled={current <= 1}
                  aria-label="หน้าก่อนหน้า"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="text-sm tnum px-1">
                  {current} / {totalPages}
                </span>
                <button
                  className="btn btn-ghost btn-sm px-2"
                  onClick={() => setPage(current + 1)}
                  disabled={current >= totalPages}
                  aria-label="หน้าถัดไป"
                >
                  <ChevronRight size={15} />
                </button>
              </span>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}

/** สถานะของงานหนึ่งแถว — ใช้สถานะของทริปเป็นหลัก เพราะเป็นตัวที่บอกว่าทำถึงไหนแล้ว */
function JobBadge({ booking }) {
  const status = booking.trip?.status;
  if (status) {
    const meta = JOB_STATUS[status];
    return <span className={`badge ${meta?.tone ?? 'badge-neutral'}`}>{meta?.label ?? status}</span>;
  }
  return <span className="badge badge-neutral">{BOOKING_LABEL[booking.status] ?? booking.status}</span>;
}

/**
 * ปุ่มของงานหนึ่งแถว ตามขั้นที่ทำถึง
 *
 * ปุ่มรับงานถูกปิดจนกว่าจะถึงเวลารับรถ พร้อมบอกเหตุผลที่ title — กติกาเดียวกับที่
 * ฝั่งเซิร์ฟเวอร์ใช้ (lib/van-job.canAccept) จึงไม่มีทางที่หน้าจอบอกว่ากดได้แต่ API ปฏิเสธ
 */
function JobActions({
  booking,
  busy,
  canManage,
  onAccept,
  onStart,
  onFinish,
  onReview,
  onContract,
  onFinishParttime,
  onUnaccept,
}) {
  // ปุ่มในคิวงานผูกกับสิทธิ์ `รับงาน-ปิดงาน` ไม่ใช่สิทธิ์จัดการข้อมูลหลังบ้าน
  if (!canManage) return null;

  const status = booking.trip?.status ?? 'ESTIMATED';

  /**
   * งานที่คนขับเป็นพาร์ทไทม์ — ไม่มีใครกดรับงาน/เริ่มงาน/จบงานได้
   *
   * พาร์ทไทม์ไม่มีบัญชีในระบบและไม่ได้ใช้แอป ปุ่มชุดปกติจึงไม่มีความหมาย
   * แสดงปุ่มเดียวคือ "จบงานแล้ว" ให้แอดมินกดเมื่อคนขับแจ้งว่าส่งเรียบร้อย
   */
  if (booking.driverEmploymentType === 'parttime' && status !== 'PENDING_REVIEW' && status !== 'COMPLETED') {
    return (
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="badge badge-neutral whitespace-nowrap">คนขับพาร์ทไทม์</span>
        <button
          className="btn btn-primary btn-sm whitespace-nowrap"
          onClick={onFinishParttime}
          disabled={busy}
          title="พาร์ทไทม์ไม่ได้ใช้แอป — กดเมื่อคนขับแจ้งว่าจบงานแล้ว"
        >
          <Flag size={13} /> จบงานแล้ว
        </button>
      </span>
    );
  }
  const gate = canAccept({ pickupAt: booking.startAt, status: booking.status });

  /**
   * ปุ่มสัญญาอยู่คู่กับปุ่มขั้นถัดไปตั้งแต่รับงานจนถึงระหว่างเดินทาง
   * เซ็นแล้วเปลี่ยนเป็นปุ่มเขียวที่กดดู/พิมพ์ได้ — ไม่ใช่ปุ่มที่หายไปจนหาไม่เจอ
   */
  const contractButton = (
    <button
      className={`btn btn-sm whitespace-nowrap ${booking.hasContract ? 'btn-ghost text-[var(--color-ok)]' : 'btn-secondary'}`}
      onClick={onContract}
      title={booking.hasContract ? 'ดูสัญญาที่เซ็นแล้ว' : 'ให้ลูกค้าเซ็นสัญญาใช้บริการ'}
    >
      {booking.hasContract ? <FileCheck2 size={13} /> : <PenLine size={13} />}
      {booking.hasContract ? 'เซ็นแล้ว' : 'เซ็นสัญญา'}
    </button>
  );

  if (status === 'ESTIMATED') {
    return (
      <button
        className="btn btn-primary btn-sm whitespace-nowrap"
        onClick={onAccept}
        disabled={busy || !gate.ok}
        title={gate.ok ? 'กดรับงานนี้' : gate.reason}
      >
        <HandMetal size={13} /> รับงาน
      </button>
    );
  }

  if (status === 'ACCEPTED') {
    return (
      <span className="flex items-center gap-1.5">
        {/* ย้อนได้เฉพาะตอนนี้ — พอออกรถแล้วมีเลขไมล์และรูปผูกอยู่ ย้อนจะทำให้หลักฐานลอย */}
        <button
          className="btn btn-ghost btn-sm px-2"
          onClick={onUnaccept}
          disabled={busy}
          title="กดรับงานผิด — ย้อนกลับเป็นรอรับงาน"
          aria-label="ย้อนการรับงาน"
        >
          <Undo2 size={13} />
        </button>
        {contractButton}
        <button className="btn btn-primary btn-sm whitespace-nowrap" onClick={onStart}>
          <Play size={13} /> ก่อนเริ่มงาน
        </button>
      </span>
    );
  }

  if (status === 'IN_PROGRESS') {
    return (
      <span className="flex items-center gap-1.5">
        {contractButton}
        <button className="btn btn-secondary btn-sm whitespace-nowrap" onClick={onFinish}>
          <Flag size={13} /> จบงาน
        </button>
      </span>
    );
  }

  if (status === 'PENDING_REVIEW') {
    return (
      <button className="btn btn-primary btn-sm whitespace-nowrap" onClick={onReview}>
        <ClipboardCheck size={13} /> รีวิวงาน
      </button>
    );
  }

  return <span className="text-xs text-[var(--color-ink-muted)]">ปิดงานแล้ว</span>;
}

/** สถานที่ที่กดแล้วเปิด Google Maps — รับได้ทั้งลิงก์และชื่อสถานที่ */
function MapLink({ value, prefix = '' }) {
  const place = resolvePlace(value);
  if (!place.url) return <span className="block text-xs text-[var(--color-ink-muted)]">-</span>;

  return (
    <a
      href={place.url}
      target="_blank"
      rel="noreferrer"
      className="block text-xs text-[var(--color-brand)] truncate hover:underline"
      title={place.label}
    >
      {prefix}
      {place.kind === 'link' ? 'เปิดแผนที่' : place.label}
    </a>
  );
}

/**
 * ตารางหน้าตาเดียวกันทุกส่วน — คอลัมน์ที่อยู่ใน numeric จะชิดขวาและใช้เลขความกว้างคงที่
 *
 * `onRowClick` ทำให้ทั้งแถวกดได้ โดยปุ่มที่อยู่ในแถว (รับงาน · แก้ไข) ยังทำงานของตัวเอง
 * ไม่ลามไปเปิดรายละเอียด — จับที่ระดับเซลล์แล้วเช็คว่าสิ่งที่กดเป็นปุ่มหรือลิงก์หรือเปล่า
 */
/**
 * @param {(rowIndex: number) => import('react').ReactNode} [del]
 *   ปุ่มลบท้ายแถว — ส่งมาเฉพาะตอนที่ผู้ใช้ลบได้ คอลัมน์จะไม่ถูกวาดเลยถ้าไม่ส่ง
 *   ไม่ต้อง stopPropagation เพราะ handle() ข้ามการกดที่เป็นปุ่มอยู่แล้ว
 */
function Table({ head, rows, keys, numeric = [], onRowClick, del, rowClass }) {
  const isNum = (i) => numeric.includes(i);

  const handle = (event, index) => {
    if (!onRowClick) return;
    if (event.target.closest('button, a, input, select')) return;
    onRowClick(index);
  };

  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} className={isNum(i) ? 'num' : undefined}>
                {h}
              </th>
            ))}
            {del ? <th style={{ width: '2.5rem' }} /> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr
              key={keys?.[rowIndex] ?? rowIndex}
              onClick={onRowClick ? (e) => handle(e, rowIndex) : undefined}
              className={[
                onRowClick ? 'cursor-pointer hover:bg-[var(--color-surface-muted)]' : '',
                rowClass?.(rowIndex) ?? '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {row.map((cell, i) => (
                <td key={i} className={isNum(i) ? 'num tnum' : undefined}>
                  {cell}
                </td>
              ))}
              {del ? <td className="text-end">{del(rowIndex)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
