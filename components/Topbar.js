'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Menu, Bell, ChevronDown, LogOut, User, Moon, Sun, Monitor } from 'lucide-react';
import GlobalSearch from './GlobalSearch';
import CompanySwitcher from './CompanySwitcher';

const THEME_KEY = 'office-theme';

/**
 * Top bar: page title, notification bell, theme switch, user menu.
 *
 * The theme choice is written to `data-theme` on <html> and mirrored into
 * localStorage; 'system' removes the attribute so the media query in
 * globals.css takes over again.
 */
export default function Topbar({
  title,
  subtitle,
  user,
  pendingCount = 0,
  companies,
  companyId,
  onOpenMenu,
}) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = useState('system');
  const menuRef = useRef(null);

  useEffect(() => {
    const saved = localStorage.getItem(THEME_KEY) || 'system';
    setTheme(saved);
    applyTheme(saved);
  }, []);

  useEffect(() => {
    function onClick(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  function applyTheme(value) {
    if (value === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', value);
  }

  function cycleTheme() {
    const order = ['system', 'light', 'dark'];
    const next = order[(order.indexOf(theme) + 1) % order.length];
    setTheme(next);
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    toast.success('ออกจากระบบแล้ว');
    router.replace('/login');
    router.refresh();
  }

  const ThemeIcon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor;
  const initials = (user?.name ?? '?').trim().charAt(0);

  // บนมือถือบีบระยะห่างและปุ่มให้แคบลง ไม่งั้นแถวไอคอนกินที่ไปครึ่งแถบจนชื่อหน้า
  // เหลือที่ไม่กี่ตัวอักษร — ชื่อหน้าคือสิ่งที่บอกว่าตอนนี้อยู่ไหน ต้องได้ที่ก่อน
  return (
    <header className="no-print sticky top-0 z-20 h-14 shrink-0 flex items-center gap-1 sm:gap-3 px-2 sm:px-6
                       bg-[var(--color-surface)]/90 backdrop-blur border-b border-[var(--color-line)]">
      <button className="btn btn-ghost btn-sm px-1.5 sm:px-2 lg:hidden shrink-0" onClick={onOpenMenu} aria-label="เปิดเมนู">
        <Menu size={18} />
      </button>

      <div className="min-w-0 flex-1">
        <h1 className="text-sm sm:text-base font-semibold truncate leading-tight">{title}</h1>
        {subtitle ? (
          <p className="text-xs text-[var(--color-ink-muted)] truncate leading-tight">{subtitle}</p>
        ) : null}
      </div>

      <GlobalSearch />

      {/* ตัวเลือกบริษัท — อยู่ก่อนไอคอนอื่นเพราะเป็นขอบเขตของทุกตัวเลขบนหน้า
           ไม่ใช่การตั้งค่าส่วนตัวแบบธีม เงียบไปเองเมื่อมีบริษัทเดียวให้ดู */}
      <CompanySwitcher companies={companies} value={companyId} />

      <button
        className="btn btn-ghost btn-sm px-1.5 sm:px-2 shrink-0"
        onClick={cycleTheme}
        title={`ธีม: ${theme === 'system' ? 'ตามระบบ' : theme === 'light' ? 'สว่าง' : 'มืด'}`}
        aria-label="สลับธีม"
      >
        <ThemeIcon size={17} />
      </button>

      <Link
        href="/leave?status=pending"
        className="btn btn-ghost btn-sm px-1.5 sm:px-2 relative shrink-0"
        aria-label={`รายการรออนุมัติ ${pendingCount} รายการ`}
      >
        <Bell size={17} />
        {pendingCount > 0 ? (
          <span className="absolute -top-0.5 -end-0.5 min-w-4 h-4 px-1 rounded-full bg-[var(--color-danger)]
                           text-white text-[0.625rem] font-semibold grid place-items-center">
            {pendingCount > 9 ? '9+' : pendingCount}
          </span>
        ) : null}
      </Link>

      <div className="relative" ref={menuRef}>
        <button
          className="flex items-center gap-1.5 h-9 ps-1 pe-1 sm:pe-2 rounded-lg hover:bg-[var(--color-surface-muted)] shrink-0"
          onClick={() => setMenuOpen((v) => !v)}
        >
          <span className="w-7 h-7 rounded-full bg-[var(--color-brand-soft)] text-[var(--color-brand)]
                           grid place-items-center text-xs font-semibold">
            {initials}
          </span>
          <span className="hidden sm:block text-sm max-w-32 truncate">{user?.name}</span>
          <ChevronDown size={14} className="text-[var(--color-ink-muted)] hidden sm:block" />
        </button>

        {menuOpen ? (
          <div className="absolute end-0 mt-1 w-56 card shadow-[var(--shadow-pop)] py-1 z-30">
            <div className="px-3 py-2 border-b border-[var(--color-line)]">
              <p className="text-sm font-medium truncate">{user?.name}</p>
              <p className="text-xs text-[var(--color-ink-muted)] truncate">{user?.email}</p>
              <p className="mt-1 text-[0.6875rem] text-[var(--color-ink-muted)]">
                {user?.roleLabel} · {user?.companyName}
              </p>
            </div>
            <Link
              href="/profile"
              className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-[var(--color-surface-muted)]"
              onClick={() => setMenuOpen(false)}
            >
              <User size={15} /> ข้อมูลของฉัน
            </Link>
            <button
              className="w-full flex items-center gap-2 px-3 py-2 text-sm text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
              onClick={handleLogout}
            >
              <LogOut size={15} /> ออกจากระบบ
            </button>
          </div>
        ) : null}
      </div>
    </header>
  );
}
