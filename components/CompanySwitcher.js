'use client';

import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { Building2, Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { rememberCompanyView } from '@/lib/company-view';

/**
 * ตัวเลือกบริษัทบนแถบบนสุด — ขอบเขตของทั้งระบบในที่เดียว
 *
 * ต่างจาก components/CompanyFilter.js ที่เป็นช่องเลือกของหน้ารายการหนึ่งหน้า:
 * ตัวนี้อยู่บนแถบบน จึงติดไปทุกหน้าและเป็นที่เดียวที่บอกว่า "ตอนนี้กำลังดูของใคร"
 * ผู้บริหารที่ถือหลายบริษัทเปลี่ยนมุมมองได้ครั้งเดียวแล้วเดินดูได้ทั้งระบบ ไม่ต้อง
 * ไปตั้งใหม่ทุกหน้า และที่สำคัญกว่าคือไม่มีหน้าไหนที่ไม่รู้ว่าตัวเลขเป็นของใคร
 *
 * จำค่าไว้ในคุกกี้ (lib/company-view.js) ไม่ใช่แค่ query ของหน้า — query หายทันที
 * ที่กดเมนูไปหน้าอื่น ขอบเขตจึงเคยหลุดกลับเป็นยอดรวมเงียบ ๆ
 *
 * ขึ้นเฉพาะคนที่เห็นข้ามบริษัทได้จริง (เลเยาต์ส่ง companies มาแค่กลุ่มนั้น) —
 * ค่าที่เลือกทำให้เห็น "แคบลง" เท่านั้น ฝั่งเซิร์ฟเวอร์ตรวจสิทธิ์ซ้ำทุกครั้งอยู่แล้ว
 */
export default function CompanySwitcher({ companies, value, allLabel = 'ทุกบริษัทในเครือ' }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    function onClick(e) {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  if (!companies || companies.length < 2) return null;

  const selected = companies.find((c) => c.id === value) ?? null;

  function choose(id) {
    setOpen(false);
    rememberCompanyView(id);

    /**
     * เขียน ?company= ของหน้าปัจจุบันไปด้วยเมื่อหน้านั้นใช้พารามิเตอร์นี้อยู่ —
     * หน้ารายการอ่าน query ก่อนคุกกี้ (ตั้งใจ: ลิงก์ที่แชร์ต้องคงความหมาย) ถ้าไม่
     * อัปเดต query ให้ตรงกัน การเลือกบนแถบบนจะดูเหมือนไม่ทำงานบนหน้าพวกนั้น
     *
     * หน้าที่ไม่มี ?company= อยู่แล้วก็ไม่ไปใส่ให้ — ปล่อยให้คุกกี้ทำงาน URL จึง
     * ไม่รกไปด้วยพารามิเตอร์ที่หน้านั้นไม่ได้ใช้
     */
    const next = new URLSearchParams(params);
    if (next.has('company')) {
      if (id) next.set('company', id);
      else next.delete('company');
    }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
    // คุกกี้อ่านฝั่งเซิร์ฟเวอร์ ต้องเรนเดอร์ใหม่ถึงจะเห็นตัวเลขชุดใหม่
    router.refresh();
  }

  return (
    <div className="relative shrink-0" ref={boxRef}>
      <button
        className="flex items-center gap-1.5 h-9 px-1.5 sm:px-2 rounded-lg hover:bg-[var(--color-surface-muted)]
                   border border-[var(--color-line)]"
        onClick={() => setOpen((v) => !v)}
        title="เลือกบริษัทที่ต้องการดู"
        aria-label="เลือกบริษัทที่ต้องการดู"
        aria-expanded={open}
      >
        <Building2 size={15} className="text-[var(--color-ink-muted)] shrink-0" />
        {/* บนมือถือเหลือแค่ไอคอนกับรหัสบริษัท — ชื่อเต็มกินที่ของชื่อหน้า
            "ทุกบริษัท" ไม่มีรหัสจึงใช้เครื่องหมายรวมแทน ให้ยังรู้ว่าเลือกอะไรอยู่ */}
        <span className="text-xs font-medium sm:hidden">{selected?.code ?? 'รวม'}</span>
        <span className="hidden sm:block text-sm max-w-40 truncate">{selected?.name ?? allLabel}</span>
        <ChevronDown size={14} className="text-[var(--color-ink-muted)] shrink-0" />
      </button>

      {open ? (
        <div className="absolute end-0 mt-1 w-64 card shadow-[var(--shadow-pop)] py-1 z-30">
          <p className="px-3 py-1.5 text-[0.6875rem] text-[var(--color-ink-muted)]">
            ขอบเขตของตัวเลขทุกหน้า
          </p>
          <Option label={allLabel} active={value == null} onClick={() => choose('')} />
          {companies.map((c) => (
            <Option
              key={c.id}
              label={c.name}
              hint={c.code}
              active={c.id === value}
              onClick={() => choose(c.id)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Option({ label, hint, active, onClick }) {
  return (
    <button
      className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-start
                  hover:bg-[var(--color-surface-muted)] ${active ? 'text-[var(--color-brand)] font-medium' : ''}`}
      onClick={onClick}
    >
      <Check size={14} className={active ? '' : 'opacity-0'} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint ? <span className="text-[0.6875rem] text-[var(--color-ink-muted)] shrink-0">{hint}</span> : null}
    </button>
  );
}
