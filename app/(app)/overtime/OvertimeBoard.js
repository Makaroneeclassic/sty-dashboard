'use client';

import DeleteRecordButton from '@/components/DeleteRecordButton';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { X, Ban, LoaderCircle, Plus, Timer, TriangleAlert, Info, PencilLine, Car, Wallet } from 'lucide-react';
import { StatusBadge, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTh, timeAgoTh } from '@/lib/thai';
import {
  calcHours,
  computeOvertime,
  computeAllowance,
  OVERTIME_KINDS,
  OVERTIME_STATUS_LABEL,
  formatPeriodTh,
} from '@/lib/payroll';

/**
 * แถบบนฟอร์มยื่น — ใบหนึ่งเป็นอย่างเดียว
 *
 * OT ขับรถคิดจากเรทพิเศษของพนักงาน · OT ทั่วไปคิดจากเงินเดือนตามตัวคูณ · เบี้ยเลี้ยง
 * แยกใบของตัวเอง ผู้อนุมัติจึงเห็นชัดว่ากำลังอนุมัติค่าอะไร
 */
const FORM_MODES = [
  { key: 'driving', label: 'OT ปฏิบัติงานขับรถ', icon: Car },
  { key: 'general', label: 'OT ทั่วไป', icon: Timer, hint: 'ไม่ใช่งานขับรถ' },
  { key: 'allowance', label: 'เบิกเบี้ยเลี้ยง', icon: Wallet },
];

/** ใบเบี้ยเลี้ยงล้วน — ไม่มีเวลาและชั่วโมง */
const isAllowanceOnly = (row) => !row.startTime && Number(row.hours) === 0;

const TABS = [
  { key: 'pending', label: 'รอยืนยัน' },
  { key: 'approved', label: 'ยืนยันแล้ว' },
  { key: 'paid', label: 'จ่ายแล้ว' },
  { key: 'rejected', label: 'ไม่อนุมัติ' },
  { key: 'all', label: 'ทั้งหมด' },
];

/**
 * ฟอร์มยื่น OT + ตารางรายการ + ปุ่มยืนยันของแอดมิน
 *
 * ฟอร์มคำนวณด้วย computeOvertime() ตัวเดียวกับที่ API ใช้ ตัวเลขชั่วโมง จำนวนเงิน
 * และรอบเงินเดือนที่แสดงตอนกรอกจึงตรงกับที่บันทึกจริงเสมอ รวมถึงคำเตือน preroll
 * เมื่อเลือกวันที่เลยวันตัดรอบ
 */
export default function OvertimeBoard({
  canDelete = false,
  status,
  requests,
  counts,
  company,
  employees,
  myBaseSalary,
  myAllowanceRate,
  myOtFlatEnabled,
  myOtFlatRate,
  canApprove,
  canEntryForOthers,
  hasEmployeeRecord,
}) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(false);

  const countBy = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
  const total = counts.reduce((s, c) => s + c._count._all, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto">
          {TABS.map((tab) => {
            const active = status === tab.key;
            const n = tab.key === 'all' ? total : (countBy[tab.key] ?? 0);
            return (
              <Link
                key={tab.key}
                href={`/overtime?status=${tab.key}`}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[var(--color-brand-soft)] text-[var(--color-brand)]'
                    : 'text-[var(--color-ink-soft)] hover:bg-[var(--color-surface-muted)]'
                }`}
              >
                {tab.label}
                <span className="ms-1.5 text-xs text-[var(--color-ink-muted)] tnum">{n}</span>
              </Link>
            );
          })}
        </div>

        <button className="btn btn-primary btn-sm" onClick={() => setShowForm((v) => !v)}>
          <Plus size={15} /> เบิก OT / เบี้ยเลี้ยง
        </button>
      </div>

      {showForm ? (
        <OvertimeForm
          company={company}
          employees={employees}
          myBaseSalary={myBaseSalary}
          myAllowanceRate={myAllowanceRate}
          myOtFlatEnabled={myOtFlatEnabled}
          myOtFlatRate={myOtFlatRate}
          canEntryForOthers={canEntryForOthers}
          hasEmployeeRecord={hasEmployeeRecord}
          onDone={() => {
            setShowForm(false);
            router.refresh();
          }}
          onCancel={() => setShowForm(false)}
        />
      ) : null}

      <div className="card">
        {requests.length === 0 ? (
          <EmptyState
            icon="Timer"
            title="ยังไม่มีใบเบิก OT ในสถานะนี้"
            description="กดปุ่ม “เบิก OT” เพื่อยื่นใบแรก ระบบจะคำนวณชั่วโมงและจำนวนเงินให้อัตโนมัติ"
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {canApprove ? <th>พนักงาน</th> : null}
                  <th>วันที่ทำงาน</th>
                  <th>ช่วงเวลา</th>
                  <th className="num">ชั่วโมง</th>
                  <th>ประเภท</th>
                  <th className="num">จำนวนเงิน</th>
                  <th>รอบเงินเดือน</th>
                  <th>รายละเอียดงาน</th>
                  <th>สถานะ</th>
                  {canApprove ? <th /> : null}
                  {canDelete ? <th style={{ width: '2.5rem' }} /> : null}
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <Row key={r.id} row={r} canApprove={canApprove} canDelete={canDelete} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
        ระบบตัดรอบทุกวันที่ {company?.payrollCutoffDay ?? 25} ของเดือน —
        ทำงานวันที่ {(company?.payrollCutoffDay ?? 25) + 1} ขึ้นไปจะถูกยกไปคิดในรอบเดือนถัดไปโดยอัตโนมัติ
        · OT ต้องได้รับการยืนยันจากแอดมินก่อนจึงจะถูกดึงเข้าสลิปเงินเดือน
      </p>
    </div>
  );
}

function Row({ row, canApprove, canDelete }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [reviewing, setReviewing] = useState(false);

  const who = row.employee?.nickname || `${row.employee?.firstName ?? ''} ${row.employee?.lastName ?? ''}`.trim();
  const kind = OVERTIME_KINDS.find((k) => k.key === row.kind);
  const allowanceOnly = isAllowanceOnly(row);

  async function send(action, extra = {}) {
    setBusy(action);
    try {
      const res = await fetch(`/api/overtime/${row.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ดำเนินการไม่สำเร็จ');
        return;
      }
      toast.success(
        action === 'approve'
          ? 'ยืนยัน OT แล้ว — จะเข้ารอบเงินเดือนถัดไป'
          : action === 'reject'
            ? 'บันทึกการไม่อนุมัติแล้ว'
            : action === 'revise'
              ? 'บันทึกการแก้ไขแล้ว — ใบยังรอยืนยันอยู่'
              : 'ยกเลิกแล้ว'
      );
      setRejecting(false);
      setReviewing(false);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <tr>
        {canApprove ? (
          <td>
            <span className="font-medium">{who}</span>
            <span className="block text-xs text-[var(--color-ink-muted)]">{row.employee?.employeeCode}</span>
          </td>
        ) : null}
        <td className="whitespace-nowrap">{formatDateTh(row.workDate)}</td>
        <td className="whitespace-nowrap tnum">
          {allowanceOnly ? '—' : `${row.startTime}–${row.endTime}`}
          {row.breakMinutes > 0 ? (
            <span className="block text-xs text-[var(--color-ink-muted)]">พัก {row.breakMinutes} นาที</span>
          ) : null}
          {/* ใบที่ถูกแก้ต้องเห็นของเดิมคู่กันเสมอ — พนักงานที่เห็นแต่ตัวเลขใหม่
              จะนึกว่าตัวเองกรอกผิดเอง แล้วไม่มีทางรู้ว่าใครแก้และแก้ทำไม */}
          {row.revisedAt && row.originalStartTime ? (
            <span className="block text-xs text-[var(--color-warn)]">
              เดิม {row.originalStartTime}–{row.originalEndTime}
            </span>
          ) : null}
        </td>
        <td className="num tnum">
          {Number(row.hours)}
          {row.revisedAt && row.originalHours != null ? (
            <span className="block text-xs font-normal text-[var(--color-warn)] line-through">
              {Number(row.originalHours)}
            </span>
          ) : null}
        </td>
        <td>
          {allowanceOnly ? (
            <span className="badge badge-neutral">เบี้ยเลี้ยง</span>
          ) : (
            <>
              <span className={`badge ${row.kind === 'driving' ? 'badge-info' : 'badge-neutral'}`}>{kind?.labelTh ?? row.kind}</span>
              <span className="block text-xs text-[var(--color-ink-muted)] mt-0.5">
                {row.kind === 'driving' ? `${formatBaht(row.hourlyRate)}/ชม.` : `×${Number(row.multiplier)}`}
              </span>
            </>
          )}
        </td>
        {/* แสดงยอดรวมของใบ พร้อมแยกให้เห็นว่ามีเบี้ยเลี้ยงปนอยู่เท่าไหร่ —
            ผู้อนุมัติต้องรู้ว่ากำลังอนุมัติค่าอะไรบ้าง ไม่ใช่เห็นแค่ยอดก้อนเดียว */}
        <td className="num tnum font-medium">
          {formatBaht(Number(row.amount) + Number(row.allowanceAmount ?? 0))}
          {Number(row.allowanceAmount ?? 0) > 0 ? (
            <span className="block text-xs font-normal text-[var(--color-ink-muted)]">
              OT {formatBaht(row.amount)} · เบี้ยเลี้ยง {formatBaht(row.allowanceAmount)}
              {Number(row.allowanceDays) > 0 ? ` (${Number(row.allowanceDays)} วัน)` : ''}
            </span>
          ) : null}
        </td>
        <td className="whitespace-nowrap">
          {formatPeriodTh(row.payrollPeriod)}
          {row.isPreroll ? (
            <span className="block badge badge-warn mt-0.5" title="วันที่ทำงานเลยวันตัดรอบ จึงยกไปรอบถัดไป">
              ยกรอบ (preroll)
            </span>
          ) : null}
          {row.lateFromPeriod ? (
            <span
              className="block badge badge-danger mt-0.5"
              title={`งานของรอบ ${formatPeriodTh(row.lateFromPeriod)} ซึ่งปิดไปแล้ว — ฝ่ายบุคคลพิจารณาก่อนยืนยัน`}
            >
              เบิกย้อนหลัง (งานรอบ {formatPeriodTh(row.lateFromPeriod)})
            </span>
          ) : null}
        </td>
        <td className="max-w-64">
          <span className="block truncate text-[var(--color-ink-soft)]" title={row.reason}>
            {row.reason}
          </span>
          {row.projectRef ? (
            <span className="block text-xs text-[var(--color-ink-muted)]">งาน: {row.projectRef}</span>
          ) : null}
          {row.revisedAt ? (
            <span className="block text-xs text-[var(--color-warn)]" title={row.revisedNote ?? ''}>
              ผู้ตรวจแก้{row.revisedBy?.fullName ? ` โดย ${row.revisedBy.fullName}` : ''}
              {row.revisedNote ? `: ${row.revisedNote}` : ''}
            </span>
          ) : null}
        </td>
        <td>
          <StatusBadge status={statusTone(row.status)} label={OVERTIME_STATUS_LABEL[row.status]} />
          {row.approvedBy ? (
            <span className="block text-[0.6875rem] text-[var(--color-ink-muted)] mt-0.5">
              โดย {row.approvedBy.fullName}
            </span>
          ) : null}
          <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">
            ยื่น {timeAgoTh(row.createdAt)}
          </span>
        </td>
        {canApprove ? (
          <td>
            {row.status === 'pending' ? (
              <span className="flex items-center gap-1">
                <button
                  className="btn btn-primary btn-sm px-2"
                  title="ตรวจ — ดูเวลา แก้ถ้าคลาด แล้วยืนยัน"
                  onClick={() => {
                    setReviewing((v) => !v);
                    setRejecting(false);
                  }}
                  disabled={Boolean(busy)}
                >
                  <PencilLine size={14} />
                </button>
                <button
                  className="btn btn-secondary btn-sm px-2"
                  title="ไม่อนุมัติ"
                  onClick={() => {
                    setRejecting((v) => !v);
                    setReviewing(false);
                  }}
                  disabled={Boolean(busy)}
                >
                  <X size={14} />
                </button>
              </span>
            ) : row.status === 'approved' ? (
              <button
                className="btn btn-ghost btn-sm px-2 text-[var(--color-danger)]"
                title="ยกเลิกใบนี้"
                onClick={() => {
                  if (confirm('ยกเลิกใบเบิก OT นี้? ใบจะไม่ถูกนำไปคิดในรอบเงินเดือน')) send('cancel');
                }}
                disabled={Boolean(busy)}
              >
                <Ban size={14} />
              </button>
            ) : null}
          </td>
        ) : null}
        {canDelete ? (
          <td className="text-end">
            <DeleteRecordButton type="overtime_request" id={row.id} name="ใบเบิก OT นี้" />
          </td>
        ) : null}
      </tr>

      {reviewing ? (
        <tr>
          <td
            colSpan={8 + (canApprove ? 1 : 0) + (canDelete ? 1 : 0)}
            className="bg-[var(--color-surface-muted)]"
          >
            <ReviewPanel row={row} busy={busy} onSend={send} onClose={() => setReviewing(false)} />
          </td>
        </tr>
      ) : null}

      {rejecting ? (
        // colSpan ต้องนับคอลัมน์ปุ่มลบด้วย ไม่งั้นแถวเหตุผลจะสั้นกว่าตารางหนึ่งช่อง
        <tr>
          <td
            colSpan={8 + (canApprove ? 1 : 0) + (canDelete ? 1 : 0)}
            className="bg-[var(--color-surface-muted)]"
          >
            <div className="flex flex-wrap items-end gap-2 py-1">
              <div className="field flex-1 min-w-64">
                <label className="label">เหตุผลที่ไม่อนุมัติ</label>
                <input
                  className="input"
                  placeholder="เช่น งานนี้อยู่ในเวลางานปกติ ไม่เข้าเกณฑ์ OT"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => setRejecting(false)}>
                ปิด
              </button>
              <button
                className="btn btn-danger btn-sm"
                onClick={() => {
                  if (!reason.trim()) {
                    toast.error('กรุณาระบุเหตุผล');
                    return;
                  }
                  send('reject', { reason });
                }}
                disabled={busy === 'reject'}
              >
                ยืนยันไม่อนุมัติ
              </button>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

/**
 * แถบตรวจใบ OT — ผู้ตรวจแก้เวลาและชั่วโมงแล้วยืนยันได้ในที่เดียว
 *
 * ยอดใหม่คิดจากตัวคูณและค่าจ้างรายชั่วโมงที่ snapshot ไว้ในใบตั้งแต่ตอนยื่น
 * ไม่ใช่คิดจากเงินเดือนปัจจุบันของพนักงาน — ใบที่ยื่นไว้เดือนก่อนแล้วเพิ่งมาตรวจ
 * จึงไม่เปลี่ยนยอดตามการขึ้นเงินเดือนที่เกิดขึ้นทีหลัง
 *
 * ช่อง "ชั่วโมงที่จ่าย" เว้นว่างไว้ = ใช้ตามเวลาที่กรอก ใส่เองเมื่อชั่วโมงที่ตกลงจ่าย
 * ไม่เท่ากับเวลาที่อยู่จริง (ตกลงกันไว้ 3 ชม. แต่กดออกตอนสามทุ่มครึ่ง)
 */
function ReviewPanel({ row, busy, onSend, onClose }) {
  const [form, setForm] = useState(() => {
    // ใบที่เคยถูกกำหนดชั่วโมงเองมาก่อน ต้องเติมค่านั้นกลับมาให้เห็น ไม่ใช่ปล่อยว่าง
    // — ปล่อยว่างแปลว่า "คิดตามเวลา" ซึ่งจะลบสิ่งที่ผู้ตรวจคนก่อนตั้งใจไว้ทิ้งเงียบ ๆ
    const fromTime = calcHours(row.startTime, row.endTime, Number(row.breakMinutes ?? 0));
    return {
      startTime: row.startTime ?? '',
      endTime: row.endTime ?? '',
      breakMinutes: String(Number(row.breakMinutes ?? 0)),
      hours: Number(row.hours) === fromTime ? '' : String(Number(row.hours)),
      note: '',
    };
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const fromTime = calcHours(form.startTime, form.endTime, Number(form.breakMinutes) || 0);
  const hours = form.hours === '' ? fromTime : Number(form.hours) || 0;
  const amount = Math.round(hours * Number(row.multiplier) * Number(row.hourlyRate) * 100) / 100;
  const changed =
    form.startTime !== row.startTime ||
    form.endTime !== row.endTime ||
    Number(form.breakMinutes) !== Number(row.breakMinutes) ||
    hours !== Number(row.hours);

  function submit(action) {
    /**
     * ใบที่ตรวจแล้วถูกต้องอยู่แล้ว = ยืนยันเฉย ๆ ไม่ต้องกรอกเหตุผล
     *
     * เหตุผลบังคับกรอกเฉพาะตอนที่ตัวเลขถูกเปลี่ยน เพราะสิ่งที่พนักงานต้องการรู้คือ
     * "ทำไมได้ไม่เท่าที่ยื่น" ไม่ใช่ "ทำไมถึงได้ตามที่ยื่น"
     */
    if (!changed) {
      if (action === 'revise') {
        toast.error('ยังไม่ได้แก้อะไร');
        return;
      }
      onSend('approve');
      return;
    }
    if (form.note.trim().length < 5) {
      toast.error('กรุณาระบุเหตุผลที่แก้ไข');
      return;
    }
    onSend(action, {
      edit: {
        startTime: form.startTime,
        endTime: form.endTime,
        breakMinutes: Number(form.breakMinutes) || 0,
        hours: form.hours === '' ? undefined : Number(form.hours),
        note: form.note.trim(),
      },
    });
  }

  // ใบเบี้ยเลี้ยงไม่มีเวลาให้แก้ — ตรวจแล้วยืนยันหรือไม่อนุมัติเท่านั้น
  if (isAllowanceOnly(row)) {
    return (
      <div className="py-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          เบี้ยเลี้ยง {Number(row.allowanceDays)} วัน × {formatBaht(row.allowanceRate)} ={' '}
          <strong>{formatBaht(row.allowanceAmount)}</strong>
        </p>
        <span className="flex items-center gap-1">
          <button className="btn btn-ghost btn-sm" onClick={onClose} disabled={Boolean(busy)}>
            ปิด
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => onSend('approve')} disabled={Boolean(busy)}>
            {busy === 'approve' ? <LoaderCircle size={14} className="animate-spin" /> : 'ยืนยันตามที่ยื่น'}
          </button>
        </span>
      </div>
    );
  }

  return (
    <div className="py-2 space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="field w-28">
          <label className="label">เวลาเริ่ม</label>
          <input className="input" type="time" value={form.startTime} onChange={set('startTime')} />
        </div>
        <div className="field w-28">
          <label className="label">เวลาเลิก</label>
          <input className="input" type="time" value={form.endTime} onChange={set('endTime')} />
        </div>
        <div className="field w-24">
          <label className="label">พัก (นาที)</label>
          <input className="input" type="number" min="0" step="5" value={form.breakMinutes} onChange={set('breakMinutes')} />
        </div>
        <div className="field w-32">
          <label className="label">ชั่วโมงที่จ่าย</label>
          <input
            className="input"
            type="number"
            min="0"
            step="0.5"
            placeholder={String(fromTime)}
            value={form.hours}
            onChange={set('hours')}
          />
        </div>
        <div className="field flex-1 min-w-56">
          <label className="label">เหตุผลที่แก้ไข</label>
          <input
            className="input"
            placeholder="เช่น หักเวลาพัก 1 ชม. ตามที่ตกลงกันไว้"
            value={form.note}
            onChange={set('note')}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--color-ink-muted)]">
          จากเวลาที่กรอก {fromTime} ชม.
          {form.hours !== '' && hours !== fromTime ? (
            <span className="text-[var(--color-warn)]"> · กำหนดจ่ายเอง {hours} ชม.</span>
          ) : null}
          {' · '}ยอดใหม่ <strong className="text-[var(--color-ink)]">{formatBaht(amount)}</strong>
          {' '}(เดิม {formatBaht(row.amount)} จาก {Number(row.hours)} ชม. {row.startTime}–{row.endTime})
          {Number(row.allowanceAmount ?? 0) > 0 ? ' · เบี้ยเลี้ยงไม่เปลี่ยน' : ''}
        </p>
        <span className="flex items-center gap-1">
          <button className="btn btn-ghost btn-sm" onClick={onClose} disabled={Boolean(busy)}>
            ปิด
          </button>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => submit('revise')}
            disabled={Boolean(busy) || !changed}
            title={changed ? 'บันทึกไว้ก่อน ใบยังอยู่ในรอยืนยัน' : 'ยังไม่ได้แก้อะไร'}
          >
            {busy === 'revise' ? <LoaderCircle size={14} className="animate-spin" /> : 'บันทึกการแก้ไข'}
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => submit('approve')} disabled={Boolean(busy)}>
            {busy === 'approve' ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : changed ? (
              'แก้ไขและยืนยัน'
            ) : (
              'ยืนยันตามที่ยื่น'
            )}
          </button>
        </span>
      </div>
    </div>
  );
}

function statusTone(status) {
  return { pending: 'pending', approved: 'approved', rejected: 'rejected', cancelled: 'cancelled', paid: 'paid' }[status] ?? status;
}

// -----------------------------------------------------------------------------

function OvertimeForm({
  company,
  employees,
  myBaseSalary,
  myAllowanceRate,
  myOtFlatEnabled,
  myOtFlatRate,
  canEntryForOthers,
  hasEmployeeRecord,
  onDone,
  onCancel,
}) {
  const [mode, setMode] = useState('general');
  const [form, setForm] = useState({
    employeeId: '',
    workDate: new Date().toISOString().slice(0, 10),
    startTime: '18:00',
    endTime: '21:00',
    breakMinutes: 0,
    kind: 'workday_ot',
    reason: '',
    location: '',
    projectRef: '',
    // ใช้เฉพาะแถบเบิกเบี้ยเลี้ยง
    allowanceDays: 1,
  });
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const targetSalary = useMemo(() => {
    if (form.employeeId) {
      const emp = employees.find((e) => e.id === form.employeeId);
      return emp?.baseSalary == null ? null : Number(emp.baseSalary);
    }
    return myBaseSalary;
  }, [form.employeeId, employees, myBaseSalary]);

  /**
   * อัตราเบี้ยเลี้ยงของคนที่กำลังเบิก — มาจากข้อมูลการจ้าง ไม่ให้พิมพ์เอง
   *
   * ผู้ยื่นกรอกได้แค่ "กี่วัน" ส่วนอัตราต่อวันเป็นค่าที่ฝ่ายบุคคลตั้งไว้ — ไม่งั้น
   * ใครก็ใส่ตัวเลขอะไรก็ได้ แล้วผู้อนุมัติต้องมานั่งจำว่าใครได้เท่าไหร่
   */
  const allowanceRate = useMemo(() => {
    if (form.employeeId) {
      const emp = employees.find((e) => e.id === form.employeeId);
      return emp?.allowanceRate == null ? 0 : Number(emp.allowanceRate);
    }
    return Number(myAllowanceRate ?? 0);
  }, [form.employeeId, employees, myAllowanceRate]);

  /**
   * ข้อมูลเรท OT พิเศษของคนที่กำลังเบิก — ส่งเข้า computeOvertime ตัวเดียวกับที่ API ใช้
   * ตัวเลขที่เห็นตอนกรอกจึงตรงกับที่ถูกบันทึกเสมอ
   */
  const targetOtFlat = useMemo(() => {
    if (form.employeeId) {
      const emp = employees.find((e) => e.id === form.employeeId);
      return { otFlatEnabled: emp?.otFlatEnabled, otFlatRate: emp?.otFlatRate };
    }
    return { otFlatEnabled: myOtFlatEnabled, otFlatRate: myOtFlatRate };
  }, [form.employeeId, employees, myOtFlatEnabled, myOtFlatRate]);

  const isAllowance = mode === 'allowance';
  const isDriving = mode === 'driving';
  const flatRate = targetOtFlat.otFlatEnabled ? Number(targetOtFlat.otFlatRate ?? 0) : 0;
  const kind = isDriving ? 'driving' : form.kind;

  const allowance = useMemo(
    () => computeAllowance({ days: isAllowance ? Number(form.allowanceDays) || 0 : 0, rate: allowanceRate }),
    [isAllowance, form.allowanceDays, allowanceRate]
  );

  const preview = useMemo(
    () =>
      computeOvertime({
        workDate: form.workDate,
        startTime: form.startTime,
        endTime: form.endTime,
        breakMinutes: Number(form.breakMinutes) || 0,
        kind,
        baseSalary: targetSalary ?? 0,
        employee: targetOtFlat,
        company,
      }),
    [form, kind, targetSalary, targetOtFlat, company]
  );

  // OT ขับรถคิดจากเรทพิเศษ ไม่ต้องมีเงินเดือน · OT ทั่วไปต้องมีเงินเดือน
  const noSalary = !isAllowance && !isDriving && (targetSalary == null || targetSalary <= 0);
  const noFlatRate = isDriving && !(flatRate > 0);
  const otAmount = isAllowance || noSalary || noFlatRate ? 0 : preview.amount;
  const canSubmit = isAllowance ? allowance.amount > 0 : preview.hours > 0 && otAmount > 0;

  /**
   * รอบที่ปิดไปแล้ว — เซิร์ฟเวอร์ตอบกลับมาพร้อมรอบที่เปิดอยู่ถัดไป ให้ผู้ยื่นกดยืนยันเอง
   * ว่าจะเบิกย้อนหลังเข้ารอบนั้น (ฝ่ายบุคคลพิจารณาอีกชั้นตอนยืนยันใบ)
   */
  const [closedPeriod, setClosedPeriod] = useState(null);
  // เปลี่ยนวันที่/พนักงาน = รอบอาจไม่ปิดแล้ว ล้างข้อเสนอเบิกย้อนหลังทิ้ง
  useEffect(() => setClosedPeriod(null), [form.workDate, form.employeeId]);

  async function submit(event, { late = false } = {}) {
    event?.preventDefault();
    if (!hasEmployeeRecord && !form.employeeId) {
      toast.error('บัญชีของคุณยังไม่ได้ผูกกับข้อมูลพนักงาน');
      return;
    }
    if (form.reason.trim().length < 10) {
      toast.error('กรุณาอธิบายรายละเอียดงานอย่างน้อย 10 ตัวอักษร');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/overtime', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          isAllowance
            ? {
                mode: 'allowance',
                employeeId: form.employeeId || undefined,
                workDate: form.workDate,
                allowanceDays: form.allowanceDays,
                reason: form.reason,
                location: form.location,
                projectRef: form.projectRef,
                late,
              }
            : { ...form, mode: 'ot', kind, allowanceDays: 0, employeeId: form.employeeId || undefined, late }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.closedPeriod) {
          setClosedPeriod(data.closedPeriod);
          return;
        }
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(
        late
          ? `ส่งใบเบิกย้อนหลังเข้ารอบ ${closedPeriod?.targetLabel ?? ''} แล้ว — รอฝ่ายบุคคลพิจารณา`
          : isAllowance
            ? 'ส่งใบเบิกเบี้ยเลี้ยงแล้ว รอแอดมินยืนยัน'
            : 'ส่งใบเบิก OT แล้ว รอแอดมินยืนยัน'
      );
      onDone();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card">
      <div className="card-header">
        <h3 className="card-title flex items-center gap-2">
          <Timer size={16} /> ยื่นเบิกค่าล่วงเวลา / เบี้ยเลี้ยง
        </h3>
      </div>
      <div className="px-4 pt-3 sm:px-5">
        <div className="grid gap-2 sm:grid-cols-3" role="tablist">
          {FORM_MODES.map((m) => {
            const Icon = m.icon;
            const active = mode === m.key;
            return (
              <button
                key={m.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMode(m.key)}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm text-start transition-colors ${
                  active
                    ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)] text-[var(--color-brand)] font-medium'
                    : 'border-[var(--color-line)] text-[var(--color-ink-soft)] hover:bg-[var(--color-surface-muted)]'
                }`}
              >
                <Icon size={16} className="shrink-0" />
                <span>
                  {m.label}
                  {m.hint ? <span className="block text-xs font-normal text-[var(--color-ink-muted)]">{m.hint}</span> : null}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="card-body grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="space-y-4">
          {canEntryForOthers ? (
            <div className="field">
              <label className="label" htmlFor="ot-emp">
                พนักงาน
              </label>
              <select id="ot-emp" className="select" value={form.employeeId} onChange={set('employeeId')}>
                <option value="">— ตัวฉันเอง —</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.employeeCode} · {e.firstName} {e.lastName}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="field">
              <label className="label" htmlFor="ot-date">
                วันที่ทำงาน <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input id="ot-date" type="date" className="input" value={form.workDate} onChange={set('workDate')} required />
            </div>
            {mode === 'general' ? (
              <div className="field">
                <label className="label" htmlFor="ot-kind">
                  ประเภท OT
                </label>
                <select id="ot-kind" className="select" value={form.kind} onChange={set('kind')}>
                  {OVERTIME_KINDS.filter((k) => !['custom', 'driving'].includes(k.key)).map((k) => (
                    <option key={k.key} value={k.key}>
                      {k.labelTh}
                    </option>
                  ))}
                </select>
                <p className="hint">{OVERTIME_KINDS.find((k) => k.key === form.kind)?.hint}</p>
              </div>
            ) : isDriving ? (
              <div className="field">
                <span className="label">เรท OT ขับรถ</span>
                <p className="text-sm py-2">
                  {flatRate > 0 ? (
                    <>
                      <strong className="tnum">{formatBaht(flatRate)}</strong> ต่อชั่วโมง
                    </>
                  ) : (
                    <span className="text-[var(--color-danger)]">ยังไม่ได้ตั้งเรท</span>
                  )}
                </p>
                <p className="hint">ไม่คิดจากเงินเดือนและไม่คูณตัวคูณวันหยุด</p>
              </div>
            ) : null}
          </div>

          {isAllowance ? null : (
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="field">
                <label className="label" htmlFor="ot-start">
                  เวลาเริ่ม <span className="text-[var(--color-danger)]">*</span>
                </label>
                <input id="ot-start" type="time" className="input" value={form.startTime} onChange={set('startTime')} required />
              </div>
              <div className="field">
                <label className="label" htmlFor="ot-end">
                  เวลาเลิก <span className="text-[var(--color-danger)]">*</span>
                </label>
                <input id="ot-end" type="time" className="input" value={form.endTime} onChange={set('endTime')} required />
                <p className="hint">ข้ามเที่ยงคืนได้</p>
              </div>
              <div className="field">
                <label className="label" htmlFor="ot-break">
                  เวลาพัก (นาที)
                </label>
                <input
                  id="ot-break"
                  type="number"
                  min="0"
                  step="15"
                  className="input tnum"
                  value={form.breakMinutes}
                  onChange={set('breakMinutes')}
                />
              </div>
            </div>
          )}

          {/* ---- เบี้ยเลี้ยง (แถบของตัวเอง) ---- */}
          {isAllowance ? (
            <div className="rounded-xl border border-[var(--color-line)] p-3">
              <p className="text-sm font-medium mb-2">เบี้ยเลี้ยง</p>
              {allowanceRate > 0 ? (
                <div className="grid gap-3 sm:grid-cols-2 items-end">
                  <div className="field mb-0">
                    <label className="label" htmlFor="ot-allowance">
                      จำนวนวันที่เบิก
                    </label>
                    <input
                      id="ot-allowance"
                      type="number"
                      min="0"
                      max="31"
                      step="0.5"
                      className="input tnum"
                      value={form.allowanceDays}
                      onChange={set('allowanceDays')}
                    />
                    <p className="hint">ครึ่งวันได้ เช่น 0.5</p>
                  </div>
                  <p className="text-sm pb-1">
                    อัตรา <span className="tnum">{formatBaht(allowanceRate)}</span>/วัน → เป็นเงิน{' '}
                    <strong className="tnum">{formatBaht(allowance.amount)}</strong>
                  </p>
                </div>
              ) : (
                <p className="text-sm text-[var(--color-ink-muted)]">
                  {form.employeeId ? 'พนักงานคนนี้' : 'คุณ'}ยังไม่ได้ตั้งอัตราเบี้ยเลี้ยง —
                  ฝ่ายบุคคลตั้งได้ที่แท็บ &ldquo;ข้อมูลการจ้าง&rdquo; ของพนักงาน
                </p>
              )}
            </div>
          ) : null}

          <div className="field">
            <label className="label" htmlFor="ot-reason">
              รายละเอียดงานที่ทำ <span className="text-[var(--color-danger)]">*</span>
            </label>
            <textarea
              id="ot-reason"
              className="textarea"
              placeholder="เช่น เร่งตัดต่อคลิปแคมเปญเปิดตัวเมนูใหม่ให้ทันส่งลูกค้าเช้าวันรุ่งขึ้น"
              value={form.reason}
              onChange={set('reason')}
              required
            />
            <p className="hint">ผู้อนุมัติใช้ข้อความนี้ตัดสินใจ — ระบุให้ชัดว่าทำอะไรและทำไมต้องทำนอกเวลา</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="field">
              <label className="label" htmlFor="ot-loc">
                สถานที่
              </label>
              <input id="ot-loc" className="input" placeholder="ออฟฟิศ / สตูดิโอ / นอกสถานที่" value={form.location} onChange={set('location')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="ot-proj">
                งาน/โครงการที่เกี่ยวข้อง
              </label>
              <input id="ot-proj" className="input" placeholder="เช่น แคมเปญเปิดตัวเมนูใหม่" value={form.projectRef} onChange={set('projectRef')} />
            </div>
          </div>
        </div>

        {/* ---- สรุปสด ---- */}
        <aside className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-muted)] p-3.5 space-y-2.5 text-sm h-fit">
          <p className="font-semibold flex items-center gap-1.5">
            <Info size={15} /> ระบบจะคิดให้
          </p>
          {isAllowance ? (
            <>
              <Row2 label="อัตราต่อวัน" value={allowanceRate > 0 ? formatBaht(allowanceRate) : '-'} />
              <Row2 label="จำนวนวัน" value={`${allowance.days} วัน`} />
            </>
          ) : (
            <>
              <Row2 label="ชั่วโมงสุทธิ" value={`${preview.hours} ชม.`} />
              {isDriving ? null : <Row2 label="ตัวคูณ" value={`×${preview.multiplier}`} />}
              <Row2
                label={isDriving ? 'เรท OT ขับรถต่อชั่วโมง' : 'ค่าจ้างรายชั่วโมง'}
                value={noSalary || noFlatRate ? '-' : formatBaht(preview.hourlyRate)}
              />
            </>
          )}
          <div className="divider" />
          <Row2
            label={isAllowance ? 'เบี้ยเลี้ยงที่จะได้รับ' : 'ค่า OT ที่จะได้รับ'}
            value={
              <span className="font-semibold text-base">
                {formatBaht(isAllowance ? allowance.amount : otAmount)}
              </span>
            }
          />
          <Row2 label="เข้ารอบเงินเดือน" value={preview.periodLabel} />

          {preview.isPreroll ? (
            <p className="flex gap-2 text-xs rounded-lg px-2.5 py-2 bg-[var(--color-warn-soft)] text-[var(--color-warn)]">
              <TriangleAlert size={14} className="mt-0.5 shrink-0" />
              วันที่เลือกเลยวันตัดรอบ ({preview.cutoffDay}) — ระบบจะยกไปคิดในรอบ {preview.periodLabel}
            </p>
          ) : null}

          {noFlatRate ? (
            <p className="flex gap-2 text-xs rounded-lg px-2.5 py-2 bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
              <TriangleAlert size={14} className="mt-0.5 shrink-0" />
              {form.employeeId ? 'พนักงานคนนี้' : 'คุณ'}ยังไม่ได้ตั้งเรท OT ขับรถ — ฝ่ายบุคคลเปิด &ldquo;จ่าย OT เรทพิเศษ&rdquo;
              ได้ที่แท็บข้อมูลการจ้าง หรือถ้าไม่ใช่งานขับรถให้เลือกแถบ OT ทั่วไป
            </p>
          ) : null}

          {noSalary && preview.hours > 0 ? (
            <p className="flex gap-2 text-xs rounded-lg px-2.5 py-2 bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
              <TriangleAlert size={14} className="mt-0.5 shrink-0" />
              ยังไม่ได้บันทึกเงินเดือน จึงคำนวณค่า OT ทั่วไปไม่ได้
            </p>
          ) : null}

          <div className="divider" />
          {closedPeriod ? (
            <div className="rounded-lg px-2.5 py-2 bg-[var(--color-warn-soft)] text-xs space-y-2">
              <p className="flex gap-2 text-[var(--color-warn)]">
                <TriangleAlert size={14} className="mt-0.5 shrink-0" />
                <span>
                  รอบเงินเดือน {closedPeriod.label} ปิดไปแล้ว — เบิกย้อนหลังเข้ารอบ{' '}
                  <strong>{closedPeriod.targetLabel}</strong> ได้
                  <span className="block text-[var(--color-ink-muted)]">
                    ทั้งนี้ขึ้นอยู่กับฝ่ายบุคคลพิจารณา ใบจะติดป้าย &ldquo;เบิกย้อนหลัง&rdquo;
                  </span>
                </span>
              </p>
              <button
                type="button"
                className="btn btn-secondary btn-sm w-full"
                disabled={busy || !canSubmit}
                onClick={() => submit(null, { late: true })}
              >
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}
                เบิกย้อนหลังเข้ารอบ {closedPeriod.targetLabel}
              </button>
            </div>
          ) : null}
          <button type="submit" className="btn btn-primary w-full" disabled={busy || !canSubmit}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
            ส่งใบเบิก
          </button>
          <button type="button" className="btn btn-ghost btn-sm w-full" onClick={onCancel}>
            ยกเลิก
          </button>
        </aside>
      </div>
    </form>
  );
}

function Row2({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[var(--color-ink-muted)]">{label}</span>
      <span className="text-end">{value}</span>
    </div>
  );
}
