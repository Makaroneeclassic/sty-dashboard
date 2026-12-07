'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import * as Icons from 'lucide-react';
import { X } from 'lucide-react';

/**
 * Left navigation. On desktop it is a fixed 15rem column; below `lg` the same
 * markup becomes an overlay drawer, so there is only one nav to keep in sync.
 */
export default function Sidebar({ sections, companyName, companyLogoUrl, roleLabel, open, onClose }) {
  const pathname = usePathname();
  // ยังไม่ได้อัปโหลดโลโก้ = ใช้อักษรแรกของชื่อบริษัทไปก่อน ช่องจึงไม่ว่างตั้งแต่วันแรก
  const initial = (companyName ?? '').trim().charAt(0) || 'อ';

  return (
    <>
      {/* Mobile scrim */}
      <div
        className={`no-print fixed inset-0 z-30 bg-slate-900/50 lg:hidden transition-opacity ${
          open ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        className={`no-print fixed lg:sticky top-0 z-40 h-dvh w-60 shrink-0 flex flex-col
                    bg-[var(--color-surface)] border-e border-[var(--color-line)]
                    transition-transform lg:transition-none
                    ${open ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-[var(--color-line)]">
          <Link href="/" className="flex items-center gap-2.5 min-w-0">
            {companyLogoUrl ? (
              // โลโก้ที่อัปโหลดไว้ที่หน้าข้อมูลบริษัท — ครอบเป็นสี่เหลี่ยมเท่ากับกล่องอักษรเดิม
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={companyLogoUrl}
                alt={companyName || 'โลโก้บริษัท'}
                className="w-8 h-8 rounded-lg object-cover shrink-0 bg-[var(--color-surface-muted)]"
              />
            ) : (
              <span className="w-8 h-8 rounded-lg bg-[var(--color-brand)] text-white grid place-items-center font-bold text-sm shrink-0">
                {initial}
              </span>
            )}
            <span className="min-w-0">
              <span className="block text-sm font-semibold leading-tight truncate">
                {companyName || 'ระบบหลังบ้าน'}
              </span>
              <span className="block text-[0.6875rem] text-[var(--color-ink-muted)] leading-tight">
                {roleLabel}
              </span>
            </span>
          </Link>
          <button className="btn btn-ghost btn-sm lg:hidden px-2" onClick={onClose} aria-label="ปิดเมนู">
            <X size={16} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3">
          {sections.map((section, i) => (
            <div key={section.label ?? `main-${i}`} className={i > 0 ? 'mt-1' : ''}>
              {section.label ? <p className="nav-section">{section.label}</p> : null}
              <ul className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = Icons[item.icon] ?? Icons.Circle;
                  const active = item.exact
                    ? pathname === item.href
                    : pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className="nav-item"
                        data-active={active}
                        onClick={onClose}
                      >
                        <Icon size={17} strokeWidth={active ? 2.2 : 1.8} className="shrink-0" />
                        <span className="truncate">{item.label}</span>
                        {item.badge ? (
                          <span className="ms-auto shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-[var(--color-danger)] text-white text-[0.6875rem] font-semibold grid place-items-center tnum">
                            {item.badge > 99 ? '99+' : item.badge}
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="px-4 py-3 border-t border-[var(--color-line)]">
          <p className="text-[0.6875rem] text-[var(--color-ink-muted)] leading-relaxed">
            Multi-Business System
            <br />
            เวอร์ชัน 1.2 · ระบบภายใน
          </p>
        </div>
      </aside>
    </>
  );
}
