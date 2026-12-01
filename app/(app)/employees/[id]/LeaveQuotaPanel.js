'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CalendarDays, LoaderCircle, Save, History } from 'lucide-react';
import { formatDateTh, formatDays } from '@/lib/thai';
import { LEAVE_STATUS_LABEL } from '@/lib/leave';

/**
 * โควต้าวันลาของพนักงานคนหนึ่ง + ประวัติการใช้
 *
 * ทั้งสองอย่างอยู่หน้าเดียวกันโดยตั้งใจ: เวลาฝ่ายบุคคลจะปรับโควต้าให้ใคร คำถามแรก
 * เสมอคือ "แล้วเขาใช้ไปเท่าไหร่แล้ว" การต้องสลับหน้าไปดูประวัติแล้วกลับมาทำให้
 * ตั้งค่าผิดง่าย
 *
 * ยอด "ใช้ไป" แก้ที่นี่ไม่ได้ — มันมาจากใบลาที่อนุมัติจริง แก้ตัวเลขตรงนี้ได้เมื่อไร
 * ยอดคงเหลือกับใบลาที่มีอยู่จะไม่ตรงกันโดยไม่มีร่องรอย
 */
export default function LeaveQuotaPanel({ employeeId }) {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/employees/${employeeId}/leave-balance?year=${year}`);
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'โหลดข้อมูลวันลาไม่สำเร็จ');
        return;
      }
      setData(body);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setLoading(false);
    }
  }, [employeeId, year]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) {
    return (
      <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-6">
        <LoaderCircle size={15} className="animate-spin" /> กำลังโหลดข้อมูลวันลา…
      </p>
    );
  }
  if (!data) return null;

  const years = [thisYear + 1, thisYear, thisYear - 1, thisYear - 2];

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-[var(--color-line)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <CalendarDays size={15} /> โควต้าวันลา
          </h3>
          <select
            className="select"
            style={{ width: 'auto' }}
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                ปี {y + 543}
              </option>
            ))}
          </select>
        </div>
        <p className="text-sm text-[var(--color-ink-muted)] mb-4">
          {data.canAdjust
            ? 'ตั้งโควต้าได้ทีละประเภท — ลาพักร้อนกำหนดช่วงวันที่ของรอบได้ ถ้าบริษัทไม่ได้นับตามปีปฏิทิน'
            : 'คุณมีสิทธิ์ดูอย่างเดียว — การปรับโควต้าต้องใช้สิทธิ์ “ปรับยอดวันลาคงเหลือ”'}
        </p>

        <ul className="space-y-2.5">
          {data.types.map((t) => (
            <QuotaRow
              key={t.leaveTypeId}
              employeeId={employeeId}
              year={year}
              type={t}
              canAdjust={data.canAdjust}
              onSaved={load}
            />
          ))}
        </ul>
      </section>

      <UsageHistory requests={data.requests} />
    </div>
  );
}

/** โควต้าหนึ่งประเภท — ดูค่าปัจจุบันได้ทันที กด "ตั้งค่า" เพื่อแก้ */
function QuotaRow({ employeeId, year, type, canAdjust, onSaved }) {
  const b = type.balance;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(() => ({
    totalQuota: String(b?.totalQuota ?? type.defaultQuota ?? 0),
    periodStart: b?.periodStart ? String(b.periodStart).slice(0, 10) : '',
    periodEnd: b?.periodEnd ? String(b.periodEnd).slice(0, 10) : '',
    note: b?.note ?? '',
  }));

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save() {
    setBusy(true);
    try {
      const res = await fetch(`/api/employees/${employeeId}/leave-balance`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          leaveTypeId: type.leaveTypeId,
          year,
          totalQuota: Number(form.totalQuota),
          periodStart: form.periodStart || null,
          periodEnd: form.periodEnd || null,
          note: form.note,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'บันทึกแล้ว');
      setEditing(false);
      await onSaved();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-md bg-[var(--color-surface-muted)] px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: type.colorHex }} />
        <span className="text-sm font-medium flex-1 min-w-32">{type.nameTh}</span>

        {!type.deductsBalance ? (
          <span className="badge badge-neutral">ไม่หักโควต้า</span>
        ) : b ? (
          <>
            <span className="text-sm tnum">
              เหลือ <strong>{formatDays(b.remaining)}</strong> วัน
            </span>
            <span className="text-xs text-[var(--color-ink-muted)] tnum">
              ใช้ไป {formatDays(b.used)} / {formatDays(b.totalQuota)}
            </span>
            {b.periodStart && b.periodEnd ? (
              <span className="badge badge-brand">
                {formatDateTh(b.periodStart)} – {formatDateTh(b.periodEnd)}
              </span>
            ) : (
              <span className="text-xs text-[var(--color-ink-muted)]">ตามปีปฏิทิน</span>
            )}
          </>
        ) : (
          <span className="badge badge-warn">ยังไม่ได้ตั้งโควต้า</span>
        )}

        {canAdjust && type.deductsBalance ? (
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing((v) => !v)}>
            {editing ? 'ปิด' : b ? 'แก้ไข' : 'ตั้งโควต้า'}
          </button>
        ) : null}
      </div>

      {editing ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="field mb-0">
            <label className="label">โควต้า (วัน)</label>
            <input
              type="number"
              step="0.5"
              min="0"
              className="input"
              value={form.totalQuota}
              onChange={set('totalQuota')}
            />
            {b ? (
              <p className="hint">
                ใช้ไปแล้ว {formatDays(b.used)} วัน — แก้โควต้าแล้วยอดคงเหลือจะกลายเป็น{' '}
                {formatDays(Math.max(0, Number(form.totalQuota || 0) - b.used))} วัน
              </p>
            ) : null}
          </div>

          <div className="field mb-0">
            <label className="label">หมายเหตุ</label>
            <input
              className="input"
              placeholder="เช่น ปรับเพิ่มตามอายุงานครบ 3 ปี"
              value={form.note}
              onChange={set('note')}
            />
          </div>

          <div className="field mb-0">
            <label className="label">รอบเริ่มวันที่</label>
            <input type="date" className="input" value={form.periodStart} onChange={set('periodStart')} />
          </div>

          <div className="field mb-0">
            <label className="label">ถึงวันที่</label>
            <input type="date" className="input" value={form.periodEnd} onChange={set('periodEnd')} />
            <p className="hint">
              เว้นว่างทั้งคู่ = ใช้ทั้งปีปฏิทิน · ใส่ไว้เมื่อรอบนับจากวันเริ่มงานของพนักงาน
            </p>
          </div>

          <div className="sm:col-span-2 flex justify-end gap-2">
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)} disabled={busy}>
              ยกเลิก
            </button>
            <button className="btn btn-primary btn-sm" onClick={save} disabled={busy}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />} บันทึก
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

const STATUS_TONE = {
  pending: 'badge-warn',
  approved: 'badge-ok',
  rejected: 'badge-danger',
  cancelled: 'badge-neutral',
};

/**
 * ประวัติการใช้วันลา
 *
 * ไม่กรองตามปีที่เลือกด้านบน — ประวัติทั้งหมดคือสิ่งที่คนตรวจอยากเห็น ส่วนโควต้า
 * เป็นของรายปี การผูกสองอย่างนี้เข้าด้วยกันจะทำให้ใบลาที่คร่อมปีหายไปจากทั้งสองปี
 */
function UsageHistory({ requests }) {
  if (requests.length === 0) {
    return (
      <section className="rounded-lg border border-[var(--color-line)] p-4">
        <h3 className="text-sm font-semibold flex items-center gap-2 mb-1">
          <History size={15} /> ประวัติการใช้วันลา
        </h3>
        <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่มีใบลาของพนักงานคนนี้</p>
      </section>
    );
  }

  return (
    <section className="rounded-lg border border-[var(--color-line)] p-4">
      <h3 className="text-sm font-semibold flex items-center gap-2 mb-3">
        <History size={15} /> ประวัติการใช้วันลา
        <span className="text-xs font-normal text-[var(--color-ink-muted)] tnum">
          {requests.length} ใบ
        </span>
      </h3>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>ประเภท</th>
              <th>ช่วงวันที่</th>
              <th className="num">จำนวนวัน</th>
              <th>สถานะ</th>
              <th>เหตุผล</th>
            </tr>
          </thead>
          <tbody>
            {requests.map((r) => (
              <tr key={r.id}>
                <td>
                  <span className="inline-flex items-center gap-1.5 text-sm">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: r.leaveType.colorHex }}
                    />
                    {r.leaveType.nameTh}
                  </span>
                </td>
                <td className="whitespace-nowrap text-sm">
                  {formatDateTh(r.startDate)}
                  {String(r.startDate).slice(0, 10) !== String(r.endDate).slice(0, 10)
                    ? ` – ${formatDateTh(r.endDate)}`
                    : ''}
                </td>
                <td className="num tnum">{formatDays(r.totalDays)}</td>
                <td>
                  <span className={`badge ${STATUS_TONE[r.status] ?? 'badge-neutral'}`}>
                    {LEAVE_STATUS_LABEL[r.status] ?? r.status}
                  </span>
                  {r.isManualEntry ? (
                    <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">
                      บันทึกย้อนหลัง
                    </span>
                  ) : null}
                </td>
                <td className="text-xs text-[var(--color-ink-muted)] max-w-56">
                  <span className="block truncate">{r.reason || '-'}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
