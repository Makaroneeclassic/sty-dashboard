'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import {
  Calculator,
  Lock,
  LockOpen,
  Banknote,
  LoaderCircle,
  TriangleAlert,
  Info,
  Pencil,
  Trash2,
  ArrowLeft,
  FileText,
  X,
} from 'lucide-react';
import { Card, Stat, StatusBadge, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTh, toISODate } from '@/lib/thai';
import { PAYROLL_STATUS_LABEL } from '@/lib/payroll';
import { PAY_METHOD_LABEL } from '@/lib/expense';
import ReceiptUploader from '@/components/ReceiptUploader';
import SlipViewer from '@/components/SlipViewer';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import PayslipEditor from './PayslipEditor';
import SsoSettings from './SsoSettings';

/**
 * รอบเงินเดือนหนึ่งรอบ พร้อมปุ่มคำนวณ ปิดรอบ และบันทึกการจ่าย
 *
 * แถบเตือนด้านบนมีไว้ตอบคำถามเดียวที่ฝ่ายบุคคลถามทุกเดือน:
 * "กดคำนวณตอนนี้ได้ยัง หรือยังมี OT ค้างยืนยันอยู่"
 */
export default function PayrollBoard({
  period,
  periodLabel,
  options,
  companyId,
  payroll,
  approvedOt,
  unconfirmedOt,
  prerollCount,
  cutoffDay,
  canRun,
  canLock,
  canDelete = false,
  paymentSlipUrls = [],
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  /** กล่องบันทึกการจ่ายเงินเดือน — เปิดเมื่อกด "บันทึกว่าจ่ายแล้ว" */
  const [paying, setPaying] = useState(false);
  /** สลิปที่กำลังเปิดดู — เก็บเป็นลำดับ เพื่อให้เลื่อนดูทั้งชุดต่อได้ */
  const [peekAt, setPeekAt] = useState(null);
  const [editing, setEditing] = useState(null); // สลิปที่กำลังเปิดหน้าต่างแก้ไข

  const status = payroll?.status ?? 'none';
  const slips = payroll?.payslips ?? [];
  const editable = status === 'open' && canRun;

  async function removeSlip(slip) {
    const who = `${slip.employee?.firstName ?? ''} ${slip.employee?.lastName ?? ''}`.trim();
    if (!confirm(`ลบสลิปของ ${who} ออกจากรอบ ${periodLabel}?`)) return;

    setBusy(`del-${slip.id}`);
    try {
      const res = await fetch(`/api/payroll/payslip/${slip.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ลบไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'ลบสลิปแล้ว');
      if (data.note) toast(data.note, { icon: 'ℹ️', duration: 6000 });
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  async function run() {
    setBusy('run');
    try {
      const res = await fetch('/api/payroll', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ period }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'คำนวณไม่สำเร็จ');
        return;
      }
      toast.success('คำนวณรอบเงินเดือนเรียบร้อย');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  async function act(action, confirmText, extra = {}) {
    if (confirmText && !confirm(confirmText)) return;
    setBusy(action);
    try {
      const res = await fetch(`/api/payroll/${payroll.id}`, {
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
        action === 'lock' ? 'ปิดรอบแล้ว — OT ในรอบนี้ถูกล็อก' : action === 'reopen' ? 'เปิดรอบกลับแล้ว' : 'บันทึกการจ่ายแล้ว'
      );
      setPaying(false);
      router.refresh();
      return true;
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* ---- แถบเลือกรอบ + ปุ่มดำเนินการ ---- */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={`/payroll${companyId ? `?company=${companyId}` : ''}`} className="btn btn-ghost btn-sm">
            <ArrowLeft size={15} /> ทุกรอบ
          </Link>
          <select
            className="select w-52"
            value={period}
            onChange={(e) =>
              router.push(
                `/payroll?period=${e.target.value}${companyId ? `&company=${companyId}` : ''}`
              )
            }
          >
            {options.map((o) => (
              <option key={o.period} value={o.period}>
                รอบ {o.label}
              </option>
            ))}
          </select>
          {payroll ? (
            <StatusBadge
              status={{ open: 'pending', locked: 'approved', paid: 'paid', cancelled: 'cancelled' }[status]}
              label={PAYROLL_STATUS_LABEL[status]}
            />
          ) : (
            <span className="badge badge-neutral">ยังไม่ได้คำนวณ</span>
          )}
        </div>

        {canRun ? (
          <div className="flex items-center gap-2">
            {status !== 'paid' && status !== 'locked' ? (
              <button className="btn btn-primary btn-sm" onClick={run} disabled={Boolean(busy)}>
                {busy === 'run' ? <LoaderCircle size={15} className="animate-spin" /> : <Calculator size={15} />}
                {payroll ? 'คำนวณใหม่' : 'คำนวณรอบนี้'}
              </button>
            ) : null}

            {payroll && status === 'open' && canLock ? (
              <button
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  act(
                    'lock',
                    `ปิดรอบ ${periodLabel}?\n\nOT ที่ถูกนับในรอบนี้จะถูกล็อกเป็น "จ่ายแล้ว" และเพิ่ม OT เข้ารอบนี้ไม่ได้อีก`
                  )
                }
                disabled={Boolean(busy)}
              >
                {busy === 'lock' ? <LoaderCircle size={15} className="animate-spin" /> : <Lock size={15} />}
                ปิดรอบ
              </button>
            ) : null}

            {payroll && status === 'locked' ? (
              <>
                {canLock ? (
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => act('reopen', 'เปิดรอบกลับเพื่อแก้ไข? OT จะกลับเป็นสถานะ “ยืนยันแล้ว”')}
                    disabled={Boolean(busy)}
                  >
                    <LockOpen size={15} /> เปิดรอบกลับ
                  </button>
                ) : null}
                {/* เปิดฟอร์มก่อน ไม่ยิงทันที — ต้องได้วันที่จ่ายจริงและสลิปเป็นหลักฐาน */}
                <button className="btn btn-primary btn-sm" onClick={() => setPaying(true)} disabled={Boolean(busy)}>
                  <Banknote size={15} /> บันทึกว่าจ่ายแล้ว
                </button>
              </>
            ) : null}

            {/* ลบรอบที่สร้างผิด — รอบที่จ่ายเงินไปแล้วถูกกันไว้ที่ฝั่งเซิร์ฟเวอร์
                และเป็นการลบแบบกู้คืนได้ ไม่ใช่ลบทิ้งจริง */}
            {payroll && canDelete && status !== 'paid' ? (
              <DeleteRecordButton
                type="payroll_period"
                id={payroll.id}
                name={`รอบ ${periodLabel}`}
                onDeleted={() => router.push('/payroll')}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      {/* ---- เตือนก่อนคำนวณ ---- */}
      {unconfirmedOt > 0 && status !== 'paid' ? (
        <div className="card border-[var(--color-warn)]/30">
          <div className="card-body flex gap-3 text-sm">
            <TriangleAlert size={18} className="text-[var(--color-warn)] shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">
                มี OT รอยืนยันอีก {unconfirmedOt} ใบในรอบ {periodLabel}
              </p>
              <p className="mt-1 text-[var(--color-ink-soft)] leading-relaxed">
                ใบที่ยังไม่ยืนยันจะ<strong>ไม่ถูกนับ</strong>ในการคำนวณ —{' '}
                <Link href="/overtime?status=pending" className="text-[var(--color-brand)]">
                  ไปยืนยัน OT ก่อน
                </Link>{' '}
                แล้วค่อยกดคำนวณ เพื่อไม่ต้องคำนวณซ้ำ
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* ---- ตัวเลขสรุป ---- */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat
          label="OT ที่ยืนยันแล้วในรอบนี้"
          value={formatBaht(approvedOt?._sum?.amount ?? 0, { decimals: 0 })}
          sub={`${approvedOt?._count?._all ?? 0} ใบ · ${Number(approvedOt?._sum?.hours ?? 0)} ชม.`}
          icon="Timer"
          tone="brand"
        />
        <Stat
          label="เงินได้รวม"
          value={formatBaht(payroll?.totalGross ?? 0, { decimals: 0 })}
          sub={`พนักงาน ${payroll?.employeeCount ?? 0} คน`}
          icon="TrendingUp"
          tone="ok"
        />
        <Stat
          label="เงินหักรวม"
          value={formatBaht(payroll?.totalDeduction ?? 0, { decimals: 0 })}
          sub="ประกันสังคม + ภาษี + อื่นๆ"
          icon="TrendingDown"
          tone="warn"
        />
        <Stat
          label="ยอดจ่ายสุทธิ"
          value={formatBaht(payroll?.totalNet ?? 0, { decimals: 0 })}
          sub={payroll?.paidAt ? `จ่ายเมื่อ ${formatDateTh(payroll.paidAt)}` : 'ยังไม่จ่าย'}
          icon="Banknote"
          tone="info"
        />
      </div>

      {/* ---- หลักฐานการจ่ายเงินเดือน ---- */}
      {payroll?.paidAt ? (
        <Card title="การจ่ายเงินเดือน">
          <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
            <Row label="วันที่จ่าย" value={formatDateTh(payroll.payDate ?? payroll.paidAt)} />
            <Row
              label="วิธีจ่าย"
              value={PAY_METHOD_LABEL[payroll.payMethod] ?? 'โอนเข้าบัญชี'}
            />
            <Row label="เลขอ้างอิง" value={payroll.payRef || '-'} />
            <Row label="บันทึกโดย" value={payroll.paidBy?.fullName ?? '-'} />
          </dl>

          {payroll.paidNote ? (
            <p className="mt-3 rounded-lg bg-[var(--color-surface-muted)] px-3 py-2 text-sm whitespace-pre-line">
              {payroll.paidNote}
            </p>
          ) : null}

          {/* เปิดดูสลิปในกล่องซ้อน ไม่ใช่แท็บใหม่ — คนตรวจต้องเทียบสลิปกับยอดในรอบนี้ */}
          {paymentSlipUrls.length > 0 ? (
            <div className="mt-3">
              <p className="text-xs text-[var(--color-ink-muted)] mb-1.5">
                สลิปการโอน ({paymentSlipUrls.length} ไฟล์)
              </p>
              <div className="flex flex-wrap gap-2">
                {paymentSlipUrls.map((f, index) => (
                  <button
                    key={f.url ?? index}
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPeekAt(index)}
                  >
                    <FileText size={14} /> {f.fileName ?? `สลิป ${index + 1}`}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}

      {peekAt != null && paymentSlipUrls[peekAt] ? (
        <SlipViewer
          files={paymentSlipUrls}
          startIndex={peekAt}
          label="สลิปการโอนเงินเดือน"
          onClose={() => setPeekAt(null)}
        />
      ) : null}

      {/* ---- เกณฑ์ประกันสังคมของรอบนี้ ---- */}
      {payroll ? <SsoSettings payroll={payroll} editable={editable} /> : null}

      {prerollCount > 0 ? (
        <p className="flex items-start gap-2 text-xs text-[var(--color-ink-muted)]">
          <Info size={14} className="mt-0.5 shrink-0" />
          ในรอบนี้มี {prerollCount} ใบที่ยกมาจากงานหลังวันตัดรอบ (วันที่ {cutoffDay + 1} เป็นต้นไปของเดือนก่อน)
        </p>
      ) : null}

      {/* ---- ตารางสลิป ---- */}
      <Card title={`สลิปเงินเดือน (${slips.length} คน)`} bodyClass="">
        {slips.length === 0 ? (
          <EmptyState
            icon="Calculator"
            title={`ยังไม่ได้คำนวณรอบ ${periodLabel}`}
            description="กดปุ่ม “คำนวณรอบนี้” ระบบจะดึงเงินเดือนฐานและค่า OT ที่ยืนยันแล้วมาสร้างสลิปให้พนักงานทุกคน"
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>รหัส</th>
                  <th>พนักงาน</th>
                  <th>แผนก</th>
                  {/* การลงเวลาไม่ได้หักเงินเอง — ขึ้นไว้ให้เห็นก่อนตัดสินใจใส่รายการหัก/เบี้ยขยัน */}
                  <th className="num">มา / สาย</th>
                  <th className="num">เงินเดือน</th>
                  <th className="num">OT (ชม.)</th>
                  <th className="num">ค่า OT</th>
                  <th className="num">เงินได้รวม</th>
                  <th className="num">ประกันสังคม</th>
                  <th className="num">ภาษี</th>
                  <th className="num">หักอื่นๆ</th>
                  <th className="num">สุทธิ</th>
                  <th style={{ width: editable ? '7rem' : '3rem' }} />
                </tr>
              </thead>
              <tbody>
                {slips.map((s) => (
                  <tr key={s.id}>
                    <td className="tnum text-[var(--color-ink-muted)]">{s.employee?.employeeCode}</td>
                    <td className="font-medium">
                      {s.employee?.firstName} {s.employee?.lastName}
                    </td>
                    <td className="text-xs">{s.employee?.department?.name ?? '-'}</td>
                    <td className="num tnum whitespace-nowrap">
                      {s.attendanceDays > 0 ? (
                        <>
                          {s.attendanceDays} วัน
                          {s.lateCount > 0 ? (
                            <span
                              className="block text-xs text-[var(--color-warn)]"
                              title={`รวมสาย ${s.lateMinutes} นาที`}
                            >
                              สาย {s.lateCount} ครั้ง
                            </span>
                          ) : (
                            <span className="block text-xs text-[var(--color-ink-muted)]">ไม่สาย</span>
                          )}
                        </>
                      ) : (
                        <span className="text-[var(--color-ink-muted)]">-</span>
                      )}
                    </td>
                    <td className="num tnum">{formatBaht(s.baseSalary, { decimals: 0 })}</td>
                    <td className="num tnum">{Number(s.overtimeHours) || '-'}</td>
                    <td className="num tnum">
                      {Number(s.overtimeAmount) > 0 ? (
                        <span className="text-[var(--color-brand)] font-medium">
                          {formatBaht(s.overtimeAmount, { decimals: 0 })}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="num tnum">{formatBaht(s.grossPay, { decimals: 0 })}</td>
                    <td className="num tnum">
                      {s.employee?.socialSecurityExempt ? (
                        <span className="text-xs text-[var(--color-ink-muted)]">ยกเว้น</span>
                      ) : (
                        formatBaht(s.socialSecurity, { decimals: 0 })
                      )}
                    </td>
                    <td className="num tnum">{formatBaht(s.withholdingTax, { decimals: 0 })}</td>
                    <td className="num tnum">
                      {Number(s.otherDeduction) > 0 ? (
                        <span title={(s.lines ?? []).filter((l) => l.kind === 'deduction').map((l) => `${l.label} ${formatBaht(l.amount, { decimals: 0 })}`).join(' · ')}>
                          {formatBaht(s.otherDeduction, { decimals: 0 })}
                        </span>
                      ) : (
                        formatBaht(0, { decimals: 0 })
                      )}
                    </td>
                    <td className="num tnum font-semibold">{formatBaht(s.netPay, { decimals: 0 })}</td>
                    <td>
                      <div className="flex items-center gap-0.5 justify-end">
                        <Link
                          href={`/payroll/slip/${s.id}`}
                          className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-brand)]"
                          title="เปิดสลิป / พิมพ์ / บันทึก PDF"
                          aria-label={`เปิดสลิปของ ${s.employee?.firstName ?? ''}`}
                        >
                          <FileText size={15} />
                        </Link>
                        {editable ? (
                          <>
                            <button
                              className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-brand)]"
                              onClick={() => setEditing(s)}
                              title="แก้ไขรายการปรับเพิ่ม/ปรับลด"
                              aria-label={`แก้ไขสลิปของ ${s.employee?.firstName ?? ''}`}
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                              onClick={() => removeSlip(s)}
                              disabled={busy === `del-${s.id}`}
                              title="ลบรายชื่อออกจากรอบนี้"
                              aria-label={`ลบสลิปของ ${s.employee?.firstName ?? ''}`}
                            >
                              {busy === `del-${s.id}` ? (
                                <LoaderCircle size={15} className="animate-spin" />
                              ) : (
                                <Trash2 size={15} />
                              )}
                            </button>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
        ภาษีหัก ณ ที่จ่าย <strong>ไม่ได้คำนวณอัตโนมัติ</strong>{' '}
        เพราะต้องใช้ค่าลดหย่อนรายบุคคลที่ระบบยังไม่เก็บ — กรอกเองในสลิปแต่ละใบผ่านปุ่มแก้ไข
      </p>

      {editing ? (
        <PayslipEditor slip={editing} period={payroll} onClose={() => setEditing(null)} />
      ) : null}

      {paying ? (
        <PayDialog
          total={Number(payroll.totalNet)}
          busy={busy === 'markPaid'}
          onClose={() => setPaying(false)}
          onSubmit={(payload) => act('markPaid', null, payload)}
        />
      ) : null}
    </div>
  );
}

/**
 * บันทึกการจ่ายเงินเดือน — วันที่จ่าย วิธีจ่าย เลขอ้างอิง และสลิป
 *
 * เงินเดือนเป็นเงินก้อนใหญ่ที่สุดที่บริษัทจ่ายต่อเดือน การทำเครื่องหมายว่าจ่ายแล้ว
 * โดยไม่มีหลักฐานทำให้ตรวจย้อนไม่ได้ว่าโอนจริงเมื่อไรและจากบัญชีไหน — สลิปจึงบังคับ
 * เมื่อจ่ายด้วยการโอน (เงินสดยกเว้น เพราะไม่มีสลิปให้แนบตั้งแต่แรก)
 */
function PayDialog({ total, busy, onClose, onSubmit }) {
  const [payDate, setPayDate] = useState(toISODate(new Date()));
  const [payMethod, setPayMethod] = useState('transfer');
  const [payRef, setPayRef] = useState('');
  const [paidNote, setPaidNote] = useState('');
  const [slips, setSlips] = useState([]);

  // สลิปบังคับเฉพาะ "โอนเข้าบัญชี" — โอนผ่านแอปธนาคาร/เงินสด ไม่ต้องแนบ
  const needsSlip = payMethod === 'transfer' && slips.length === 0;
  const ready = Boolean(payDate) && !needsSlip;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-start justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div>
            <h3 className="font-semibold">บันทึกการจ่ายเงินเดือน</h3>
            <p className="text-xs text-[var(--color-ink-muted)] tnum">
              ยอดโอนรวม {formatBaht(total)}
            </p>
          </div>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field mb-0">
              <label className="label" htmlFor="pay-date">
                วันที่จ่าย <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input
                id="pay-date"
                type="date"
                className="input"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
              />
            </div>
            <div className="field mb-0">
              <label className="label" htmlFor="pay-method">
                วิธีจ่าย
              </label>
              <select
                id="pay-method"
                className="select"
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
              >
                <option value="transfer">โอนเข้าบัญชี (แนบสลิป)</option>
                <option value="bank_app">โอนผ่านแอปธนาคาร (ไม่แนบสลิป)</option>
                <option value="cash">เงินสด</option>
              </select>
            </div>
          </div>

          <div className="field mb-0">
            <label className="label" htmlFor="pay-ref">
              เลขอ้างอิงการโอน
            </label>
            <input
              id="pay-ref"
              className="input"
              placeholder="เช่น เลขที่รายการธนาคาร หรือเลขชุดโอนเงินเดือน"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
            />
          </div>

          <div className="field mb-0">
            <label className="label">
              สลิปการโอน{' '}
              {payMethod === 'transfer' ? <span className="text-[var(--color-danger)]">*</span> : <span className="text-xs text-[var(--color-ink-muted)]">(ไม่บังคับ)</span>}
            </label>
            {/* แนบได้หลายไฟล์ — เงินเดือนก้อนเดียวมักโอนหลายรอบจริง ๆ
                (คนละธนาคาร · จ่ายบางคนเป็นเงินสด · ทยอยโอนเป็นงวด) */}
            <ReceiptUploader
              receipts={slips}
              onChange={setSlips}
              addLabel="แนบสลิปการโอน"
              emptyText={
                payMethod === 'cash' ? 'จ่ายเงินสด — ไม่บังคับแนบ' : payMethod === 'bank_app' ? 'โอนผ่านแอปธนาคาร — ไม่บังคับแนบ' : 'ยังไม่ได้แนบสลิป'
              }
              hint="เลือกได้หลายไฟล์พร้อมกัน · โอนหลายรอบให้แนบให้ครบทุกใบ"
            />
          </div>

          <div className="field mb-0">
            <label className="label" htmlFor="pay-note">
              หมายเหตุ
            </label>
            <textarea
              id="pay-note"
              className="textarea"
              rows={2}
              placeholder="เช่น จ่ายสองงวด · มีพนักงาน 2 คนรับเงินสดแยก"
              value={paidNote}
              onChange={(e) => setPaidNote(e.target.value)}
            />
          </div>

          {needsSlip ? (
            <p className="hint text-[var(--color-danger)]">
              กรุณาแนบสลิปการโอนอย่างน้อย 1 ไฟล์ — หรือเลือก &quot;โอนผ่านแอปธนาคาร (ไม่แนบสลิป)&quot;
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <button className="btn btn-ghost btn-sm" onClick={onClose} disabled={busy}>
              ยกเลิก
            </button>
            <button
              className="btn btn-primary btn-sm"
              disabled={busy || !ready}
              onClick={() =>
                onSubmit({
                  payDate,
                  payMethod,
                  payRef: payRef.trim(),
                  paidNote: paidNote.trim(),
                  slips: slips.map((f) => ({
                    fileKey: f.fileKey,
                    fileName: f.fileName,
                    mimeType: f.mimeType,
                    sizeBytes: f.sizeBytes,
                  })),
                })
              }
            >
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Banknote size={15} />}{' '}
              ยืนยันการจ่าย
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** แถวข้อมูลสองคอลัมน์ในการ์ดสรุป */
function Row({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-4 sm:block">
      <dt className="text-xs text-[var(--color-ink-muted)]">{label}</dt>
      <dd className="text-sm font-medium">{value}</dd>
    </div>
  );
}
