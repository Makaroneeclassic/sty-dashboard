'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Building2, LoaderCircle, Plus, X } from 'lucide-react';
import ExportButton from '@/components/ExportButton';

const EMPLOYMENT_TYPES = [
  { value: 'fulltime', label: 'พนักงานประจำ' },
  { value: 'probation', label: 'ทดลองงาน' },
  { value: 'contract', label: 'สัญญาจ้าง' },
  { value: 'parttime', label: 'พาร์ทไทม์' },
];

/**
 * แถบเครื่องมือหน้าพนักงาน — เลือกบริษัท และเพิ่มพนักงานใหม่
 *
 * ช่องเลือกบริษัทขึ้นเฉพาะคนที่ดูข้ามบริษัทได้ (เจ้าของ/บริหาร) — แอดมินเห็นบริษัท
 * ตัวเองรายการเดียวอยู่แล้ว การมีช่องเลือกที่เลือกได้ค่าเดียวมีแต่จะรก
 *
 * รหัสพนักงานเว้นว่างได้ ระบบออกให้ตามรหัสบริษัท (เช่น RUSTY-006) — เป็นสิ่งที่
 * คนกรอกมักไม่รู้ว่าควรใส่อะไรและเป็นจุดที่เลขซ้ำกันบ่อยถ้าให้พิมพ์เอง
 */
export default function EmployeeToolbar({
  companies,
  companyId,
  departments,
  canManage,
  // เพิ่มพนักงานใหม่เป็นสิทธิ์ของตัวเอง — ฝ่ายบุคคลที่รับคนเข้าได้ ไม่จำเป็นต้องแก้
  // ข้อมูลหรือจัดการบัญชีของคนทั้งบริษัท (ดู employee.create ใน lib/rbac.js)
  canCreate = canManage,
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(() => emptyForm(companyId));

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const multiCompany = companies.length > 1;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/employees', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'เพิ่มพนักงานไม่สำเร็จ');
        return;
      }
      toast.success(`เพิ่ม ${data.employee.employeeCode} แล้ว`);
      setOpen(false);
      setForm(emptyForm(companyId));
      router.push(`/employees/${data.employee.id}`);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  // แผนกของบริษัทที่กำลังจะเพิ่มพนักงานเข้าไป ไม่ใช่ของบริษัทที่กำลังดูอยู่
  const availableDepartments = departments.filter((d) => d.companyId === (form.companyId || companyId));

  return (
    <div className="flex flex-wrap items-center gap-2">
      {multiCompany ? (
        <span className="flex items-center gap-1.5">
          <Building2 size={15} className="text-[var(--color-ink-muted)]" />
          <select
            className="select h-9 py-0 w-56"
            value={companyId ?? ''}
            onChange={(e) => router.push(e.target.value ? `/employees?company=${e.target.value}` : '/employees')}
            aria-label="เลือกบริษัท"
          >
            <option value="">ทุกบริษัท</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </span>
      ) : null}

      <ExportButton type="employees" />

      {canCreate ? (
        <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
          <Plus size={15} /> เพิ่มพนักงานใหม่
        </button>
      ) : null}

      {open ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setOpen(false)}>
          <form
            onSubmit={submit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl text-start"
          >
            <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
              <div>
                <h3 className="font-semibold">เพิ่มพนักงานใหม่</h3>
                <p className="text-xs text-[var(--color-ink-muted)]">
                  สร้างบัญชีเข้าระบบให้ทีหลังได้ที่แท็บ &ldquo;บัญชีและสิทธิ์&rdquo; ของพนักงานคนนั้น
                </p>
              </div>
              <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setOpen(false)} aria-label="ปิด">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 grid gap-4 sm:grid-cols-2">
              {multiCompany ? (
                <Field label="บริษัท" required wide>
                  <select className="select" value={form.companyId} onChange={set('companyId')} required>
                    <option value="">เลือกบริษัท</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}

              <Field label="ชื่อ" required>
                <input className="input" value={form.firstName} onChange={set('firstName')} required autoFocus />
              </Field>
              <Field label="นามสกุล" required>
                <input className="input" value={form.lastName} onChange={set('lastName')} required />
              </Field>

              <Field label="ชื่อเล่น">
                <input className="input" value={form.nickname} onChange={set('nickname')} />
              </Field>
              <Field label="รหัสพนักงาน" hint="เว้นว่างให้ระบบออกเลขต่อให้อัตโนมัติ">
                <input className="input tnum" value={form.employeeCode} onChange={set('employeeCode')} />
              </Field>

              <Field label="ตำแหน่ง">
                <input className="input" value={form.position} onChange={set('position')} placeholder="เช่น พนักงานขับรถ" />
              </Field>
              <Field label="แผนก">
                <select className="select" value={form.departmentId} onChange={set('departmentId')}>
                  <option value="">ไม่ระบุ</option>
                  {availableDepartments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="ประเภทการจ้าง">
                <select className="select" value={form.employmentType} onChange={set('employmentType')}>
                  {EMPLOYMENT_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="วันที่เริ่มงาน">
                <input type="date" className="input" value={form.hireDate} onChange={set('hireDate')} />
              </Field>

              <Field label="เบอร์โทร">
                <input className="input" value={form.phone} onChange={set('phone')} />
              </Field>
              <Field label="อีเมลส่วนตัว">
                <input type="email" className="input" value={form.personalEmail} onChange={set('personalEmail')} />
              </Field>

              <Field label="เงินเดือน (บาท)" hint="ใส่ทีหลังได้ — ใช้ตอนคำนวณรอบเงินเดือน">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="input tnum text-end"
                  value={form.baseSalary}
                  onChange={set('baseSalary')}
                />
              </Field>
              <Field label="ธนาคาร">
                <input className="input" value={form.bankName} onChange={set('bankName')} placeholder="เช่น กสิกรไทย" />
              </Field>

              <Field label="เลขบัตรประชาชน" hint="เข้ารหัสก่อนบันทึก และแสดงเป็นค่าปิดบังเสมอ">
                <input className="input tnum" value={form.nationalId} onChange={set('nationalId')} maxLength={17} />
              </Field>
              <Field label="เลขบัญชีธนาคาร" hint="เข้ารหัสก่อนบันทึกเช่นกัน">
                <input className="input tnum" value={form.bankAccount} onChange={set('bankAccount')} />
              </Field>
            </div>

            <div className="sticky bottom-0 flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)] bg-[var(--color-surface)]">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
                ยกเลิก
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} เพิ่มพนักงาน
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function emptyForm(companyId) {
  return {
    companyId: companyId ?? '',
    firstName: '',
    lastName: '',
    nickname: '',
    employeeCode: '',
    position: '',
    departmentId: '',
    employmentType: 'fulltime',
    hireDate: '',
    phone: '',
    personalEmail: '',
    baseSalary: '',
    bankName: '',
    nationalId: '',
    bankAccount: '',
  };
}

function Field({ label, hint, required, wide, children }) {
  return (
    <div className={`field mb-0 ${wide ? 'sm:col-span-2' : ''}`}>
      <label className="label">
        {label} {required ? <span className="text-[var(--color-danger)]">*</span> : null}
      </label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}
