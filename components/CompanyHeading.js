import { Building2 } from 'lucide-react';

/**
 * บรรทัด "ในนามบริษัท" บนหน้ารายละเอียดใบเบิกจ่าย · เงินทดรองจ่าย · ใบขอซื้อ
 *
 * เอกสารสามชนิดนี้ขอในนามบริษัทใดก็ได้ในเครือ — ผู้อนุมัติ/ฝ่ายบัญชีต้องเห็นทันทีว่า
 * เป็นของนิติบุคคลไหน ไม่งั้นจ่ายเงินผิดบัญชีบริษัท หรือเก็บใบเสร็จผิดแฟ้ม
 */
export default function CompanyHeading({ company, label = 'ในนามบริษัท' }) {
  if (!company) return null;
  return (
    <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm">
      <Building2 size={14} className="text-[var(--color-ink-muted)]" />
      <span className="text-[var(--color-ink-muted)]">{label}:</span>
      <span className="inline-flex items-center gap-1.5 font-medium">
        <span className="w-2 h-2 rounded-full" style={{ background: company.colorHex ?? '#94A3B8' }} />
        {company.name}
      </span>
      {company.code ? <span className="badge badge-neutral">{company.code}</span> : null}
    </p>
  );
}
