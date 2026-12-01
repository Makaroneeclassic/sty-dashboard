'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import {
  Bell,
  CalendarClock,
  Download,
  ImageDown,
  Printer,
  Car,
  MapPin,
  Navigation,
  Phone,
  LoaderCircle,
  PencilLine,
  StickyNote,
  User,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { formatBaht, formatDateTh, formatDateTimeTh } from '@/lib/thai';
import SlipViewer from '@/components/SlipViewer';
import { renderContractJpg, saveJpg } from '@/lib/doc-image';
import { directionsUrl, resolvePlace } from '@/lib/maps';
import { JOB_STATUS } from '@/lib/van-job';
import { BOOKING_LABEL } from '@/lib/van-labels';

/**
 * รายละเอียดงานหนึ่งใบ เปิดจากการกดแถวในรายการงานที่ต้องทำ
 *
 * ตารางแสดงได้แค่ห้าหกคอลัมน์ก่อนจะอ่านไม่ออก แต่คนขับกับแอดมินต้องรู้ครบทั้ง
 * เบอร์โทร จุดรับ ปลายทาง จำนวนผู้โดยสาร และหมายเหตุก่อนออกรถ — จึงย้ายส่วนที่
 * เหลือมาไว้ในหน้าต่างนี้แทนที่จะอัดทุกอย่างลงตาราง
 *
 * เบอร์โทรและที่อยู่เป็นลิงก์ที่กดแล้วทำงานต่อได้ทันที (โทรออก / เปิดแผนที่ / นำทาง)
 * เพราะคนเปิดหน้านี้ส่วนใหญ่ถือมือถืออยู่หน้ารถ ไม่ได้นั่งอยู่หน้าคอม
 */
export default function JobDetailDialog({ open, booking, onClose, actions, onEdit, canManage = false }) {
  const [notifying, setNotifying] = useState(false);
  /** แถบหลักฐาน: money = รับเงิน · photos = รูปเลขไมล์และสภาพรถ · contract = สัญญา */
  const [tab, setTab] = useState('money');
  /** รูปที่กำลังเปิดดูเต็มจอ */
  const [peek, setPeek] = useState(null);
  if (!open || !booking) return null;

  const evidence = booking.evidence ?? null;

  /**
   * ส่งแจ้งเตือนซ้ำ — ใช้เมื่อข้อความแรกจมไปในกลุ่ม หรือเพิ่งแก้รายละเอียดทริป
   * ข้อความที่ส่งประกอบจากข้อมูลล่าสุดในฐานข้อมูล ไม่ใช่สำเนาของข้อความเดิม
   */
  async function resend() {
    setNotifying(true);
    try {
      const res = await fetch(`/api/van/bookings/${booking.bookingId ?? booking.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'notify' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'ส่งแจ้งเตือนไม่สำเร็จ');
        return;
      }
      toast.success('ส่งแจ้งเตือนเข้ากลุ่มแล้ว');
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setNotifying(false);
    }
  }

  const status = booking.trip?.status;
  const statusMeta = status ? JOB_STATUS[status] : null;
  const pickup = resolvePlace(booking.pickupMapUrl || booking.location);
  const dropoff = resolvePlace(booking.dropoffMapUrl || booking.dropoff);
  const navigate = directionsUrl(booking.location, booking.dropoff);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-start justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div className="min-w-0">
            <h3 className="font-semibold truncate">{booking.customerName ?? 'ลูกค้า'}</h3>
            <p className="flex flex-wrap items-center gap-1.5 mt-0.5">
              <span className={`badge ${statusMeta?.tone ?? 'badge-neutral'}`}>
                {statusMeta?.label ?? BOOKING_LABEL[booking.status] ?? booking.status}
              </span>
              {booking.category ? <span className="badge badge-neutral">{booking.category}</span> : null}
              <span className="badge badge-neutral">
                {booking.bookingType === 'TRANSFER' ? 'รับ–ส่ง' : 'เช่าต่อเนื่อง'}
              </span>
            </p>
          </div>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <Row icon={Phone} label="เบอร์โทร">
            {booking.customerPhone ? (
              <a href={`tel:${booking.customerPhone}`} className="text-[var(--color-brand)] hover:underline">
                {booking.customerPhone}
              </a>
            ) : (
              <span className="text-[var(--color-ink-muted)]">ไม่ได้ระบุ</span>
            )}
          </Row>

          <Row icon={CalendarClock} label="วันเวลา">
            <span className="block">รับรถ {formatDateTimeTh(booking.startAt)}</span>
            <span className="block text-[var(--color-ink-muted)]">
              ส่งคืน {formatDateTimeTh(booking.endAt)}
            </span>
          </Row>

          <Row icon={MapPin} label="จุดรับ (ต้นทาง)">
            <Place place={pickup} fallback={booking.location} />
          </Row>

          <Row icon={Navigation} label="ปลายทาง">
            <Place place={dropoff} fallback={booking.dropoff} />
            {navigate ? (
              <a
                href={navigate}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 mt-1 text-xs text-[var(--color-brand)] hover:underline"
              >
                <Navigation size={12} /> เปิดเส้นทางจากต้นทางไปปลายทาง
              </a>
            ) : null}
          </Row>

          <Row icon={Users} label="จำนวนผู้โดยสาร">
            {booking.passengerCount ? `${booking.passengerCount} คน` : <Muted>ไม่ได้ระบุ</Muted>}
          </Row>

          <Row icon={Car} label="รถ / คนขับ">
            <span className="block">{booking.carName ?? <Muted>ยังไม่กำหนดรถ</Muted>}</span>
            <span className="block text-[var(--color-ink-muted)]">
              {booking.driverName ?? 'ยังไม่กำหนดคนขับ'}
            </span>
          </Row>

          <Row icon={Wallet} label="ยอดเงิน">
            <span className="block tnum">
              {booking.amount != null ? formatBaht(booking.amount) : <Muted>ยังไม่ระบุราคา</Muted>}
            </span>
            {booking.depositAmount ? (
              <span className="block text-xs text-[var(--color-ink-muted)] tnum">
                มัดจำแล้ว {formatBaht(booking.depositAmount)}
                {booking.amount ? ` · คงเหลือ ${formatBaht(booking.amount - booking.depositAmount)}` : ''}
              </span>
            ) : null}
          </Row>

          {booking.trip?.startMileage ? (
            <Row icon={Car} label="เลขไมล์">
              <span className="tnum">
                เริ่มงาน {Number(booking.trip.startMileage).toLocaleString('th-TH')} กม.
                {booking.trip.endMileage
                  ? ` → จบงาน ${Number(booking.trip.endMileage).toLocaleString('th-TH')} กม.`
                  : ''}
              </span>
            </Row>
          ) : null}

          <Row icon={StickyNote} label="หมายเหตุ">
            {booking.notes ? (
              <span className="whitespace-pre-wrap">{booking.notes}</span>
            ) : (
              <Muted>ไม่มีหมายเหตุ</Muted>
            )}
          </Row>

          {/* ---- หลักฐานของงาน ----
               งานที่ปิดไปแล้วยังต้องเปิดดูย้อนหลังได้ เวลาลูกค้าทักมาเรื่องรอยขีดข่วน
               หรือเถียงเรื่องระยะทาง — ของพวกนี้ถ่ายไว้ตอนทำงานอยู่แล้ว แต่เดิมดูได้
               เฉพาะในขั้นตอนที่กำลังทำ พอจบงานก็ไม่มีที่ให้เปิดดูอีกเลย */}
          {evidence ? (
            <div className="border-t border-[var(--color-line)] pt-4 space-y-4">
              <div className="flex gap-1 border-b border-[var(--color-line)]">
                {EVIDENCE_TABS.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTab(t.key)}
                    className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${
                      tab === t.key
                        ? 'border-[var(--color-brand)] text-[var(--color-brand)]'
                        : 'border-transparent text-[var(--color-ink-soft)]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {tab === 'money' ? (
                <MoneyTab booking={booking} money={evidence.money} />
              ) : tab === 'photos' ? (
                <PhotoTab evidence={evidence} onPeek={setPeek} />
              ) : (
                <ContractTab contract={evidence.contract} onPeek={setPeek} />
              )}
            </div>
          ) : null}

          <Row icon={User} label="ผู้เปิดทริป">
            {booking.createdByName ? (
              <span className="block font-medium">{booking.createdByName}</span>
            ) : (
              <Muted>ไม่ทราบผู้เปิด</Muted>
            )}
            <span className="block text-xs text-[var(--color-ink-muted)]">
              บันทึกเมื่อ {formatDateTimeTh(booking.createdAt)}
              {booking.confirmedAt ? ` · ยืนยัน ${formatDateTimeTh(booking.confirmedAt)}` : ''}
            </span>
          </Row>
        </div>

        {peek ? (
          <SlipViewer
            href={peek.url}
            name={peek.name}
            label="หลักฐานของงาน"
            onClose={() => setPeek(null)}
          />
        ) : null}

        {actions || canManage ? (
          <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)] bg-[var(--color-surface)]">
            {/* แก้ไขและส่งแจ้งเตือนซ้ำอยู่ซ้ายมือ แยกจากปุ่มเดินงาน (รับงาน/เริ่ม/จบ)
                ทางขวา — สองกลุ่มนี้ทำคนละหน้าที่ ไม่ควรกดพลาดกัน */}
            {canManage ? (
              <span className="flex items-center gap-2 me-auto">
                {onEdit ? (
                  <button className="btn btn-ghost btn-sm whitespace-nowrap" onClick={onEdit}>
                    <PencilLine size={13} /> แก้ไขรายละเอียด
                  </button>
                ) : null}
                {booking.tripId ? (
                  <button
                    className="btn btn-ghost btn-sm whitespace-nowrap"
                    onClick={resend}
                    disabled={notifying}
                    title="ส่งข้อความทริปนี้เข้ากลุ่มอีกครั้ง ด้วยข้อมูลล่าสุด"
                  >
                    {notifying ? (
                      <LoaderCircle size={13} className="animate-spin" />
                    ) : (
                      <Bell size={13} />
                    )}
                    ส่งแจ้งเตือนอีกครั้ง
                  </button>
                ) : null}
              </span>
            ) : null}
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** แถบหลักฐานของงาน — เรียงตามที่คนเปิดดูบ่อยที่สุดก่อน */
const EVIDENCE_TABS = [
  { key: 'money', label: 'การรับเงิน' },
  { key: 'photos', label: 'รูป + เลขไมล์' },
  { key: 'contract', label: 'สัญญา' },
];

/** สรุปเงินของงาน — ตกลงเท่าไร รับมาแล้วเท่าไร เหลือเก็บอีกเท่าไร */
function MoneyTab({ booking, money }) {
  const amount = Number(booking.amount ?? 0);
  const deposit = Number(booking.depositAmount ?? 0);
  const paid = Number(booking.paidAmount ?? 0);
  /**
   * "รับมาแล้ว" = มัดจำ + ยอดที่บันทึกรับเพิ่ม
   *
   * ระบบเก็บสองช่องแยกกันเพราะมัดจำรับตอนจอง ส่วน paidAmount คือที่รับหลังจบงาน
   * — คนดูสนใจแค่ยอดรวมที่เข้ามาแล้วกับที่ยังค้าง จึงบวกให้ตรงนี้
   */
  const received = deposit + paid;
  const outstanding = Math.max(0, amount - received);

  return (
    <dl className="space-y-2 text-sm">
      <MoneyRow label="ราคาที่ตกลง" value={formatBaht(amount)} strong />
      <MoneyRow label="มัดจำที่รับแล้ว" value={deposit ? formatBaht(deposit) : '—'} />
      {paid ? <MoneyRow label="รับเพิ่มหลังจบงาน" value={formatBaht(paid)} /> : null}
      <MoneyRow
        label="คงเหลือต้องเก็บ"
        value={outstanding > 0 ? formatBaht(outstanding) : 'เก็บครบแล้ว'}
        tone={outstanding > 0 ? 'danger' : 'ok'}
      />

      {money?.actualCost != null || money?.netProfit != null ? (
        <div className="pt-2 mt-2 border-t border-[var(--color-line)] space-y-2">
          {money.actualCost != null ? (
            <MoneyRow label="ต้นทุนจริง" value={formatBaht(money.actualCost)} />
          ) : null}
          {money.netProfit != null ? (
            <MoneyRow label="กำไรของงานนี้" value={formatBaht(money.netProfit)} tone="ok" strong />
          ) : null}
        </div>
      ) : null}
    </dl>
  );
}

function MoneyRow({ label, value, tone, strong }) {
  const color =
    tone === 'danger'
      ? 'text-[var(--color-danger)]'
      : tone === 'ok'
        ? 'text-[var(--color-ok)]'
        : '';
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[var(--color-ink-muted)]">{label}</dt>
      <dd className={`tnum ${color} ${strong ? 'font-semibold' : ''}`}>{value}</dd>
    </div>
  );
}

/**
 * รูปก่อนเริ่มงานและตอนจบงาน คู่กับเลขไมล์ของแต่ละช่วง
 *
 * วางเลขไมล์ไว้ติดกับรูปหน้าปัดของช่วงเดียวกัน เพราะสองอย่างนี้ต้องอ่านคู่กัน —
 * ตัวเลขที่ไม่มีรูปยืนยันคือตัวเลขที่เถียงกันได้
 */
function PhotoTab({ evidence, onPeek }) {
  const sections = [
    {
      title: 'ก่อนเริ่มงาน',
      at: evidence.start?.at,
      mileage: evidence.start?.mileage,
      ocr: evidence.start?.mileageOcr,
      groups: [
        { label: 'หน้าปัดไมล์', urls: [evidence.start?.odometer].filter(Boolean) },
        { label: 'รอบคัน', urls: evidence.start?.exterior ?? [] },
        { label: 'ภายใน', urls: evidence.start?.interior ?? [] },
      ],
    },
    {
      title: 'ตอนจบงาน',
      at: evidence.end?.at,
      mileage: evidence.end?.mileage,
      ocr: evidence.end?.mileageOcr,
      groups: [
        { label: 'หน้าปัดไมล์', urls: [evidence.end?.odometer].filter(Boolean) },
        { label: 'รอบคัน', urls: evidence.end?.exterior ?? [] },
      ],
    },
  ];

  const distance =
    evidence.start?.mileage != null && evidence.end?.mileage != null
      ? Number(evidence.end.mileage) - Number(evidence.start.mileage)
      : null;

  return (
    <div className="space-y-4">
      {distance != null ? (
        <p className="text-sm">
          ระยะทางที่วิ่งจริง{' '}
          <span className="font-semibold tnum">{distance.toLocaleString('th-TH')} กม.</span>
          <span className="text-xs text-[var(--color-ink-muted)]"> (จากเลขไมล์ก่อน–หลัง)</span>
        </p>
      ) : null}

      {sections.map((s) => {
        const total = s.groups.reduce((n, g) => n + g.urls.length, 0);
        if (total === 0 && s.mileage == null) return null;
        return (
          <section key={s.title} className="space-y-2">
            <p className="text-sm font-semibold flex flex-wrap items-baseline gap-x-2">
              {s.title}
              {s.mileage != null ? (
                <span className="tnum text-[var(--color-ink-muted)] font-normal">
                  เลขไมล์ {Number(s.mileage).toLocaleString('th-TH')} กม.
                  {/* AI อ่านได้ต่างจากที่คนกรอก — บอกไว้ให้ตรวจซ้ำได้ ไม่ใช่ซ่อนไว้ */}
                  {s.ocr != null && Number(s.ocr) !== Number(s.mileage)
                    ? ` (AI อ่านได้ ${Number(s.ocr).toLocaleString('th-TH')})`
                    : ''}
                </span>
              ) : null}
              {s.at ? (
                <span className="text-xs text-[var(--color-ink-muted)] font-normal">
                  {formatDateTimeTh(s.at)}
                </span>
              ) : null}
            </p>

            {s.groups.map((g) =>
              g.urls.length === 0 ? null : (
                <div key={g.label}>
                  <p className="text-xs text-[var(--color-ink-muted)] mb-1">
                    {g.label} ({g.urls.length})
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {g.urls.map((url, i) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        key={url}
                        src={url}
                        alt={`${s.title} ${g.label} ${i + 1}`}
                        loading="lazy"
                        onClick={() => onPeek({ url, name: `${s.title} · ${g.label}` })}
                        className="w-20 h-20 rounded-lg object-cover border border-[var(--color-line)] cursor-zoom-in"
                      />
                    ))}
                  </div>
                </div>
              )
            )}
          </section>
        );
      })}

      {sections.every((s) => s.groups.every((g) => g.urls.length === 0)) ? (
        <Muted>งานนี้ไม่มีรูปที่ถ่ายไว้</Muted>
      ) : null}
    </div>
  );
}

/**
 * สัญญาฉบับเต็ม — หัวเอกสาร · ข้อมูลการเช่า · เงื่อนไขทุกหมวด · ลายเซ็นท้ายเอกสาร
 *
 * แสดงข้อความจาก termsSnapshot ที่เก็บไว้ตอนเซ็น ไม่ใช่เงื่อนไขเวอร์ชันปัจจุบัน —
 * เงื่อนไขถูกแก้ได้ทีหลัง (ค่า OT ค่าปรับ) ถ้าเอกสารย้อนหลังแสดงของใหม่ จะกลายเป็น
 * เอกสารที่ลูกค้าไม่เคยเห็นและไม่เคยตกลง ซึ่งใช้อ้างอิงไม่ได้เลย
 *
 * วางลายเซ็นไว้ท้ายเอกสารใต้ข้อความรับทราบ ตามลำดับที่ลูกค้าเห็นตอนเซ็นจริง
 */
function ContractTab({ contract, onPeek }) {
  if (!contract) {
    return <Muted>งานนี้ยังไม่มีสัญญาที่เซ็นไว้</Muted>;
  }

  const sections = Array.isArray(contract.terms?.sections) ? contract.terms.sections : [];
  const issuer = contract.issuer ?? {};

  return (
    <div className="space-y-3">
      <ContractActions contract={contract} />
      <div
        id="van-contract-sheet"
        className="rounded-xl border border-[var(--color-line)] bg-white text-slate-900 p-4 sm:p-6 space-y-5 text-[13px] leading-relaxed"
      >
      {/* ---- หัวเอกสาร ---- */}
      <header className="text-center space-y-1 pb-3 border-b border-slate-200">
        <p className="font-semibold text-base">{issuer.legalName || issuer.name || 'สัญญาเช่ารถพร้อมคนขับ'}</p>
        {issuer.address ? <p className="text-xs text-slate-500">{issuer.address}</p> : null}
        {issuer.taxId || issuer.phone ? (
          <p className="text-xs text-slate-500">
            {[
              /* สาขาต่อท้ายเลขผู้เสียภาษี — รูปแบบเดียวกับหัวเอกสารขาย
                 กรมสรรพากรกำหนดให้ระบุสาขาคู่กับเลขผู้เสียภาษีเสมอ */
              issuer.taxId
                ? `เลขประจำตัวผู้เสียภาษี ${issuer.taxId}${issuer.branchName ? ` (${issuer.branchName})` : ''}`
                : null,
              issuer.phone ? `โทร ${issuer.phone}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        ) : null}
        <h4 className="font-semibold pt-1">
          {contract.terms?.title ??
            `เงื่อนไขและข้อตกลงการใช้บริการเช่ารถพร้อมคนขับ (${CONTRACT_LABEL[contract.contractType] ?? contract.contractType})`}
        </h4>
      </header>

      {/* ---- ข้อมูลการเช่า ---- */}
      <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
        <DocField label="ผู้เช่า / ผู้ใช้บริการ" value={contract.customerName} />
        <DocField label="ประเภทการเดินทาง" value={CONTRACT_LABEL[contract.contractType] ?? contract.contractType} />
        <DocField
          label="ช่วงวันที่เช่า"
          value={
            contract.rentalStart
              ? `${formatDateTh(contract.rentalStart)}${
                  contract.rentalEnd && contract.rentalEnd !== contract.rentalStart
                    ? ` – ${formatDateTh(contract.rentalEnd)}`
                    : ''
                }${contract.totalDays ? ` (${contract.totalDays} วัน)` : ''}`
              : '—'
          }
        />
        <DocField label="จุดรับ" value={contract.pickupLocation || '—'} />
      </dl>

      {/* ---- เงื่อนไขทุกหมวด ---- */}
      {sections.length > 0 ? (
        <div className="space-y-4">
          {sections.map((sec) => (
            <section key={sec.heading}>
              <p className="font-semibold">{sec.heading}</p>
              <ol className="mt-1 ms-5 list-decimal space-y-1 text-slate-700">
                {(sec.items ?? []).map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      ) : (
        <p className="text-slate-500">สัญญาฉบับนี้ไม่ได้เก็บข้อความเงื่อนไขไว้</p>
      )}

      {/* ---- ข้อความรับทราบ + ลายเซ็นท้ายเอกสาร ---- */}
      {contract.terms?.acknowledgement ? (
        <p className="pt-3 border-t border-slate-200 text-slate-700">{contract.terms.acknowledgement}</p>
      ) : null}

      <div className="pt-2 flex flex-col items-center gap-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={contract.signature}
          alt="ลายเซ็นลูกค้า"
          onClick={() => onPeek({ url: contract.signature, name: 'ลายเซ็นในสัญญา' })}
          className="h-24 max-w-[16rem] object-contain cursor-zoom-in"
        />
        <span className="w-56 border-t border-slate-400" />
        <p className="font-medium">{contract.customerName}</p>
        <p className="text-xs text-slate-500">ผู้เช่า / ผู้ใช้บริการ</p>
        <p className="text-xs text-slate-500">เซ็นเมื่อ {formatDateTimeTh(contract.signedAt)}</p>
        {contract.witnessedBy ? (
          <p className="text-xs text-slate-500">พยาน: {contract.witnessedBy}</p>
        ) : null}
      </div>

      {/* สำเนาบัตรที่แนบเป็นหลักฐาน — อยู่ท้ายสุดเหมือนเอกสารแนบของสัญญากระดาษ */}
      {contract.idCardUrl ? (
        <div className="pt-3 border-t border-slate-200">
          <p className="text-xs text-slate-500 mb-1">สำเนาบัตรประชาชน / พาสปอร์ตที่แนบ</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={contract.idCardUrl}
            alt="สำเนาบัตรที่แนบกับสัญญา"
            onClick={() => onPeek({ url: contract.idCardUrl, name: 'สำเนาบัตรแนบสัญญา' })}
            className="w-28 h-28 object-cover rounded-lg border border-slate-200 cursor-zoom-in"
          />
        </div>
      ) : null}

      {contract.termsVersion ? (
        <p className="text-[11px] text-slate-400 text-end">เงื่อนไขเวอร์ชัน {contract.termsVersion}</p>
      ) : null}
      </div>
    </div>
  );
}

/**
 * ปุ่มพิมพ์และบันทึกรูปของสัญญา
 *
 * พิมพ์ใช้กล่องพิมพ์ของเบราว์เซอร์ (เลือกปลายทาง "Save as PDF" ได้) — เหตุผลเดียว
 * กับหน้าเอกสารขาย: ให้ผลภาษาไทยถูกต้องกว่าการเรนเดอร์ PDF ฝั่งเซิร์ฟเวอร์ และ
 * ไม่ต้องติดตั้ง headless browser เพิ่มบนเครื่องที่รันระบบ
 *
 * ตอนสั่งพิมพ์จะซ่อนทุกอย่างยกเว้นตัวสัญญา (ดู .printing-contract ใน globals.css)
 * — ไม่งั้นได้กระดาษที่มีแถบปุ่มกับพื้นหลังของหน้าต่างติดมาด้วย
 */
function ContractActions({ contract }) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const filename = `สัญญา-${contract.customerName ?? 'ลูกค้า'}.jpg`;

  async function makeImage() {
    setBusy(true);
    try {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      setPreview(
        await renderContractJpg({
          ...contract,
          contractTypeLabel: CONTRACT_LABEL[contract.contractType] ?? contract.contractType,
          rentalLabel: contract.rentalStart
            ? `${formatDateTh(contract.rentalStart)}${
                contract.rentalEnd && contract.rentalEnd !== contract.rentalStart
                  ? ` – ${formatDateTh(contract.rentalEnd)}`
                  : ''
              }${contract.totalDays ? ` (${contract.totalDays} วัน)` : ''}`
            : null,
          signedAtLabel: formatDateTimeTh(contract.signedAt),
        })
      );
    } catch (err) {
      toast.error(`สร้างรูปไม่สำเร็จ: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  function print() {
    document.body.classList.add('printing-contract');
    const cleanup = () => {
      document.body.classList.remove('printing-contract');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    // Safari บางรุ่นไม่ยิง afterprint — กันคลาสค้างไว้จนหน้าจอเพี้ยน
    setTimeout(cleanup, 3000);
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary btn-sm" onClick={print}>
          <Printer size={15} /> พิมพ์ / บันทึก PDF
        </button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={makeImage}>
          {busy ? <LoaderCircle size={15} className="animate-spin" /> : <ImageDown size={15} />}
          บันทึกเป็น JPG
        </button>
      </div>

      {preview ? (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-900/60 p-4" onClick={() => setPreview(null)}>
          <div
            className="flex flex-col w-full max-w-3xl max-h-[92dvh] rounded-2xl bg-[var(--color-surface)] shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--color-line)]">
              <div className="min-w-0">
                <h3 className="font-semibold truncate">ตัวอย่างไฟล์สัญญา</h3>
                <p className="text-xs text-[var(--color-ink-muted)] tnum">
                  {preview.width}×{preview.height} px
                </p>
              </div>
              <button className="btn btn-ghost btn-sm px-2" onClick={() => setPreview(null)} aria-label="ปิด">
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-slate-200 dark:bg-slate-800 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview.dataUrl} alt="ตัวอย่างสัญญา" className="w-full h-auto mx-auto shadow-lg" />
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--color-line)]">
              <button className="btn btn-ghost" onClick={() => setPreview(null)}>
                ปิด
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  saveJpg(preview.dataUrl, filename);
                  toast.success('บันทึกเป็นไฟล์ JPG แล้ว');
                }}
              >
                <Download size={15} /> ดาวน์โหลด
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** บรรทัดข้อมูลบนหัวสัญญา — ป้ายซ้าย ค่าขวา แบบเอกสารกระดาษ */
function DocField({ label, value }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-slate-500 shrink-0">{label}</dt>
      <dd className="font-medium break-words">{value}</dd>
    </div>
  );
}

const CONTRACT_LABEL = {
  metro: 'กรุงเทพฯ และปริมณฑล',
  provincial: 'ต่างจังหวัด',
};

function Row({ icon: Icon, label, children }) {
  return (
    <div className="flex gap-3">
      <span className="w-8 h-8 shrink-0 grid place-items-center rounded-lg bg-[var(--color-surface-muted)] text-[var(--color-ink-muted)]">
        <Icon size={15} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-[var(--color-ink-muted)]">{label}</p>
        <div className="text-sm">{children}</div>
      </div>
    </div>
  );
}

function Place({ place, fallback }) {
  if (!place.url) return <Muted>{fallback || 'ไม่ได้ระบุ'}</Muted>;
  return (
    <a
      href={place.url}
      target="_blank"
      rel="noreferrer"
      className="text-[var(--color-brand)] hover:underline break-all"
    >
      {place.kind === 'link' ? (fallback ?? 'เปิดแผนที่') : place.label}
    </a>
  );
}

function Muted({ children }) {
  return <span className="text-[var(--color-ink-muted)]">{children}</span>;
}
