'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Clapperboard, Globe, Hash, Hourglass, Lightbulb, PenLine, Search, TrendingUp } from 'lucide-react';

/**
 * พนักงาน AI ประจำหัวข้อ — ภาพเคลื่อนไหวบอกว่าหัวข้อนี้กำลังทำอะไรอยู่
 *   search   กำลังกวาด/วิจัยเทรนด์ (วิ่งวุ่น + แว่นขยาย ลูกโลก กราฟ)
 *   plan     กวาดเทรนด์เสร็จแล้ว กำลังคิดไอเดีย เขียนสคริปต์ (วิ่งวุ่น + หลอดไฟ ปากกา สเลต)
 *   queued   รอคิว (ยืนเคาะเท้า + นาฬิกาทราย)
 *   ready    มีคอนเทนต์ใหม่ที่ยังไม่มีใครเปิดดู (ชูมือกระโดดดีใจ)
 *   idle     เปิดสร้างอัตโนมัติ รอรอบถัดไป (ยืนหายใจ กะพริบตา)
 *   sleep    ปิดสร้างอัตโนมัติ (หลับ Zzz)
 *   error    รอบล่าสุดผิดพลาด (ส่ายหัว)
 * ท่าทางทั้งหมดเป็น CSS (.aiw-*) ใน globals.css — ผู้ใช้ที่ตั้งลดภาพเคลื่อนไหวจะเห็นเป็นภาพนิ่ง
 */

const LINES = {
  search: ['กำลังค้นหาเทรนด์ TikTok ล่าสุด…', 'กำลังวิจัยกระแสและเทศกาลช่วงนี้…', 'กำลังส่องแฮชแท็กที่กำลังฮิต…', 'กำลังเช็กว่าเทรนด์ไหนเข้ากับธุรกิจ…'],
  plan: ['กำลังคิดไอเดียคลิป…', 'กำลังเขียน Hook 3 วินาทีแรก…', 'กำลังวางลำดับช็อต…', 'กำลังเขียนแคปชันและแฮชแท็ก…'],
};

const PROPS = {
  search: [Search, Globe, TrendingUp, Hash],
  plan: [Lightbulb, PenLine, Clapperboard, Lightbulb],
};

const BG = {
  search: 'from-[#fe2c55]/15 to-[#25f4ee]/15',
  plan: 'from-[#fe2c55]/15 to-amber-300/20',
  queued: 'from-slate-200/60 to-slate-100/40',
  ready: 'from-emerald-200/50 to-[#25f4ee]/20',
  idle: 'from-[#25f4ee]/10 to-slate-100/40',
  sleep: 'from-slate-300/40 to-slate-200/30',
  error: 'from-red-200/50 to-slate-100/40',
};

export function workerMessage(state, { position, unseen } = {}) {
  if (state === 'queued') return position ? `รอคิว ลำดับที่ ${position}` : 'รอคิว…';
  if (state === 'ready') return `คอนเทนต์ใหม่พร้อมแล้ว ${unseen} ชิ้น!`;
  if (state === 'idle') return 'พร้อมทำงาน · รอบถัดไป 10:00 น.';
  if (state === 'sleep') return 'ปิดการสร้างอัตโนมัติอยู่';
  if (state === 'error') return 'รอบล่าสุดผิดพลาด — กดสร้างใหม่ได้';
  return null;
}

/** ข้อความในกล่องคำพูด — ตอนทำงานวนเปลี่ยนทุก 2.5 วินาที */
function useLine(state, extra) {
  const lines = LINES[state];
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!lines) return undefined;
    const t = setInterval(() => setI((n) => (n + 1) % lines.length), 2500);
    return () => clearInterval(t);
  }, [lines]);
  return lines ? lines[i % lines.length] : workerMessage(state, extra);
}

export function WorkerAvatar({ state, unseen = 0, position = 0 }) {
  const line = useLine(state, { position, unseen });
  const busy = state === 'search' || state === 'plan';
  const props = PROPS[state];
  return (
    <div className={`aiw aiw-${busy ? 'run' : state} relative flex h-36 items-end justify-center overflow-hidden bg-gradient-to-br ${BG[state]}`}>
      {/* กล่องคำพูด */}
      <p key={line} className="aiw-bubble absolute left-1/2 top-2.5 z-10 max-w-[92%] -translate-x-1/2 truncate rounded-full bg-[var(--color-surface)]/90 px-3 py-1 text-xs font-medium text-[var(--color-ink)] shadow-sm">
        {line}
      </p>

      {/* ของที่ลอยรอบตัวตอนทำงาน */}
      {props
        ? props.map((Icon, k) => (
            <span key={k} className={`aiw-prop aiw-prop-${k} absolute text-[#fe2c55]`} aria-hidden>
              <Icon size={16} />
            </span>
          ))
        : null}
      {state === 'queued' ? (
        <span className="aiw-hourglass absolute right-[22%] top-12 text-slate-500" aria-hidden>
          <Hourglass size={18} />
        </span>
      ) : null}
      {state === 'sleep' ? (
        <span className="absolute right-[30%] top-10 font-bold text-slate-500" aria-hidden>
          <span className="aiw-z aiw-z-0">z</span>
          <span className="aiw-z aiw-z-1">z</span>
          <span className="aiw-z aiw-z-2">Z</span>
        </span>
      ) : null}
      {state === 'error' ? (
        <span className="aiw-alert absolute right-[30%] top-11 text-xl font-black text-[var(--color-danger)]" aria-hidden>
          !
        </span>
      ) : null}

      <Person sleeping={state === 'sleep'} />

      {/* พื้น — เส้นประเลื่อนตอนวิ่ง */}
      <svg className="absolute bottom-2 left-0 h-1 w-full" viewBox="0 0 200 2" preserveAspectRatio="none" aria-hidden>
        <line className="aiw-ground" x1="0" y1="1" x2="200" y2="1" stroke="currentColor" strokeWidth="2" strokeDasharray="10 8" />
      </svg>

      {unseen > 0 ? (
        <span
          className="aiw-badge absolute right-3 top-11 z-10 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-[var(--color-danger)] px-1.5 text-xs font-bold text-white shadow ring-2 ring-[var(--color-surface)] tnum"
          aria-label={`คอนเทนต์ใหม่ ${unseen} ชิ้น`}
        >
          {unseen > 99 ? '99+' : unseen}
        </span>
      ) : null}
    </div>
  );
}

/** ตัวพนักงาน — เส้นหนาปลายมน แขนขาแยกกลุ่มให้ CSS หมุนรอบไหล่/สะโพก */
function Person({ sleeping }) {
  return (
    <svg className="aiw-person relative mb-2 h-24 w-24" viewBox="0 0 100 100" aria-hidden>
      <g className="aiw-body">
        <g className="aiw-leg aiw-leg-b">
          <line x1="50" y1="64" x2="50" y2="90" stroke="#334155" strokeWidth="7" strokeLinecap="round" />
        </g>
        <g className="aiw-arm aiw-arm-b">
          <line x1="50" y1="44" x2="50" y2="64" stroke="#e11d48" strokeWidth="6" strokeLinecap="round" />
        </g>
        <line x1="50" y1="42" x2="50" y2="64" stroke="#fe2c55" strokeWidth="13" strokeLinecap="round" />
        <g className="aiw-leg aiw-leg-a">
          <line x1="50" y1="64" x2="50" y2="90" stroke="#1e293b" strokeWidth="7" strokeLinecap="round" />
        </g>
        <g className="aiw-arm aiw-arm-a">
          <line x1="50" y1="44" x2="50" y2="64" stroke="#fb7185" strokeWidth="6" strokeLinecap="round" />
          <circle cx="50" cy="65" r="3.5" fill="#fcd9b8" />
        </g>
        {/* ป้ายชื่อพนักงาน */}
        <rect x="52" y="47" width="5" height="4" rx="1" fill="#fff" opacity="0.9" />
        <g className="aiw-head">
          <circle cx="50" cy="26" r="12" fill="#fcd9b8" />
          <path d="M38 25 C38 13, 62 13, 62 25 C58 19, 44 19, 38 25 Z" fill="#1e293b" />
          {/* หูฟัง */}
          <path d="M37 27 C36 12, 64 12, 63 27" fill="none" stroke="#25f4ee" strokeWidth="2.5" />
          <rect x="34.5" y="24" width="4" height="7" rx="2" fill="#25f4ee" />
          {sleeping ? (
            <>
              <path d="M44 28 q2 1.5 4 0" stroke="#1e293b" strokeWidth="1.4" fill="none" strokeLinecap="round" />
              <path d="M53 28 q2 1.5 4 0" stroke="#1e293b" strokeWidth="1.4" fill="none" strokeLinecap="round" />
            </>
          ) : (
            <g className="aiw-eyes">
              <circle cx="46" cy="27" r="1.6" fill="#1e293b" />
              <circle cx="55" cy="27" r="1.6" fill="#1e293b" />
            </g>
          )}
          <path className="aiw-mouth" d="M47.5 32 q3 2 6 0" stroke="#be123c" strokeWidth="1.4" fill="none" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}

/** การ์ดหัวข้อ กดแล้วเข้าหน้ารายการคอนเทนต์ของหัวข้อนั้น (ปุ่มข้างในกันการกดทะลุเอง) */
export function TopicCard({ href, children }) {
  const router = useRouter();
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={() => router.push(href)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) router.push(href);
      }}
      className="card cursor-pointer overflow-hidden transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-[#fe2c55]"
    >
      {children}
    </div>
  );
}
