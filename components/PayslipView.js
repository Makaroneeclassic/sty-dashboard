import { formatBaht, formatDateTh } from '@/lib/thai';
import { bahtText } from '@/lib/tax';
import { PAY_METHOD_LABEL } from '@/lib/expense';
import { formatMinutes } from '@/lib/attendance';

/**
 * สลิปเงินเดือนขนาด A4 สำหรับพิมพ์หรือบันทึกเป็น PDF
 *
 * โครงเดียวกับ DocumentView (เอกสารขาย): หัวบริษัทจาก snapshot ตาราง
 * เงินได้–เงินหัก แล้วปิดท้ายด้วยยอดสุทธิเป็นตัวอักษร ซึ่งเป็นสิ่งที่ธนาคารและ
 * ฝ่ายบุคคลใช้ตรวจว่าตัวเลขไม่ถูกแก้ระหว่างทาง
 *
 * ตั้งใจไม่ใส่ปุ่มหรือสิ่งที่กดได้ในนี้เลย — คอมโพเนนต์นี้ถูกเรนเดอร์ทั้งบนหน้าจอ
 * และบนกระดาษ อะไรที่กดได้จะกลายเป็นขยะเมื่อพิมพ์ออกมา
 */
export default function PayslipView({ slip, period, company, employee }) {
  const earnings = (slip.lines ?? []).filter((l) => l.kind === 'earning');
  const deductions = (slip.lines ?? []).filter((l) => l.kind === 'deduction');

  const who = `${employee?.firstName ?? ''} ${employee?.lastName ?? ''}`.trim();

  return (
    <article className="doc-page">
      {/* ---- หัวเอกสาร ---- */}
      <header className="flex items-start justify-between gap-6 pb-4 border-b-2 border-[var(--color-ink)]">
        <div className="min-w-0">
          <h1 className="text-lg font-bold">{company?.legalName || company?.name}</h1>
          {company?.addressLine ? (
            <p className="text-xs mt-1 leading-relaxed">
              {[company.addressLine, company.subDistrict, company.district, company.province, company.postalCode]
                .filter(Boolean)
                .join(' ')}
            </p>
          ) : null}
          {company?.taxId ? <p className="text-xs">เลขประจำตัวผู้เสียภาษี {company.taxId}</p> : null}
        </div>

        <div className="text-end shrink-0">
          <h2 className="text-xl font-bold">สลิปเงินเดือน</h2>
          <p className="text-sm">PAY SLIP</p>
          <p className="text-sm mt-1.5 tnum">งวด {period?.label}</p>
          {period?.payDate ? (
            <p className="text-xs">วันที่จ่าย {formatDateTh(period.payDate)}</p>
          ) : null}
        </div>
      </header>

      {/* ---- ข้อมูลพนักงาน ---- */}
      <section className="grid grid-cols-2 gap-x-8 gap-y-1 py-4 text-sm border-b border-[var(--color-line)]">
        <Field label="ชื่อพนักงาน" value={who} />
        <Field label="รหัสพนักงาน" value={employee?.employeeCode} />
        <Field label="ตำแหน่ง" value={employee?.position ?? '-'} />
        <Field label="แผนก" value={employee?.department?.name ?? '-'} />
        <Field
          label="ช่วงที่คิด"
          value={
            period?.periodStart && period?.periodEnd
              ? `${formatDateTh(period.periodStart)} – ${formatDateTh(period.periodEnd)}`
              : '-'
          }
        />
        <Field label="วิธีจ่าย" value={PAY_METHOD_LABEL[period?.payMethod] ?? 'โอนเข้าบัญชี'} />
      </section>

      {/* ---- เงินได้ / เงินหัก ---- */}
      <section className="grid grid-cols-2 gap-8 py-4">
        <div>
          <h3 className="text-sm font-bold pb-1.5 mb-2 border-b border-[var(--color-line)]">เงินได้</h3>
          <dl className="space-y-1 text-sm">
            <Money label="เงินเดือน" value={slip.baseSalary} />
            {Number(slip.overtimeAmount) > 0 ? (
              <Money
                label={`ค่าล่วงเวลา${Number(slip.overtimeHours) > 0 ? ` (${Number(slip.overtimeHours)} ชม.)` : ''}`}
                value={slip.overtimeAmount}
              />
            ) : null}
            {earnings.map((l) => (
              <Money key={l.id ?? l.label} label={l.label} value={l.amount} />
            ))}
            <div className="pt-1.5 mt-1.5 border-t border-[var(--color-line)] font-semibold">
              <Money label="รวมเงินได้" value={slip.grossPay} />
            </div>
          </dl>
        </div>

        <div>
          <h3 className="text-sm font-bold pb-1.5 mb-2 border-b border-[var(--color-line)]">เงินหัก</h3>
          <dl className="space-y-1 text-sm">
            <Money
              label={
                slip.employee?.socialSecurityExempt
                  ? 'ประกันสังคม (ไม่อยู่ในระบบ)'
                  : `ประกันสังคม${period?.socialSecurityRate ? ` (${Number(period.socialSecurityRate)}%)` : ''}`
              }
              value={slip.socialSecurity}
            />
            <Money label="ภาษีหัก ณ ที่จ่าย" value={slip.withholdingTax} />
            {deductions.map((l) => (
              <Money key={l.id ?? l.label} label={l.label} value={l.amount} />
            ))}
            <div className="pt-1.5 mt-1.5 border-t border-[var(--color-line)] font-semibold">
              <Money label="รวมเงินหัก" value={slip.deductionTotal} />
            </div>
          </dl>
        </div>
      </section>

      {/* ---- สรุปการมาทำงานของงวดนี้ ----
           ตัวเลขประกอบ ไม่ได้เข้าไปในยอดเงินใด ๆ — มีไว้ให้พนักงานตรวจกับความจำตัวเอง
           ได้ว่าวันที่ระบบนับตรงกับที่มาจริงไหม ก่อนจะไปทักฝ่ายบุคคล */}
      {slip.attendanceDays > 0 ? (
        <section className="border border-[var(--color-line)] px-4 py-2.5 mb-3 text-xs">
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            <span>
              มาทำงาน <b className="tnum">{slip.attendanceDays}</b> วัน
            </span>
            <span>
              ชั่วโมงทำงานรวม <b className="tnum">{formatMinutes(slip.workedMinutes)}</b> ชม.
            </span>
            <span>
              มาสาย <b className="tnum">{slip.lateCount}</b> ครั้ง
              {slip.lateMinutes > 0 ? ` (รวม ${slip.lateMinutes} นาที)` : ''}
            </span>
            {slip.earlyLeaveCount > 0 ? (
              <span>
                กลับก่อนเวลา <b className="tnum">{slip.earlyLeaveCount}</b> ครั้ง
              </span>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* ---- ยอดสุทธิ ---- */}
      <section className="border-2 border-[var(--color-ink)] px-4 py-3">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-sm font-bold">ยอดจ่ายสุทธิ</span>
          <span className="text-xl font-bold tnum">{formatBaht(slip.netPay)}</span>
        </div>
        <p className="text-xs mt-1 text-end">({bahtText(Number(slip.netPay))})</p>
      </section>

      {slip.note ? (
        <p className="text-xs mt-3">
          <span className="font-semibold">หมายเหตุ:</span> {slip.note}
        </p>
      ) : null}

      {/* ---- ลายเซ็น ---- */}
      <footer className="grid grid-cols-2 gap-8 mt-10 text-xs text-center">
        <div>
          <div className="border-b border-[var(--color-ink)] h-12" />
          <p className="mt-1.5">ผู้รับเงิน</p>
          <p className="text-[var(--color-ink-muted)]">({who})</p>
        </div>
        <div>
          <div className="border-b border-[var(--color-ink)] h-12" />
          <p className="mt-1.5">ผู้จ่ายเงิน</p>
          <p className="text-[var(--color-ink-muted)]">
            ({company?.authorizedSigner || '.....................'})
          </p>
        </div>
      </footer>

      <p className="text-[0.625rem] text-[var(--color-ink-muted)] mt-6 text-center">
        เอกสารนี้เป็นข้อมูลส่วนบุคคล โปรดเก็บรักษาเป็นความลับ ·
        ออกจากระบบเมื่อ {formatDateTh(new Date())}
      </p>
    </article>
  );
}

function Field({ label, value }) {
  return (
    <div className="flex gap-2">
      <span className="text-[var(--color-ink-muted)] shrink-0">{label}:</span>
      <span className="font-medium">{value || '-'}</span>
    </div>
  );
}

function Money({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt>{label}</dt>
      <dd className="tnum">{formatBaht(value, { symbol: false })}</dd>
    </div>
  );
}
