'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import OfflineBar from './OfflineBar';
import { matchNav } from '@/lib/nav';

/**
 * Frame every authenticated page sits in.
 *
 * The nav sections are filtered on the server (the layout knows the role) and
 * passed down as plain data, so this component never has to import the RBAC
 * matrix or make a decision the API would disagree with.
 */
/** ต่ออายุเบื้องหลังเมื่อห่างจากครั้งล่าสุดเกินนี้ — สั้นกว่าอายุ access token (8 ชม.) มาก */
const KEEPALIVE_MS = 60 * 60_000;

/**
 * ต่ออายุ session เบื้องหลังตราบที่ยังเปิดหน้าอยู่
 *
 * หน้าที่เปิดค้างข้ามคืนจะถือ access token ที่หมดอายุแล้ว — การเปลี่ยนหน้ามี proxy ต่อให้
 * แต่ปุ่มที่ยิง API ตรง ๆ จะได้ 401 ทันที จึงต่ออายุทุกชั่วโมง และทันทีที่กลับมาที่แท็บ
 * หลังห่างไปนาน (เปิดมือถือตอนเช้า) ก่อนผู้ใช้จะทันกดอะไร
 */
function useSessionKeepAlive() {
  useEffect(() => {
    // เริ่มที่ 0 = ต่ออายุครั้งแรกทันทีที่เปิดแอป — access token ที่ถืออยู่อาจออกมาหลายชั่วโมงแล้ว
    let last = 0;
    let busy = false;
    const refresh = async () => {
      if (busy || Date.now() - last < KEEPALIVE_MS) return;
      busy = true;
      try {
        const res = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' });
        if (res.ok) last = Date.now();
        // ต่อไม่ได้ (หมดอายุจริง/ถูกระงับ) — ปล่อยให้การเปลี่ยนหน้าครั้งถัดไปพาไปหน้า login เอง
      } catch {
        // ออฟไลน์ — ลองใหม่รอบหน้า
      } finally {
        busy = false;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    refresh();
    const timer = setInterval(refresh, 5 * 60_000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, []);
}

export default function AppShell({ user, sections, pendingCount, companies, companyId, children }) {
  const [menuOpen, setMenuOpen] = useState(false);
  useSessionKeepAlive();
  const pathname = usePathname();
  const current = matchNav(pathname);

  return (
    <div className="flex min-h-dvh">
      <Sidebar
        sections={sections}
        companyName={user.companyName}
        companyLogoUrl={user.companyLogoUrl}
        roleLabel={user.roleLabel}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <Topbar
          title={current?.label ?? 'ระบบหลังบ้าน'}
          subtitle={user.viewingLabel ?? user.companyName}
          user={user}
          pendingCount={pendingCount}
          companies={companies}
          companyId={companyId}
          onOpenMenu={() => setMenuOpen(true)}
        />
        {/* แถบออฟไลน์อยู่ใต้แถบบนสุด — เห็นทุกหน้าโดยไม่บังเนื้อหา และซ่อนตัวเองเมื่อไม่มีอะไรต้องบอก */}
        <OfflineBar />
        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full">{children}</main>
      </div>
    </div>
  );
}
