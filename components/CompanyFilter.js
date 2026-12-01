'use client';

import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { Building2 } from 'lucide-react';
import { rememberCompanyView } from '@/lib/company-view';

/**
 * ช่องเลือกบริษัทสำหรับหน้ารายการ
 *
 * ขึ้นเฉพาะคนที่เห็นข้ามบริษัทอยู่แล้ว (สิทธิ์ระดับ all) — คนอื่นถูกจำกัดด้วย scope
 * ที่ฝั่งเซิร์ฟเวอร์อยู่แล้ว การมีช่องเลือกที่เลือกได้ค่าเดียวมีแต่จะรก หน้าที่เรียก
 * ใช้จึงส่ง companies มาแค่รายการที่เลือกได้จริง แล้วปล่อยให้คอมโพเนนต์นี้เงียบไป
 * เองถ้ามีบริษัทเดียว
 *
 * เก็บพารามิเตอร์อื่นใน URL ไว้ครบ (เช่น ?status=pending ของใบขอซื้อ) การเปลี่ยน
 * บริษัทจึงไม่เผลอเด้งกลับไปแท็บแรกทุกครั้ง
 *
 * จำค่าที่เลือกไว้ที่เดียวกับตัวเลือกบนแถบบนสุด (lib/company-view.js) ด้วย —
 * ช่องนี้กับแถบบนจึงไม่ขัดกันเอง เลือกที่นี่แล้วเดินไปหน้าอื่นก็ยังอยู่ขอบเขตเดิม
 */
export default function CompanyFilter({ companies, value, label = 'เลือกบริษัท', allLabel = 'ทุกบริษัท' }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  if (!companies || companies.length < 2) return null;

  function change(id) {
    rememberCompanyView(id);
    const next = new URLSearchParams(params);
    if (id) next.set('company', id);
    else next.delete('company');
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }

  return (
    <span className="flex items-center gap-1.5">
      <Building2 size={15} className="text-[var(--color-ink-muted)]" />
      <select
        className="select h-9 py-0 w-56"
        value={value ?? ''}
        onChange={(e) => change(e.target.value)}
        aria-label={label}
      >
        <option value="">{allLabel}</option>
        {companies.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </span>
  );
}
