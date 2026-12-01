'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { CalendarDays, Info, LoaderCircle, Send, TriangleAlert } from 'lucide-react';
import { countWorkingDays, holidaySet, checkAdvanceNotice, advanceNoticeDaysOf } from '@/lib/leave';
import { formatDays, toISODate, formatDateTh } from '@/lib/thai';

/**
 * The leave form previews exactly what the server will compute — same
 * countWorkingDays() from lib/leave.js, same holiday set — so the day count and
 * the remaining-balance figure shown while typing match what gets saved. A form
 * that says "2 วัน" and then saves 4 is worse than no preview at all.
 */
export default function LeaveForm({ manual, leaveTypes, balances, employees, holidays, year, weeklyDaysOff }) {
  const router = useRouter();
  const today = toISODate(new Date());

  const [employeeId, setEmployeeId] = useState('');
  const [leaveTypeId, setLeaveTypeId] = useState(leaveTypes[0]?.id ?? '');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [isHalfDay, setIsHalfDay] = useState(false);
  const [halfDayPeriod, setHalfDayPeriod] = useState('morning');
  const [reason, setReason] = useState('');
  const [overrideNotice, setOverrideNotice] = useState(false);
  const [busy, setBusy] = useState(false);

  const holidays_ = useMemo(() => holidaySet(holidays, year), [holidays, year]);
  const selectedType = leaveTypes.find((t) => t.id === leaveTypeId);
  const balance = balances.find((b) => b.leaveTypeId === leaveTypeId);

  const totalDays = useMemo(
    // ต้องส่ง weeklyDaysOff ชุดเดียวกับฝั่งเซิร์ฟเวอร์ ไม่งั้นตัวเลขที่โชว์ในฟอร์ม
    // กับที่ระบบบันทึกจริงจะไม่ตรงกัน
    () => countWorkingDays(startDate, endDate, holidays_, { halfDay: isHalfDay, weeklyDaysOff }),
    [startDate, endDate, holidays_, isHalfDay]
  );

  const remaining = balance ? Number(balance.remaining) : null;
  const overQuota =
    selectedType?.deductsBalance && remaining != null && totalDays > remaining && !manual;

  const holidaysInRange = useMemo(() => {
    if (!startDate || !endDate) return [];
    const out = [];
    const cursor = new Date(startDate);
    const last = new Date(endDate);
    while (cursor <= last) {
      const iso = toISODate(cursor);
      if (holidays_.has(iso)) {
        const match = holidays.find((h) => {
          const d = new Date(h.holidayDate);
          return h.isRecurring
            ? `${year}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === iso
            : toISODate(d) === iso;
        });
        out.push({ iso, title: match?.title ?? 'วันหยุด' });
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    return out;
  }, [startDate, endDate, holidays_, holidays, year]);

  // กติกายื่นล่วงหน้า — คิดด้วยฟังก์ชันเดียวกับที่เซิร์ฟเวอร์ใช้ ข้อความจึงตรงกันเสมอ
  const notice = useMemo(
    () => checkAdvanceNotice(selectedType, startDate, new Date()),
    [selectedType, startDate]
  );
  // ผู้กรอกแทน (บริหาร/แอดมิน) ข้ามได้เมื่อกดยืนยัน เพราะเป็นการบันทึกเคสที่ตกลงกันไปแล้ว
  const noticeBlocks = !notice.ok && !(manual && overrideNotice);

  const needsAttachment =
    selectedType?.requiresAttachment &&
    (!selectedType.attachmentAfterDays || totalDays >= selectedType.attachmentAfterDays);

  async function handleSubmit(event) {
    event.preventDefault();
    if (manual && !employeeId) {
      toast.error('กรุณาเลือกพนักงาน');
      return;
    }
    if (totalDays <= 0) {
      toast.error('ช่วงวันที่เลือกไม่มีวันทำการ');
      return;
    }
    if (noticeBlocks) {
      toast.error(notice.message);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/leave', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          employeeId: manual ? employeeId : undefined,
          leaveTypeId,
          startDate,
          endDate: isHalfDay ? startDate : endDate,
          isHalfDay,
          halfDayPeriod,
          reason,
          ...(manual && overrideNotice ? { overrideAdvanceNotice: true } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        setBusy(false);
        return;
      }
      toast.success(manual ? 'บันทึกวันลาให้พนักงานแล้ว' : 'ส่งใบลาเรียบร้อย รอการอนุมัติ');
      router.push('/leave');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem] items-start">
      <div className="card">
        <div className="card-body space-y-4">
          {manual ? (
            <div className="field">
              <label className="label" htmlFor="employee">
                พนักงาน <span className="text-[var(--color-danger)]">*</span>
              </label>
              <select
                id="employee"
                className="select"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                required
              >
                <option value="">— เลือกพนักงาน —</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} · {emp.firstName} {emp.lastName}
                    {emp.department?.name ? ` (${emp.department.name})` : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="field">
            <label className="label" htmlFor="type">
              ประเภทการลา <span className="text-[var(--color-danger)]">*</span>
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              {leaveTypes.map((t) => {
                const b = balances.find((x) => x.leaveTypeId === t.id);
                const active = t.id === leaveTypeId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setLeaveTypeId(t.id)}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-start transition-colors ${
                      active
                        ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)]'
                        : 'border-[var(--color-line-strong)] hover:bg-[var(--color-surface-muted)]'
                    }`}
                  >
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: t.colorHex }} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium truncate">{t.nameTh}</span>
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        {t.deductsBalance
                          ? b
                            ? `เหลือ ${formatDays(b.remaining)} วัน`
                            : 'ยังไม่ตั้งโควต้า'
                          : 'ไม่หักโควต้า'}
                      </span>
                      {advanceNoticeDaysOf(t) > 0 ? (
                        <span className="block text-xs text-[var(--color-warn)]">
                          ต้องยื่นล่วงหน้า {advanceNoticeDaysOf(t)} วัน
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isHalfDay}
              onChange={(e) => setIsHalfDay(e.target.checked)}
              className="w-4 h-4 accent-[var(--color-brand)]"
            />
            ลาครึ่งวัน
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="field">
              <label className="label" htmlFor="start">
                {isHalfDay ? 'วันที่ลา' : 'วันเริ่มลา'} <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input
                id="start"
                type="date"
                className="input"
                value={startDate}
                required
                // กันเลือกวันที่ยื่นไม่ทันตั้งแต่ในปฏิทิน — ผู้กรอกแทนยังเลือกย้อนหลังได้
                min={!manual && notice.earliestDate ? notice.earliestDate : undefined}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  if (e.target.value > endDate) setEndDate(e.target.value);
                }}
              />
              {notice.requiredDays > 0 ? (
                <p className="hint">
                  {selectedType?.nameTh} ต้องทำรายการล่วงหน้าอย่างน้อย {notice.requiredDays} วัน — เร็วที่สุดคือ{' '}
                  {formatDateTh(notice.earliestDate)}
                </p>
              ) : null}
            </div>

            {isHalfDay ? (
              <div className="field">
                <label className="label" htmlFor="period">
                  ช่วงเวลา
                </label>
                <select
                  id="period"
                  className="select"
                  value={halfDayPeriod}
                  onChange={(e) => setHalfDayPeriod(e.target.value)}
                >
                  <option value="morning">ครึ่งวันเช้า</option>
                  <option value="afternoon">ครึ่งวันบ่าย</option>
                </select>
              </div>
            ) : (
              <div className="field">
                <label className="label" htmlFor="end">
                  วันสิ้นสุด <span className="text-[var(--color-danger)]">*</span>
                </label>
                <input
                  id="end"
                  type="date"
                  className="input"
                  value={endDate}
                  min={startDate}
                  required
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="field">
            <label className="label" htmlFor="reason">
              เหตุผล
            </label>
            <textarea
              id="reason"
              className="textarea"
              placeholder="เช่น พาครอบครัวไปต่างจังหวัด / ไปพบแพทย์ตามนัด"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <p className="hint">ผู้อนุมัติจะเห็นข้อความนี้ในใบลาและในแจ้งเตือน LINE</p>
          </div>

          {!notice.ok ? (
            <div className="rounded-lg px-3 py-2.5 bg-[var(--color-danger-soft)] text-[var(--color-danger)] space-y-2">
              <p className="flex gap-2 text-sm">
                <TriangleAlert size={16} className="mt-0.5 shrink-0" />
                <span>{notice.message}</span>
              </p>
              {manual ? (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={overrideNotice}
                    onChange={(e) => setOverrideNotice(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-[var(--color-danger)]"
                  />
                  ยืนยันข้ามกติกาล่วงหน้า {notice.requiredDays} วัน — บันทึกเคสที่ตกลงกันไปแล้ว
                </label>
              ) : null}
            </div>
          ) : null}

          {needsAttachment ? (
            <p className="flex gap-2 text-sm rounded-lg px-3 py-2 bg-[var(--color-warn-soft)] text-[var(--color-warn)]">
              <Info size={16} className="mt-0.5 shrink-0" />
              <span>
                การลาประเภทนี้ตั้งแต่ {selectedType.attachmentAfterDays ?? 1} วันขึ้นไป
                ต้องแนบใบรับรองแพทย์ — แนบไฟล์ได้ที่หน้ารายละเอียดใบลาหลังส่ง
              </span>
            </p>
          ) : null}
        </div>
      </div>

      {/* ---- Live summary ---- */}
      <aside className="card lg:sticky lg:top-20">
        <div className="card-header">
          <h3 className="card-title flex items-center gap-2">
            <CalendarDays size={16} /> สรุปก่อนส่ง
          </h3>
        </div>
        <div className="card-body space-y-3 text-sm">
          <Row label="ประเภท" value={selectedType?.nameTh ?? '-'} />
          <Row
            label="จำนวนวันทำการ"
            value={<span className="font-semibold text-base">{formatDays(totalDays)} วัน</span>}
          />
          {selectedType?.deductsBalance ? (
            <>
              <Row label="คงเหลือปัจจุบัน" value={remaining != null ? `${formatDays(remaining)} วัน` : 'ยังไม่ตั้งโควต้า'} />
              <Row
                label="คงเหลือหลังอนุมัติ"
                value={
                  remaining != null ? (
                    <span className={overQuota ? 'text-[var(--color-danger)] font-semibold' : ''}>
                      {formatDays(remaining - totalDays)} วัน
                    </span>
                  ) : (
                    '-'
                  )
                }
              />
            </>
          ) : (
            <p className="text-xs text-[var(--color-ink-muted)]">ประเภทนี้ไม่หักยอดคงเหลือ</p>
          )}

          {holidaysInRange.length > 0 ? (
            <div className="rounded-lg bg-[var(--color-surface-muted)] p-2.5">
              <p className="text-xs font-medium mb-1">ไม่นับวันหยุดในช่วงนี้</p>
              <ul className="space-y-0.5">
                {holidaysInRange.map((h) => (
                  <li key={h.iso} className="text-xs text-[var(--color-ink-muted)]">
                    {formatDateTh(h.iso)} — {h.title}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {overQuota ? (
            <p className="flex gap-2 text-xs rounded-lg px-2.5 py-2 bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
              <TriangleAlert size={14} className="mt-0.5 shrink-0" />
              วันลาคงเหลือไม่พอ ระบบจะไม่รับใบลานี้
            </p>
          ) : null}

          <div className="divider" />

          <button
            type="submit"
            className="btn btn-primary w-full"
            disabled={busy || overQuota || totalDays <= 0 || noticeBlocks}
          >
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={15} />}
            {manual ? 'บันทึกวันลา' : 'ส่งใบลา'}
          </button>
          <Link href="/leave" className="btn btn-ghost btn-sm w-full">
            ยกเลิก
          </Link>
        </div>
      </aside>
    </form>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[var(--color-ink-muted)]">{label}</span>
      <span className="text-end">{value}</span>
    </div>
  );
}
