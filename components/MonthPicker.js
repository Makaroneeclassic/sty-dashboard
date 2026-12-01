'use client';

import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const MONTHS_TH = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

/** ปีนี้ย้อนหลังไป `back` ปี เป็นรายเดือน ใหม่สุดอยู่บน */
function monthOptions(back = 3) {
  const now = new Date();
  const out = [];
  for (let i = 0; i < back * 12; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    // ปีพุทธศักราช — คนใช้งานอ่านปี ค.ศ. แล้วต้องบวกเอง ซึ่งพลาดง่ายเวลาเทียบกับเอกสาร
    out.push({ key, label: `${MONTHS_TH[d.getUTCMonth()]} ${d.getUTCFullYear() + 543}` });
  }
  return out;
}

/**
 * เลือกเดือนที่ต้องการดู
 *
 * เดิมเปลี่ยนเดือนได้ทางเดียวคือแก้ `?month=YYYY-MM` ในแถบที่อยู่เอง ซึ่งไม่มีใคร
 * ที่ไม่ได้อ่านโค้ดจะรู้ว่าทำได้ — เดือนที่ผ่านมาจึงเหมือนไม่มีอยู่ในระบบ
 *
 * เก็บสถานะไว้ใน URL ไม่ใช่ใน state ของหน้า เพื่อให้ส่งลิงก์เดือนนั้นให้กันได้
 * และปุ่มย้อนกลับของเบราว์เซอร์ทำงานตามที่ควร
 */
export default function MonthPicker({ value, yearsBack = 3, label = 'เดือน' }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const options = monthOptions(yearsBack);

  function go(key) {
    const next = new URLSearchParams(search.toString());
    next.set('month', key);
    router.push(`${pathname}?${next.toString()}`);
  }

  /** ขยับทีละเดือน — ไล่ดูย้อนหลังต่อเนื่องด้วยการกดปุ่มเดียว ไม่ต้องเปิดรายการทุกครั้ง */
  function shift(delta) {
    const [y, m] = value.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    go(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }

  const isCurrent = value === options[0]?.key;

  return (
    <div className="flex items-center gap-1">
      <button className="btn btn-ghost btn-sm px-2" onClick={() => shift(-1)} aria-label="เดือนก่อนหน้า">
        <ChevronLeft size={16} />
      </button>
      <select
        className="input h-9 py-0 w-auto min-w-40"
        value={options.some((o) => o.key === value) ? value : ''}
        onChange={(e) => go(e.target.value)}
        aria-label={label}
      >
        {/* เดือนที่ถูกส่งมาทาง URL แต่เก่ากว่าช่วงที่ให้เลือก ต้องยังแสดงได้ ไม่ใช่เด้งเป็นช่องว่าง */}
        {options.some((o) => o.key === value) ? null : <option value="">{value}</option>}
        {options.map((o) => (
          <option key={o.key} value={o.key}>{o.label}</option>
        ))}
      </select>
      <button
        className="btn btn-ghost btn-sm px-2 disabled:opacity-40"
        onClick={() => shift(1)}
        disabled={isCurrent}
        aria-label="เดือนถัดไป"
        title={isCurrent ? 'เดือนนี้เป็นเดือนล่าสุดแล้ว' : undefined}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}
