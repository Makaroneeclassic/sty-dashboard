'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, Plus, Trash2, X } from 'lucide-react';
import { formatBaht } from '@/lib/thai';
import { PAYSLIP_PRESETS, summarisePayslip } from '@/lib/payroll';

/**
 * หน้าต่างแก้สลิปรายคน — ค่า OT ภาษี และรายการเงินเพิ่ม/เงินหัก
 *
 * ยอดสุทธิคำนวณสดด้วย summarisePayslip() ตัวเดียวกับที่ API ใช้ ตัวเลขที่เห็นตอนกรอก
 * จึงตรงกับที่บันทึกจริงเสมอ ไม่ต้องกดบันทึกก่อนถึงจะรู้ว่าได้เท่าไหร่
 */
export default function PayslipEditor({ slip, period, onClose }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(() => ({
    baseSalary: String(Number(slip.baseSalary)),
    overtimeHours: String(Number(slip.overtimeHours)),
    overtimeAmount: String(Number(slip.overtimeAmount)),
    withholdingTax: String(Number(slip.withholdingTax)),
  }));
  // รายการที่ระบบเติมเอง (ค่าคอมมิชชั่น) แสดงอย่างเดียว — ไม่ได้ส่งกลับไปกับฟอร์ม
  // เซิร์ฟเวอร์คงไว้ให้ แก้ยอดต้องแก้ที่เอกสารขาย/เรทเซลแล้วกดคำนวณรอบใหม่
  const autoLines = useMemo(() => (slip.lines ?? []).filter((l) => l.source), [slip.lines]);
  const [lines, setLines] = useState(() =>
    (slip.lines ?? [])
      .filter((l) => !l.source)
      .map((l) => ({ kind: l.kind, label: l.label, amount: String(Number(l.amount)) }))
  );

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const preview = useMemo(
    () =>
      summarisePayslip({
        baseSalary: Number(form.baseSalary) || 0,
        overtimeAmount: Number(form.overtimeAmount) || 0,
        withholdingTax: Number(form.withholdingTax) || 0,
        lines: [
          ...lines.map((l) => ({ kind: l.kind, amount: Number(l.amount) || 0 })),
          ...autoLines.map((l) => ({ kind: l.kind, amount: Number(l.amount) || 0 })),
        ],
        period,
        // ส่งพนักงานไปด้วย ไม่งั้นคนที่ถูกยกเว้นประกันสังคมจะเห็นยอดหักในพรีวิว
        // แล้วหายไปหลังกดบันทึก — ตัวเลขสองจอไม่ตรงกันทำให้คนไม่เชื่อทั้งสองจอ
        employee: slip.employee,
      }),
    [form, lines, autoLines, period, slip.employee]
  );

  function addLine(kind, label = '') {
    setLines((prev) => [...prev, { kind, label, amount: '' }]);
  }

  function updateLine(index, key, value) {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, [key]: value } : l)));
  }

  async function save() {
    setBusy(true);
    try {
      const res = await fetch(`/api/payroll/payslip/${slip.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          baseSalary: Number(form.baseSalary) || 0,
          overtimeHours: Number(form.overtimeHours) || 0,
          overtimeAmount: Number(form.overtimeAmount) || 0,
          withholdingTax: Number(form.withholdingTax) || 0,
          lines: lines
            .filter((l) => l.label.trim())
            .map((l) => ({ kind: l.kind, label: l.label.trim(), amount: Number(l.amount) || 0 })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success('บันทึกสลิปแล้ว');
      onClose();
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  const who = `${slip.employee?.firstName ?? ''} ${slip.employee?.lastName ?? ''}`.trim();
  const earnings = lines.filter((l) => l.kind === 'earning');
  const deductions = lines.filter((l) => l.kind === 'deduction');

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center overflow-y-auto p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="card w-full max-w-3xl my-8">
        <div className="card-header">
          <div className="min-w-0">
            <h3 className="card-title">แก้ไขสลิป — {who}</h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {slip.employee?.employeeCode} · {slip.employee?.department?.name ?? 'ไม่ระบุแผนก'}
            </p>
          </div>
          <button
            className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
            onClick={onClose}
            aria-label="ปิด"
          >
            <X size={18} />
          </button>
        </div>

        <div className="card-body space-y-5">
          {/* ---- ตัวเลขหลัก ---- */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="เงินเดือนฐาน">
              <input
                type="number"
                min="0"
                step="0.01"
                className="input tnum text-end"
                value={form.baseSalary}
                onChange={set('baseSalary')}
              />
            </Field>
            <Field label="ชั่วโมง OT">
              <input
                type="number"
                min="0"
                step="0.25"
                className="input tnum text-end"
                value={form.overtimeHours}
                onChange={set('overtimeHours')}
              />
            </Field>
            <Field
              label="ค่า OT"
              hint={
                Number(form.overtimeAmount) !== Number(slip.overtimeAmount)
                  ? 'แก้เองแล้ว — การคำนวณรอบใหม่จะไม่ทับยอดนี้'
                  : 'ดึงมาจากใบ OT ที่ยืนยันแล้ว'
              }
            >
              <input
                type="number"
                min="0"
                step="0.01"
                className="input tnum text-end"
                value={form.overtimeAmount}
                onChange={set('overtimeAmount')}
              />
            </Field>
            <Field label="ภาษีหัก ณ ที่จ่าย" hint="ระบบไม่คำนวณให้ กรอกเอง">
              <input
                type="number"
                min="0"
                step="0.01"
                className="input tnum text-end"
                value={form.withholdingTax}
                onChange={set('withholdingTax')}
              />
            </Field>
          </div>

          {autoLines.length > 0 ? (
            <div>
              <p className="label mb-2">รายการจากระบบ</p>
              <ul className="space-y-1 text-sm">
                {autoLines.map((l) => (
                  <li key={l.id ?? l.label} className="flex items-baseline justify-between gap-3 rounded-lg bg-[var(--color-brand-soft)] px-3 py-2">
                    <span>
                      {l.label}
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        คิดจากเอกสารขายที่ลูกค้าชำระครบ — แก้ที่หน้าค่าคอมมิชชั่นแล้วกดคำนวณรอบใหม่
                      </span>
                    </span>
                    <span className="tnum">
                      {l.kind === 'deduction' ? '− ' : '+ '}
                      {formatBaht(l.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* ---- เงินเพิ่ม ---- */}
          <LineGroup
            title="เงินเพิ่ม (โบนัส ค่าตำแหน่ง ฯลฯ)"
            kind="earning"
            lines={lines}
            filtered={earnings}
            onAdd={addLine}
            onUpdate={updateLine}
            onRemove={(i) => setLines((prev) => prev.filter((_, x) => x !== i))}
          />

          {/* ---- เงินหัก ---- */}
          <LineGroup
            title="เงินหักอื่นๆ (ขาด ลา มาสาย เงินกู้ ฯลฯ)"
            kind="deduction"
            lines={lines}
            filtered={deductions}
            onAdd={addLine}
            onUpdate={updateLine}
            onRemove={(i) => setLines((prev) => prev.filter((_, x) => x !== i))}
          />

          {/* ---- สรุป ---- */}
          <div className="flex justify-end">
            <dl className="w-full sm:w-80 space-y-1 text-sm">
              <Row label="เงินได้รวม" value={formatBaht(preview.grossPay)} />
              <Row
                label={
                  slip.employee?.socialSecurityExempt
                    ? 'ประกันสังคม (ยกเว้น)'
                    : `ประกันสังคม (${Number(period?.socialSecurityRate ?? 5)}%)`
                }
                value={`− ${formatBaht(preview.socialSecurity)}`}
              />
              <Row label="ภาษีหัก ณ ที่จ่าย" value={`− ${formatBaht(preview.withholdingTax)}`} />
              <Row label="หักอื่นๆ" value={`− ${formatBaht(preview.otherDeduction)}`} />
              <div className="divider" />
              <Row
                label="ยอดสุทธิ"
                value={
                  <span
                    className={`font-semibold text-base ${
                      preview.netPay < 0 ? 'text-[var(--color-danger)]' : ''
                    }`}
                  >
                    {formatBaht(preview.netPay)}
                  </span>
                }
              />
            </dl>
          </div>

          {preview.netPay < 0 ? (
            <p className="text-sm text-[var(--color-danger)]">
              ยอดสุทธิติดลบ — เงินหักรวมมากกว่าเงินได้รวม บันทึกไม่ได้
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <button className="btn btn-ghost" onClick={onClose}>
              ยกเลิก
            </button>
            <button className="btn btn-primary" onClick={save} disabled={busy || preview.netPay < 0}>
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : null} บันทึกสลิป
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function LineGroup({ title, kind, lines, filtered, onAdd, onUpdate, onRemove }) {
  const presets = PAYSLIP_PRESETS[kind] ?? [];
  const used = new Set(filtered.map((l) => l.label));

  return (
    <div>
      <p className="label mb-2">{title}</p>

      {filtered.length > 0 ? (
        <div className="space-y-2 mb-2">
          {lines.map((line, index) =>
            line.kind === kind ? (
              <div key={index} className="flex items-center gap-2">
                <input
                  className="input flex-1"
                  placeholder="ชื่อรายการ"
                  value={line.label}
                  onChange={(e) => onUpdate(index, 'label', e.target.value)}
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="input tnum text-end w-36"
                  placeholder="0.00"
                  value={line.amount}
                  onChange={(e) => onUpdate(index, 'amount', e.target.value)}
                />
                <button
                  type="button"
                  className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                  onClick={() => onRemove(index)}
                  aria-label="ลบรายการ"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ) : null
          )}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5">
        {presets
          .filter((p) => !used.has(p.label))
          .map((p) => (
            <button
              key={p.label}
              type="button"
              className="badge badge-neutral hover:bg-[var(--color-brand-soft)] hover:text-[var(--color-brand)]"
              title={p.hint}
              onClick={() => onAdd(kind, p.label)}
            >
              <Plus size={11} /> {p.label}
            </button>
          ))}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAdd(kind)}>
          <Plus size={13} /> รายการอื่น
        </button>
      </div>
    </div>
  );
}

function Field({ label, hint, children }) {
  return (
    <div className="field mb-0">
      <label className="label">{label}</label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[var(--color-ink-muted)]">{label}</dt>
      <dd className="tnum">{value}</dd>
    </div>
  );
}
