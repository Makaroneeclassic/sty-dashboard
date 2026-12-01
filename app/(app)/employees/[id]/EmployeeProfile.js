'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  CloudUpload,
  FileText,
  IdCard,
  LoaderCircle,
  Lock,
  Save,
  Trash2,
  Briefcase,
  ShieldCheck,
  CalendarDays,
  Eye,
  EyeOff,
  Download,
  Printer,
} from 'lucide-react';
import AccountPanel from './AccountPanel';
import LeaveQuotaPanel from './LeaveQuotaPanel';
import PhotoUpload from '@/components/PhotoUpload';
import SlipViewer from '@/components/SlipViewer';
import { Card, EmptyState } from '@/components/ui';
import { formatDateTh, formatFileSize, formatBaht, toISODate } from '@/lib/thai';
import { uploadWithProgress } from '@/lib/upload-client';

/** ช่องที่เก็บเข้ารหัสไว้ — หน้าจอเห็นแบบปิดบังจนกว่าจะกดขอดู */
const SENSITIVE = ['nationalId', 'bankAccount', 'socialSecurityNo', 'taxpayerId'];
import {
  EMPLOYEE_DOC_CATEGORIES,
  GENDER_OPTIONS,
  MARITAL_OPTIONS,
  EMPLOYMENT_TYPES,
  EDUCATION_LEVELS,
  docCategoryLabel,
} from '@/lib/employee';

const TABS = [
  { key: 'personal', label: 'ข้อมูลส่วนตัว', icon: IdCard },
  { key: 'work', label: 'ข้อมูลการจ้าง', icon: Briefcase },
  { key: 'documents', label: 'เอกสารส่วนตัว', icon: FileText },
  // โควต้าวันลา + ประวัติการใช้ — พนักงานเปิดดูของตัวเองได้ ปลายทางเป็นคนคุมว่า
  // ใครแก้โควต้าได้ (สิทธิ์ leave.balance.adjust) หน้าจอจึงไม่ต้องซ่อนแท็บนี้
  { key: 'leave', label: 'วันลาและโควต้า', icon: CalendarDays },
  // แท็บบัญชีเห็นเฉพาะผู้ที่มีสิทธิ์จัดการพนักงาน — พนักงานทั่วไปไม่เห็นแท็บนี้เลย
  { key: 'account', label: 'บัญชีและสิทธิ์', icon: ShieldCheck, adminOnly: true },
];

/**
 * โปรไฟล์พนักงาน — ข้อมูลส่วนตัว ข้อมูลการจ้าง และเอกสารแนบ
 *
 * ช่องข้อมูลอ่อนไหว (เลขบัตร ปชช. / บัญชีธนาคาร / ประกันสังคม) แสดงเป็นค่าที่
 * ปิดบังไว้ เช่น ••••1234 ถ้าไม่แตะช่อง ระบบจะไม่เขียนทับค่าเดิม
 * พิมพ์ทับเมื่อไรจึงจะถือว่าแก้ค่าใหม่ — ค่าเต็มไม่เคยถูกส่งกลับมาที่เบราว์เซอร์
 */
export default function EmployeeProfile({
  employee,
  departments,
  documents,
  canEditAdminFields,
  canDeleteDocuments,
  canSeeSalary,
  // ขอดูเลขบัตรประชาชน/เลขบัญชีแบบเต็มได้ไหม (ดู employee.sensitive.view)
  canSeeSensitive = false,
}) {
  const router = useRouter();
  const [tab, setTab] = useState('personal');
  const [form, setForm] = useState(() => ({
    ...employee,
    birthDate: employee.birthDate ? employee.birthDate.slice(0, 10) : '',
    hireDate: employee.hireDate ? employee.hireDate.slice(0, 10) : '',
    probationEndDate: employee.probationEndDate ? employee.probationEndDate.slice(0, 10) : '',
    resignDate: employee.resignDate ? employee.resignDate.slice(0, 10) : '',
  }));
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  /**
   * เลขอ่อนไหวแบบเต็ม — ขอจากเซิร์ฟเวอร์ตอนกดเท่านั้น
   *
   * เก็บค่าที่ปิดบังไว้ต่างหาก เพื่อให้กด "ซ่อน" แล้วกลับไปเป็นเหมือนเดิมได้
   * โดยไม่ต้องโหลดหน้าใหม่ — และเพื่อให้รู้ว่าช่องไหนถูกผู้ใช้แก้เองระหว่างนั้น
   */
  const [revealing, setRevealing] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [maskedValues] = useState(() =>
    Object.fromEntries(SENSITIVE.map((k) => [k, employee[k] ?? ''])),
  );

  async function revealSensitive() {
    setRevealing(true);
    try {
      const res = await fetch(`/api/employees/${employee.id}/sensitive`);
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ขอดูข้อมูลไม่สำเร็จ');
        return;
      }
      setForm((f) => ({
        ...f,
        ...Object.fromEntries(SENSITIVE.map((k) => [k, data.values?.[k] ?? ''])),
      }));
      setRevealed(true);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setRevealing(false);
    }
  }

  function hideSensitive() {
    setForm((f) => ({ ...f, ...maskedValues }));
    setRevealed(false);
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/employees/${employee.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success('บันทึกข้อมูลแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--color-line)]">
        <div className="flex gap-1 overflow-x-auto">
          {TABS.filter((t) => !t.adminOnly || canEditAdminFields).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-b-2 -mb-px whitespace-nowrap transition-colors ${
                  tab === t.key
                    ? 'border-[var(--color-brand)] text-[var(--color-brand)]'
                    : 'border-transparent text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'
                }`}
              >
                <Icon size={15} /> {t.label}
                {t.key === 'documents' ? (
                  <span className="text-xs text-[var(--color-ink-muted)] tnum">{documents.length}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* แท็บเอกสารและบัญชีบันทึกเองในตัว ไม่ต้องมีปุ่มบันทึกรวมด้านบน */}
        {tab !== 'documents' && tab !== 'account' ? (
          <button className="btn btn-primary btn-sm mb-1" onClick={save} disabled={busy}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
            บันทึก
          </button>
        ) : null}
      </div>

      {tab === 'account' ? <AccountPanel employeeId={employee.id} /> : null}

      {tab === 'leave' ? <LeaveQuotaPanel employeeId={employee.id} /> : null}

      {/* ---------- ข้อมูลส่วนตัว ---------- */}
      {tab === 'personal' ? (
        <form onSubmit={save} className="space-y-4">
          <Card title="รูปพนักงาน">
            <PhotoUpload
              purpose="employee"
              shape="circle"
              label="รูปประจำตัว"
              hint="ใช้ในหน้ารายชื่อพนักงานและสลิปเงินเดือน — PNG, JPEG หรือ WebP ไม่เกิน 8 MB"
              value={form.photoKey ?? ''}
              url={employee.photoUrl}
              onChange={(next) => setForm((f) => ({ ...f, photoKey: next?.key ?? '' }))}
            />
          </Card>

          <Card title="ข้อมูลทั่วไป">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="คำนำหน้า" id="e-title" value={form.titleTh} onChange={set('titleTh')} placeholder="นาย / นาง / นางสาว" />
              <Field label="ชื่อ (ไทย)" id="e-fn" value={form.firstName} onChange={set('firstName')} disabled={!canEditAdminFields} />
              <Field label="นามสกุล (ไทย)" id="e-ln" value={form.lastName} onChange={set('lastName')} disabled={!canEditAdminFields} />
              <Field label="ชื่อเล่น" id="e-nick" value={form.nickname} onChange={set('nickname')} />
              <Field label="ชื่อ (อังกฤษ)" id="e-fne" value={form.firstNameEn} onChange={set('firstNameEn')} />
              <Field label="นามสกุล (อังกฤษ)" id="e-lne" value={form.lastNameEn} onChange={set('lastNameEn')} />
              <Field label="วันเกิด" id="e-bd" type="date" value={form.birthDate} onChange={set('birthDate')} max={toISODate(new Date())} />
              <Select label="เพศ" id="e-gender" value={form.gender} onChange={set('gender')} options={GENDER_OPTIONS} />
              <Select label="สถานภาพ" id="e-marital" value={form.maritalStatus} onChange={set('maritalStatus')} options={MARITAL_OPTIONS} />
              <Field label="สัญชาติ" id="e-nat" value={form.nationality} onChange={set('nationality')} placeholder="ไทย" />
              <Field label="ศาสนา" id="e-rel" value={form.religion} onChange={set('religion')} />
              <Field label="กรุ๊ปเลือด" id="e-blood" value={form.bloodType} onChange={set('bloodType')} maxLength={3} placeholder="A / B / O / AB" />
            </div>
          </Card>

          <Card title="การติดต่อ">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="โทรศัพท์" id="e-phone" value={form.phone} onChange={set('phone')} />
              <Field label="อีเมลส่วนตัว" id="e-pemail" type="email" value={form.personalEmail} onChange={set('personalEmail')} />
              <Field label="LINE ID" id="e-line" value={form.lineId} onChange={set('lineId')} />
            </div>
          </Card>

          <Card title="ที่อยู่ตามทะเบียนบ้าน">
            <div className="grid gap-4 sm:grid-cols-4">
              <Field label="บ้านเลขที่ / ถนน" id="e-addr" value={form.addressLine} onChange={set('addressLine')} textarea full />
              <Field label="แขวง/ตำบล" id="e-sub" value={form.subDistrict} onChange={set('subDistrict')} />
              <Field label="เขต/อำเภอ" id="e-dist" value={form.district} onChange={set('district')} />
              <Field label="จังหวัด" id="e-prov" value={form.province} onChange={set('province')} />
              <Field label="รหัสไปรษณีย์" id="e-post" value={form.postalCode} onChange={set('postalCode')} maxLength={5} />
              <Field
                label="ที่อยู่ปัจจุบัน"
                id="e-cur"
                value={form.currentAddress}
                onChange={set('currentAddress')}
                textarea
                full
                hint="เว้นว่าง = ใช้ที่อยู่เดียวกับทะเบียนบ้าน"
              />
            </div>
          </Card>

          <Card title="ผู้ติดต่อกรณีฉุกเฉิน">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="ชื่อ-นามสกุล" id="e-emn" value={form.emergencyName} onChange={set('emergencyName')} />
              <Field label="ความสัมพันธ์" id="e-emr" value={form.emergencyRelation} onChange={set('emergencyRelation')} placeholder="บิดา / มารดา / คู่สมรส" />
              <Field label="เบอร์โทร" id="e-emp" value={form.emergencyPhone} onChange={set('emergencyPhone')} />
            </div>
          </Card>

          <Card title="การศึกษา">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="field">
                <label className="label" htmlFor="e-edu">ระดับการศึกษา</label>
                <select id="e-edu" className="select" value={form.educationLevel ?? ''} onChange={set('educationLevel')}>
                  <option value="">— ไม่ระบุ —</option>
                  {EDUCATION_LEVELS.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </div>
              <Field label="สาขาวิชา" id="e-major" value={form.educationMajor} onChange={set('educationMajor')} />
              <Field label="สถาบัน" id="e-inst" value={form.educationInstitute} onChange={set('educationInstitute')} />
            </div>
          </Card>

          <Card title="ข้อมูลที่เข้ารหัสไว้">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <p className="text-xs text-[var(--color-ink-soft)] flex items-start gap-1.5 flex-1 min-w-56">
                <Lock size={13} className="mt-0.5 shrink-0" />
                {revealed
                  ? 'กำลังแสดงเลขเต็ม — การขอดูถูกบันทึกไว้ในประวัติการใช้งานแล้ว ปิดหน้านี้แล้วจะกลับไปปิดบังเหมือนเดิม'
                  : 'ข้อมูลกลุ่มนี้เข้ารหัส AES-256-GCM ก่อนบันทึกลงฐานข้อมูลตามหลัก PDPA — หน้าจอแสดงเฉพาะเลขท้าย ถ้าไม่แก้ช่องไหน ระบบจะไม่เขียนทับค่าเดิม'}
              </p>

              {/* ขอดูเลขเต็มเป็นครั้ง ๆ ไม่ใช่ส่งมากับทุกการเปิดหน้า — หน้าจอที่เปิดค้าง
                  ไว้หรือถูกแชร์จอจะได้ไม่ทำให้เลขที่เอาไปสวมรอยได้หลุดโดยไม่ตั้งใจ */}
              {canSeeSensitive ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm shrink-0"
                  onClick={revealed ? hideSensitive : revealSensitive}
                  disabled={revealing}
                >
                  {revealing ? (
                    <LoaderCircle size={14} className="animate-spin" />
                  ) : revealed ? (
                    <EyeOff size={14} />
                  ) : (
                    <Eye size={14} />
                  )}
                  {revealed ? 'ซ่อนเลขเต็ม' : 'แสดงเลขเต็ม'}
                </button>
              ) : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="เลขบัตรประชาชน" id="e-nid" value={form.nationalId} onChange={set('nationalId')} />
              <Field label="เลขประกันสังคม" id="e-sso" value={form.socialSecurityNo} onChange={set('socialSecurityNo')} />
              <Field label="เลขประจำตัวผู้เสียภาษี" id="e-tid" value={form.taxpayerId} onChange={set('taxpayerId')} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="ธนาคาร" id="e-bank" value={form.bankName} onChange={set('bankName')} disabled={!canEditAdminFields} />
                <Field label="เลขที่บัญชี" id="e-bankno" value={form.bankAccount} onChange={set('bankAccount')} />
              </div>
            </div>
          </Card>
        </form>
      ) : null}

      {/* ---------- ข้อมูลการจ้าง ---------- */}
      {tab === 'work' ? (
        <form onSubmit={save}>
          <Card title="ข้อมูลการจ้างงาน">
            {!canEditAdminFields ? (
              <p className="text-xs text-[var(--color-ink-soft)] mb-3">
                ข้อมูลส่วนนี้แก้ไขได้เฉพาะฝ่ายบุคคลและผู้บริหาร
              </p>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="รหัสพนักงาน" id="e-code" value={form.employeeCode} onChange={set('employeeCode')} disabled={!canEditAdminFields} />
              <Field label="ตำแหน่ง" id="e-pos" value={form.position} onChange={set('position')} disabled={!canEditAdminFields} />
              <div className="field">
                <label className="label" htmlFor="e-dept">แผนก</label>
                <select id="e-dept" className="select" value={form.departmentId ?? ''} onChange={set('departmentId')} disabled={!canEditAdminFields}>
                  <option value="">— ไม่ระบุ —</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </div>
              <Select
                label="ประเภทการจ้าง"
                id="e-emptype"
                value={form.employmentType}
                onChange={set('employmentType')}
                options={EMPLOYMENT_TYPES}
                disabled={!canEditAdminFields}
              />
              <Field label="วันที่เริ่มงาน" id="e-hire" type="date" value={form.hireDate} onChange={set('hireDate')} disabled={!canEditAdminFields} />
              <Field label="ครบทดลองงาน" id="e-prob" type="date" value={form.probationEndDate} onChange={set('probationEndDate')} disabled={!canEditAdminFields} />
              {canSeeSalary ? (
                <Field
                  label="เงินเดือน (บาท)"
                  id="e-salary"
                  type="number"
                  step="0.01"
                  value={form.baseSalary ?? ''}
                  onChange={set('baseSalary')}
                  hint="ใช้คำนวณค่า OT และสลิปเงินเดือน"
                />
              ) : null}
              {/* เบี้ยเลี้ยงต่อวัน — ตั้งรายคนเพราะคนละหน้างานได้ไม่เท่ากัน
                  ค่านี้ถูกคัดลอกลงใบเบิกตอนยื่น ปรับทีหลังจึงไม่กระทบใบเก่า */}
              {canSeeSalary ? (
                <Field
                  label="เบี้ยเลี้ยงต่อวัน (บาท)"
                  id="e-allowance"
                  type="number"
                  step="0.01"
                  value={form.allowanceRate ?? ''}
                  onChange={set('allowanceRate')}
                  hint="ใช้ตอนพนักงานเบิกเบี้ยเลี้ยงในใบเบิก OT — เว้นว่างถ้าคนนี้ไม่มีเบี้ยเลี้ยง"
                />
              ) : null}

              {/* ---- OT เรทพิเศษ ----
                  บางคนตกลงค่า OT เป็นตัวเลขตายตัว ไม่ได้อิงเงินเดือน (พาร์ทไทม์ ·
                  คนที่เงินเดือนไม่สะท้อนค่าแรงจริง) ถ้าไม่มีทางตั้งตรงนี้ คนก็จะไป
                  ปลอมตัวเลขเงินเดือนให้ค่า OT ออกมาถูก แล้วสลิปกับประกันสังคมเพี้ยนตาม */}
              {canSeeSalary ? (
                <div className="field sm:col-span-3">
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={Boolean(form.otFlatEnabled)}
                      disabled={!canEditAdminFields}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, otFlatEnabled: e.target.checked }))
                      }
                    />
                    <span>
                      จ่าย OT เรทพิเศษ — ใช้กับ OT ปฏิบัติงานขับรถ
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        กำหนดเป็นบาทต่อชั่วโมงตรง ๆ และไม่คูณตัวคูณวันหยุด — OT 3 ชม. ที่ชั่วโมงละ 100 = 300 บาท ·
                        OT ทั่วไปที่ไม่ใช่งานขับรถยังคิดจากเงินเดือนตามปกติ
                      </span>
                    </span>
                  </label>

                  {form.otFlatEnabled ? (
                    <div className="mt-2 max-w-xs">
                      <Field
                        label="ค่า OT ต่อชั่วโมง (บาท)"
                        id="e-otflat"
                        type="number"
                        step="0.01"
                        min="0"
                        value={form.otFlatRate ?? ''}
                        onChange={set('otFlatRate')}
                        disabled={!canEditAdminFields}
                        hint={
                          Number(form.otFlatRate) > 0
                            ? `ตัวอย่าง: OT 3 ชม. = ${(Number(form.otFlatRate) * 3).toLocaleString('th-TH')} บาท`
                            : 'ยังไม่ใส่ราคา — ยื่น OT ขับรถไม่ได้จนกว่าจะใส่'
                        }
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
              {/* ---- ยกเว้นประกันสังคม ----
                  เดิมเปิด/ปิดได้แค่ระดับบริษัท คนที่ไม่ได้อยู่ในระบบ (กรรมการ ·
                  อายุเกินเกณฑ์ · ผู้รับเหมาที่ส่งเงินสมทบเอง) จึงต้องไปใส่รายการหัก
                  กลับเป็นบวกทีละสลิปทุกเดือน แล้วหายทันทีที่กดคำนวณรอบใหม่ */}
              {canSeeSalary ? (
                <div className="field sm:col-span-3">
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={Boolean(form.socialSecurityExempt)}
                      disabled={!canEditAdminFields}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, socialSecurityExempt: e.target.checked }))
                      }
                    />
                    <span>
                      ไม่รับสิทธิ์ประกันสังคม (ไม่หักเงินสมทบ)
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        ติ๊กเมื่อคนนี้ไม่ได้อยู่ในระบบประกันสังคม — สลิปจะหักประกันสังคมเป็น 0
                        ไม่ว่าบริษัทจะตั้งอัตราไว้เท่าไร
                      </span>
                    </span>
                  </label>

                  {form.socialSecurityExempt ? (
                    <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
                      มีผลกับสลิปที่คิดใหม่หลังจากนี้ — สลิปของรอบที่ปิดไปแล้วไม่เปลี่ยนตาม
                      ถ้าต้องการให้มีผลกับรอบที่ยังเปิดอยู่ ให้กดคำนวณรอบใหม่อีกครั้ง
                    </p>
                  ) : null}
                </div>
              ) : null}
              {/* ---- ไม่ต้องลงเวลา ---- ไม่ผูกกับสิทธิ์ดูเงินเดือน — เป็นเรื่องเวลาทำงาน */}
              <div className="field sm:col-span-3">
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={Boolean(form.attendanceExempt)}
                    disabled={!canEditAdminFields}
                    onChange={(e) => setForm((f) => ({ ...f, attendanceExempt: e.target.checked }))}
                  />
                  <span>
                    ไม่ต้องกดลงเวลาเข้างาน
                    <span className="block text-xs text-[var(--color-ink-muted)]">
                      เช่น ผู้บริหาร พนักงานขาย/งานนอกสถานที่ — ไม่ถูกนับเป็นคนที่ยังไม่เช็คอิน
                      และหน้าแรกจะไม่ขึ้นแผงเช็คอิน (ยังลงเวลาเองได้ที่หน้าลงเวลาถ้าต้องการ)
                    </span>
                  </span>
                </label>
              </div>
              <Field label="วันที่ลาออก" id="e-resign" type="date" value={form.resignDate} onChange={set('resignDate')} disabled={!canEditAdminFields} />
              <Field label="หมายเหตุ" id="e-note" value={form.note} onChange={set('note')} disabled={!canEditAdminFields} textarea full />
            </div>
{/* OT ขับรถใช้เรทพิเศษ · OT ทั่วไปยังคิดจากเงินเดือน — แสดงทั้งสองตัวเลขที่ใช้จริง */}
            {canSeeSalary && (form.baseSalary || (Number(form.otFlatRate) > 0 && form.otFlatEnabled)) ? (
              <p className="mt-3 text-xs text-[var(--color-ink-muted)]">
                {Number(form.otFlatRate) > 0 && form.otFlatEnabled ? (
                  <>
                    OT ขับรถ <strong>{formatBaht(Number(form.otFlatRate))}/ชม.</strong> (ไม่คูณตัวคูณ)
                    {form.baseSalary ? ' · ' : ''}
                  </>
                ) : null}
                {form.baseSalary
                  ? `OT ทั่วไปคิดจากค่าจ้างรายชั่วโมงโดยประมาณ ${formatBaht(Number(form.baseSalary) / 30 / 8)} (เงินเดือน ÷ 30 วัน ÷ 8 ชม.)`
                  : ''}
              </p>
            ) : null}
          </Card>
        </form>
      ) : null}

      {/* ---------- เอกสาร ---------- */}
      {tab === 'documents' ? (
        <DocumentsTab
          employeeId={employee.id}
          documents={documents}
          canDelete={canDeleteDocuments}
          onChanged={() => router.refresh()}
        />
      ) : null}
    </div>
  );
}

// -----------------------------------------------------------------------------

function DocumentsTab({ employeeId, documents, canDelete, onChanged }) {
  const fileRef = useRef(null);
  const [file, setFile] = useState(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [meta, setMeta] = useState({ title: '', category: 'id_card', expiresAt: '' });
  const [viewing, setViewing] = useState(null);
  const [printing, setPrinting] = useState(null);

  async function print(d) {
    setPrinting(d.id);
    try {
      await printDocument(d);
    } catch (err) {
      toast.error(err.message ?? 'สั่งพิมพ์ไม่สำเร็จ');
    } finally {
      setPrinting(null);
    }
  }

  const upload = (target, blob) => uploadWithProgress(blob, target, setProgress);

  async function submit(event) {
    event.preventDefault();
    if (!file) {
      toast.error('กรุณาเลือกไฟล์');
      return;
    }
    setBusy(true);
    setProgress(0);
    try {
      const targetRes = await fetch('/api/files/target', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ filename: file.name, contentType: file.type, category: 'employee' }),
      });
      const target = await targetRes.json();
      if (!targetRes.ok) throw new Error(target.error ?? 'ขอปลายทางอัปโหลดไม่สำเร็จ');

      await upload(target, file);

      const res = await fetch(`/api/employees/${employeeId}/documents`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          storageKey: target.key,
          title: meta.title.trim() || file.name,
          category: meta.category,
          mimeType: file.type,
          fileSize: file.size,
          expiresAt: meta.expiresAt || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'บันทึกเอกสารไม่สำเร็จ');

      toast.success('อัปโหลดเอกสารแล้ว');
      setFile(null);
      setMeta({ title: '', category: 'id_card', expiresAt: '' });
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
      setProgress(0);
    }
  }

  async function remove(documentId, title) {
    if (!confirm(`ลบเอกสาร "${title}"?`)) return;
    const res = await fetch(`/api/employees/${employeeId}/documents?documentId=${documentId}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      toast.error(data.error ?? 'ลบไม่สำเร็จ');
      return;
    }
    toast.success('ลบเอกสารแล้ว');
    onChanged();
  }

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="card">
        <div className="card-header">
          <h3 className="card-title flex items-center gap-2">
            <CloudUpload size={16} /> อัปโหลดเอกสารส่วนตัว
          </h3>
        </div>
        <div className="card-body space-y-4">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="w-full border-2 border-dashed border-[var(--color-line-strong)] rounded-xl px-4 py-6
                       flex flex-col items-center gap-1.5 hover:border-[var(--color-brand)]
                       hover:bg-[var(--color-brand-soft)] transition-colors"
          >
            <CloudUpload size={24} className="text-[var(--color-ink-muted)]" />
            <span className="text-sm font-medium">{file ? file.name : 'คลิกเพื่อเลือกไฟล์'}</span>
            <span className="text-xs text-[var(--color-ink-muted)]">
              {file ? formatFileSize(file.size) : 'PDF, JPG, PNG · เก็บบน Cloudflare R2'}
            </span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,image/*"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              if (picked) {
                setFile(picked);
                if (!meta.title) setMeta((m) => ({ ...m, title: picked.name.replace(/\.[^.]+$/, '') }));
              }
            }}
          />

          {busy ? (
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-[var(--color-ink-muted)]">กำลังอัปโหลด…</span>
                <span className="tnum font-medium">{progress}%</span>
              </div>
              <div className="h-2 rounded-full bg-[var(--color-line)] overflow-hidden">
                <div className="h-full bg-[var(--color-brand)] transition-[width]" style={{ width: `${progress}%` }} />
              </div>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="field">
              <label className="label" htmlFor="d-cat">ประเภทเอกสาร</label>
              <select id="d-cat" className="select" value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value })}>
                {EMPLOYEE_DOC_CATEGORIES.map((c) => (
                  <option key={c.key} value={c.key}>{c.label}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="d-title">ชื่อเอกสาร</label>
              <input id="d-title" className="input" value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} />
            </div>
            <div className="field">
              <label className="label" htmlFor="d-exp">วันหมดอายุ</label>
              <input id="d-exp" type="date" className="input" value={meta.expiresAt} onChange={(e) => setMeta({ ...meta, expiresAt: e.target.value })} />
              <p className="hint">ระบบจะแจ้งเตือนล่วงหน้า 30 วัน</p>
            </div>
          </div>

          <div className="flex justify-end">
            <button type="submit" className="btn btn-primary" disabled={busy || !file}>
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : <CloudUpload size={16} />}
              อัปโหลด
            </button>
          </div>
        </div>
      </form>

      <Card title={`เอกสารทั้งหมด (${documents.length})`} bodyClass="">
        {documents.length === 0 ? (
          <EmptyState
            icon="FolderOpen"
            title="ยังไม่มีเอกสาร"
            description="อัปโหลดสำเนาบัตรประชาชน ทะเบียนบ้าน วุฒิการศึกษา หรือสัญญาจ้างได้ที่ด้านบน"
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>ชื่อเอกสาร</th>
                  <th>ประเภท</th>
                  <th className="num">ขนาด</th>
                  <th>วันหมดอายุ</th>
                  <th>อัปโหลดโดย</th>
                  <th>วันที่</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {documents.map((d) => {
                  const expiringSoon =
                    d.expiresAt && new Date(d.expiresAt) < new Date(Date.now() + 30 * 86_400_000);
                  return (
                    <tr key={d.id}>
                      <td>
                        <button
                          type="button"
                          onClick={() => setViewing(d)}
                          className="text-start text-[var(--color-brand)] font-medium hover:underline"
                        >
                          {d.title}
                        </button>
                      </td>
                      <td>
                        <span className="badge badge-neutral">{docCategoryLabel(d.category)}</span>
                      </td>
                      <td className="num tnum">{formatFileSize(Number(d.fileSize ?? 0))}</td>
                      <td className="whitespace-nowrap">
                        {d.expiresAt ? (
                          <span className={expiringSoon ? 'text-[var(--color-danger)] font-medium' : ''}>
                            {formatDateTh(d.expiresAt)}
                          </span>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="text-xs">{d.uploadedBy?.fullName ?? '-'}</td>
                      <td className="whitespace-nowrap text-[var(--color-ink-muted)]">{formatDateTh(d.createdAt)}</td>
                      <td>
                        <div className="flex items-center justify-end gap-0.5 whitespace-nowrap">
                          <button
                            type="button"
                            className="p-1.5 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-brand)] hover:bg-[var(--color-surface-muted)]"
                            onClick={() => setViewing(d)}
                            aria-label={`ดู ${d.title}`}
                            title="ดู"
                          >
                            <Eye size={15} />
                          </button>
                          <a
                            className="p-1.5 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-brand)] hover:bg-[var(--color-surface-muted)]"
                            href={fileUrl(d, { download: true })}
                            aria-label={`ดาวน์โหลด ${d.title}`}
                            title="ดาวน์โหลด"
                          >
                            <Download size={15} />
                          </a>
                          <button
                            type="button"
                            className="p-1.5 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-brand)] hover:bg-[var(--color-surface-muted)] disabled:opacity-50"
                            onClick={() => print(d)}
                            disabled={printing === d.id}
                            aria-label={`พิมพ์ ${d.title}`}
                            title="พิมพ์"
                          >
                            {printing === d.id ? (
                              <LoaderCircle size={15} className="animate-spin" />
                            ) : (
                              <Printer size={15} />
                            )}
                          </button>
                          {canDelete ? (
                            <button
                              type="button"
                              className="p-1.5 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-danger)] hover:bg-[var(--color-surface-muted)]"
                              onClick={() => remove(d.id, d.title)}
                              aria-label={`ลบ ${d.title}`}
                              title="ลบ"
                            >
                              <Trash2 size={15} />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {viewing ? (
        <SlipViewer
          href={fileUrl(viewing)}
          name={viewing.title}
          mimeType={viewing.mimeType}
          label="เอกสารส่วนตัว"
          onClose={() => setViewing(null)}
          actions={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <a className="btn btn-ghost btn-sm" href={fileUrl(viewing, { download: true })}>
                <Download size={14} /> ดาวน์โหลด
              </a>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => print(viewing)}
                disabled={printing === viewing.id}
              >
                {printing === viewing.id ? (
                  <LoaderCircle size={14} className="animate-spin" />
                ) : (
                  <Printer size={14} />
                )}
                พิมพ์
              </button>
            </div>
          }
        />
      ) : null}
    </div>
  );
}

/** URL ของไฟล์เอกสาร — `download` ให้ได้ไฟล์ชื่อตามเอกสาร ไม่ใช่ key สุ่ม */
function fileUrl(d, { download = false, proxy = false } = {}) {
  const base = `/api/files/${d.storageKey.split('/').map(encodeURIComponent).join('/')}`;
  if (download) return `${base}?download=1&name=${encodeURIComponent(d.title)}`;
  return proxy ? `${base}?proxy=1` : base;
}

/**
 * สั่งพิมพ์โดยไม่ออกจากหน้า — โหลดไฟล์ผ่าน proxy (โดเมนเดียวกัน) แล้วพิมพ์จาก iframe ที่ซ่อนไว้
 *
 * ต้องเป็นโดเมนเดียวกัน ไม่งั้นเรียก contentWindow.print() ของ iframe ไม่ได้
 * ไฟล์ Word/Excel เบราว์เซอร์แสดงเองไม่ได้ จึงบอกให้ดาวน์โหลดไปพิมพ์แทน
 */
async function printDocument(d) {
  const res = await fetch(fileUrl(d, { proxy: true }));
  if (!res.ok) throw new Error('โหลดไฟล์ไม่สำเร็จ');
  const blob = await res.blob();
  const type = d.mimeType || blob.type;
  const isPdf = type === 'application/pdf';
  const isImage = type.startsWith('image/');
  if (!isPdf && !isImage) {
    throw new Error('ไฟล์ชนิดนี้พิมพ์จากเบราว์เซอร์ไม่ได้ กรุณาดาวน์โหลดแล้วพิมพ์จากโปรแกรมในเครื่อง');
  }

  const url = URL.createObjectURL(isPdf ? new Blob([blob], { type: 'application/pdf' }) : blob);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';

  const cleanup = () => {
    frame.remove();
    URL.revokeObjectURL(url);
  };

  await new Promise((resolve, reject) => {
    frame.onload = () => {
      const run = () => {
        try {
          frame.contentWindow.focus();
          frame.contentWindow.print();
          resolve();
        } catch {
          reject(new Error('เบราว์เซอร์นี้สั่งพิมพ์ในหน้าไม่ได้ กรุณากดดูแล้วพิมพ์จากแท็บใหม่'));
        }
        // หน้าต่างพิมพ์บางเบราว์เซอร์ไม่บล็อก — รอให้มันอ่านไฟล์ก่อนค่อยลบ
        setTimeout(cleanup, 60_000);
      };
      if (!isImage) return run();
      const img = frame.contentDocument.querySelector('img');
      if (img.complete) run();
      else img.onload = run;
    };
    if (isImage) {
      frame.srcdoc = `<!doctype html><title>${escapeHtml(d.title)}</title><style>@page{margin:10mm}html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:100vh;object-fit:contain}</style><img src="${url}" alt="">`;
    } else {
      frame.src = url;
    }
    document.body.appendChild(frame);
  });
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

// -----------------------------------------------------------------------------

function Field({ label, id, value, onChange, hint, textarea, full, ...rest }) {
  return (
    <div className={`field ${full ? 'sm:col-span-2' : ''}`}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {textarea ? (
        <textarea id={id} className="textarea min-h-16" value={value ?? ''} onChange={onChange} {...rest} />
      ) : (
        <input id={id} className="input" value={value ?? ''} onChange={onChange} {...rest} />
      )}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

function Select({ label, id, value, onChange, options, ...rest }) {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="select" value={value ?? ''} onChange={onChange} {...rest}>
        <option value="">— ไม่ระบุ —</option>
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
