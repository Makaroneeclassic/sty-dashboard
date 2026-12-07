'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Building2 } from 'lucide-react';
import { costCenterOptions, costCenterLabel, OFFICE_COST_CENTER } from '@/lib/cost-center';

/**
 * เลือก "ค่าใช้จ่ายนี้เป็นของธุรกิจไหน" — ใช้ทั้งในฟอร์มสร้างใบและบนหน้ารายละเอียด
 *
 * โหมดฟอร์ม (ส่ง value/onChange): เป็น select ธรรมดาที่ผู้เรียกเก็บค่าเอง
 * โหมดหน้ารายละเอียด (ส่ง type/id): เลือกแล้วบันทึกทันทีผ่าน /api/cost-center
 *
 * @param {string[]} [lines] คีย์สายธุรกิจที่เปิดใช้งาน — ไม่ส่ง = ทุกสายที่ระบบรู้จัก
 *
 * ระบบที่มีธุรกิจเดียวคือร้านค้า (ร้าน STY) ไม่ต้องให้ใครเลือก — ช่องนี้ซ่อนตัวเอง
 * และในโหมดฟอร์มตั้งค่าเป็น 'shop' ให้เบื้องหลัง (API ยังบังคับให้มีค่า) เปิดธุรกิจอื่น
 * เพิ่มเมื่อไร ช่องจะกลับมาให้เลือกเองโดยไม่ต้องแก้โค้ด
 */
export const SINGLE_BUSINESS_LINE = 'shop';

/** มีแค่ร้านค้า (หรือยังไม่ได้ตั้งสายธุรกิจเลย) — ไม่ต้องถามว่าเป็นต้นทุนของธุรกิจไหน */
export function isSingleBusiness(lines) {
  return Array.isArray(lines) && lines.every((l) => l === SINGLE_BUSINESS_LINE);
}
export default function CostCenterSelect({
  value,
  onChange,
  lines,
  type,
  id,
  editable = true,
  required = true,
  label = 'เป็นต้นทุนของธุรกิจ',
  inputId = 'cost-center',
}) {
  const router = useRouter();
  const [current, setCurrent] = useState(value ?? '');
  const [busy, setBusy] = useState(false);
  const options = costCenterOptions(lines);
  const persist = Boolean(type && id);
  const shown = persist ? current : (value ?? '');
  const single = isSingleBusiness(lines);

  // ธุรกิจเดียว: เติมค่าให้ฟอร์มเอง (รวมถึงตอนฟอร์มถูกล้างหลังบันทึก) — หน้ารายละเอียดไม่แตะค่าเดิม
  useEffect(() => {
    if (single && !persist && value !== SINGLE_BUSINESS_LINE) onChange?.(SINGLE_BUSINESS_LINE);
  }, [single, persist, value, onChange]);

  async function change(next) {
    if (!persist) return onChange?.(next);
    const prev = current;
    setCurrent(next);
    setBusy(true);
    try {
      const res = await fetch('/api/cost-center', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type, id, businessLine: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCurrent(prev);
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(`ตั้งเป็นต้นทุนของ ${costCenterLabel(next, { short: true })} แล้ว`);
      router.refresh();
    } catch {
      setCurrent(prev);
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  if (single) return null;

  if (persist && !editable) {
    return (
      <p className="flex items-center gap-1.5 text-sm">
        <Building2 size={14} className="text-[var(--color-ink-muted)]" />
        <span className="text-[var(--color-ink-muted)]">{label}:</span>
        <span className={current ? 'font-medium' : 'text-[var(--color-warn)]'}>{costCenterLabel(current)}</span>
      </p>
    );
  }

  return (
    <div className={persist ? 'flex flex-wrap items-center gap-2 text-sm' : 'field'}>
      <label className={persist ? 'text-[var(--color-ink-muted)]' : 'label'} htmlFor={inputId}>
        {label}
        {required && !persist ? <span className="text-[var(--color-danger)]"> *</span> : null}
      </label>
      <select
        id={inputId}
        className={persist ? 'select h-8 py-0 w-64' : 'select'}
        value={shown}
        disabled={busy}
        required={required && !persist}
        onChange={(e) => change(e.target.value)}
      >
        <option value="" disabled={persist}>
          {persist ? 'ยังไม่ระบุธุรกิจ' : '— เลือกธุรกิจ —'}
        </option>
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
      {!persist ? (
        <p className="hint">
          ใช้คิดต้นทุนรายธุรกิจในหน้าวิเคราะห์ธุรกิจ · {OFFICE_COST_CENTER.label} = {OFFICE_COST_CENTER.hint}
        </p>
      ) : !current ? (
        <span className="text-xs text-[var(--color-warn)]">ระบุเพื่อให้นับเป็นต้นทุนของธุรกิจที่ถูกต้อง</span>
      ) : null}
    </div>
  );
}
