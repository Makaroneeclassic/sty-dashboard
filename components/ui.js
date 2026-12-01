import Link from 'next/link';
import * as Icons from 'lucide-react';

/**
 * Small presentational primitives shared by every screen. Server components —
 * no hooks, no client bundle — so pages can compose them freely.
 */

export function PageHeader({ title, description, actions }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
      <div className="min-w-0">
        <h2 className="text-xl font-bold tracking-tight">{title}</h2>
        {description ? (
          <p className="mt-0.5 text-sm text-[var(--color-ink-soft)]">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Card({ title, action, children, className = '', bodyClass = 'card-body' }) {
  return (
    <section className={`card ${className}`}>
      {title ? (
        <div className="card-header">
          <h3 className="card-title">{title}</h3>
          {action}
        </div>
      ) : null}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

/**
 * KPI tile. `tone` colours the icon chip only — the number itself stays ink so
 * a row of tiles does not turn into a traffic light.
 */
export function Stat({ label, value, sub, icon, tone = 'brand', href }) {
  const Icon = icon ? (Icons[icon] ?? Icons.Circle) : null;
  const tones = {
    brand: 'bg-[var(--color-brand-soft)] text-[var(--color-brand)]',
    ok: 'bg-[var(--color-ok-soft)] text-[var(--color-ok)]',
    warn: 'bg-[var(--color-warn-soft)] text-[var(--color-warn)]',
    danger: 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]',
    info: 'bg-[var(--color-info-soft)] text-[var(--color-info)]',
    violet: 'bg-[var(--color-violet-soft)] text-[var(--color-violet)]',
  };

  const body = (
    <div className="stat h-full">
      <div className="flex items-start justify-between gap-3">
        <span className="stat-label">{label}</span>
        {Icon ? (
          <span className={`w-8 h-8 rounded-lg grid place-items-center shrink-0 ${tones[tone] ?? tones.brand}`}>
            <Icon size={16} />
          </span>
        ) : null}
      </div>
      <span className="stat-value">{value}</span>
      {sub ? <span className="stat-sub">{sub}</span> : null}
    </div>
  );

  return href ? (
    <Link href={href} className="block hover:opacity-90 transition-opacity">
      {body}
    </Link>
  ) : (
    body
  );
}

const STATUS_TONE = {
  pending: ['badge-warn', 'รออนุมัติ'],
  approved: ['badge-ok', 'อนุมัติแล้ว'],
  rejected: ['badge-danger', 'ไม่อนุมัติ'],
  cancelled: ['badge-neutral', 'ยกเลิก'],
  draft: ['badge-neutral', 'ร่าง'],
  paid: ['badge-ok', 'จ่ายแล้ว'],
  active: ['badge-ok', 'ใช้งาน'],
  suspended: ['badge-danger', 'ระงับ'],
  invited: ['badge-info', 'รอยืนยัน'],
  processing: ['badge-info', 'กำลังประมวลผล'],
  ready: ['badge-ok', 'พร้อมใช้งาน'],
  archived: ['badge-neutral', 'เก็บถาวร'],
  tentative: ['badge-warn', 'จองชั่วคราว'],
  confirmed: ['badge-ok', 'ยืนยันแล้ว'],
  completed: ['badge-brand', 'เสร็จสิ้น'],
  success: ['badge-ok', 'สำเร็จ'],
  failed: ['badge-danger', 'ล้มเหลว'],
  skipped: ['badge-neutral', 'ข้าม'],
};

export function StatusBadge({ status, label }) {
  const [cls, text] = STATUS_TONE[status] ?? ['badge-neutral', status];
  return <span className={`badge ${cls}`}>{label ?? text}</span>;
}

/** Coloured dot + text, used for leave types where the colour comes from the DB. */
export function ColorTag({ color, children }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
      {children}
    </span>
  );
}

export function EmptyState({ icon = 'Inbox', title, description, action }) {
  const Icon = Icons[icon] ?? Icons.Inbox;
  return (
    <div className="empty">
      <Icon size={28} strokeWidth={1.5} />
      <p className="font-medium text-[var(--color-ink-soft)]">{title}</p>
      {description ? <p className="max-w-sm">{description}</p> : null}
      {action}
    </div>
  );
}

/** Inline notice for the "this module lands in Phase 2/3" screens. */
export function PhaseNotice({ phase, children }) {
  return (
    <div className="card border-dashed">
      <div className="card-body flex gap-3">
        <Icons.Construction size={20} className="text-[var(--color-warn)] shrink-0 mt-0.5" />
        <div className="text-sm">
          <p className="font-medium">โมดูลนี้อยู่ใน {phase} ของแผนพัฒนา</p>
          <p className="mt-1 text-[var(--color-ink-soft)] leading-relaxed">{children}</p>
        </div>
      </div>
    </div>
  );
}
