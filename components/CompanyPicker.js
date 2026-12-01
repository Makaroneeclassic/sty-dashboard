'use client';

/**
 * เลือกบริษัทในเครือที่เอกสารนี้ขอในนาม — ใบขอซื้อ · ใบเบิกจ่าย · เงินทดรองจ่าย
 *
 * บริษัทที่เลือกเป็นเจ้าของใบ: ใช้เลขที่ชุดของบริษัทนั้น และเข้าคิวผู้อนุมัติของบริษัทนั้น
 * ซ่อนตัวเองเมื่อมีบริษัทเดียว — ช่องที่เลือกได้ทางเดียวคือสิ่งรบกวน
 *
 * @param {Array<{id, code, name, vatRegistered?}>} companies
 */
export default function CompanyPicker({ companies = [], value, onChange, inputId = 'company-picker', label = 'ขอในนามบริษัท', hint }) {
  if (companies.length < 2) return null;
  return (
    <div className="field">
      <label className="label" htmlFor={inputId}>
        {label} <span className="text-[var(--color-danger)]">*</span>
      </label>
      <select id={inputId} className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        {companies.map((c) => (
          <option key={c.id} value={c.id}>
            {c.code} · {c.name}
            {c.vatRegistered ? ' (จด VAT)' : ''}
          </option>
        ))}
      </select>
      <p className="hint">{hint ?? 'ใบนี้จะเข้าคิวผู้อนุมัติของบริษัทที่เลือก และใช้เลขที่เอกสารของบริษัทนั้น'}</p>
    </div>
  );
}
