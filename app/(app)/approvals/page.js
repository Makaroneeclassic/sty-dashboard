import Link from 'next/link';
import { ChevronRight, CircleCheckBig } from 'lucide-react';
import { getSession } from '@/lib/session';
import { APPROVAL_TABS, approvalCounts, approvalInbox } from '@/lib/approval-inbox';
import { formatBaht, formatDateTimeTh } from '@/lib/thai';
import { PageHeader } from '@/components/ui';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'รออนุมัติ' };

/**
 * รออนุมัติ — ทุกเรื่องที่ค้างให้ตัดสินใจ รวมไว้หน้าเดียว (เจ้าของ · แอดมิน)
 * เรียงเก่าสุดก่อนในแต่ละหมวด — เรื่องที่ค้างนานที่สุดควรถูกเห็นก่อน
 */
const DAY = 86_400_000;
/** ค้างมากี่วัน — เกิน 3 วันขึ้นสีส้ม */
function ageBadge(at) {
  if (!at) return null;
  const days = Math.floor((Date.now() - new Date(at).getTime()) / DAY);
  if (days < 1) return null;
  return <span className={`badge ${days > 3 ? 'badge-warn' : ''} tnum ms-1`}>ค้าง {days} วัน</span>;
}

export default async function ApprovalsPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  const counts = await approvalCounts(session);
  const keys = Object.keys(counts);

  // แท็บที่มีหมวดที่ผู้ใช้เห็นได้เท่านั้น
  const tabs = APPROVAL_TABS.filter((t) => !t.sources || t.sources.some((k) => keys.includes(k))).map((t) => ({
    ...t,
    count: (t.sources ?? keys).reduce((n, k) => n + (counts[k] ?? 0), 0),
  }));
  const tab = tabs.find((t) => t.key === sp?.tab) ?? tabs[0];
  // แท็บย่อยแสดงเต็ม · แท็บทั้งหมดตัดหมวดละ 30
  const sections = await approvalInbox(session, { only: tab.sources, take: tab.sources ? 200 : 30 });
  const total = sections.reduce((s, x) => s + x.count, 0);

  return (
    <div className="max-w-4xl">
      <PageHeader
        title="รออนุมัติ"
        description="กดรายการเพื่อไปอนุมัติที่หน้าของเรื่องนั้น — เรียงเรื่องที่ค้างนานสุดไว้บน"
      />

      <div className="flex items-center gap-1 mb-4 border-b border-[var(--color-line)] overflow-x-auto">
        {tabs.map((t) => {
          const active = t.key === tab.key;
          return (
            <Link
              key={t.key}
              href={t.key === 'all' ? '/approvals' : `/approvals?tab=${t.key}`}
              className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px whitespace-nowrap transition-colors ${
                active
                  ? 'border-[var(--color-brand)] text-[var(--color-brand)]'
                  : 'border-transparent text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'
              }`}
            >
              {t.label}
              <span className={`ms-1.5 text-xs tnum ${t.count ? 'badge badge-warn' : 'text-[var(--color-ink-muted)]'}`}>{t.count}</span>
            </Link>
          );
        })}
      </div>

      {total === 0 ? (
        <div className="card">
          <div className="card-body py-10 text-center text-[var(--color-ink-muted)] space-y-2">
            <CircleCheckBig size={32} className="mx-auto text-[var(--color-ok)]" />
            <p>เคลียร์หมดแล้ว ไม่มีอะไรรออนุมัติ</p>
          </div>
        </div>
      ) : null}

      <div className="space-y-4">
        {sections
          .filter((s) => s.count > 0)
          .map((s) => (
            <section key={s.key} className="card">
              <div className="card-header flex items-center justify-between gap-2">
                <h3 className="card-title flex items-center gap-2 flex-wrap">
                  {s.label}
                  <span className={`badge tnum ${s.viewOnly ? '' : 'badge-warn'}`}>{s.count}</span>
                  {s.viewOnly ? <span className="text-xs font-normal text-[var(--color-ink-muted)]">ดูอย่างเดียว — คุณไม่มีสิทธิ์อนุมัติ</span> : null}
                </h3>
                <Link href={s.href} className="text-sm text-[var(--color-brand)] whitespace-nowrap">
                  ดูทั้งหมด
                </Link>
              </div>
              <ul className="divide-y divide-[var(--color-line)]">
                {s.items.map((it) => (
                  <li key={it.id}>
                    <Link href={it.href} className="flex items-center gap-3 px-4 py-3 hover:bg-[var(--color-surface-muted)]">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate">{it.title}</div>
                        <div className="text-xs text-[var(--color-ink-muted)] truncate">
                          {it.sub}
                          {it.at ? ` · ยื่นเมื่อ ${formatDateTimeTh(it.at)}` : ''}
                          {ageBadge(it.at)}
                        </div>
                      </div>
                      {it.amount != null ? <div className="tnum text-sm whitespace-nowrap">{formatBaht(it.amount)}</div> : null}
                      <ChevronRight size={16} className="text-[var(--color-ink-muted)] shrink-0" />
                    </Link>
                  </li>
                ))}
                {s.count > s.items.length ? (
                  <li className="px-4 py-2 text-xs text-[var(--color-ink-muted)]">
                    และอีก {s.count - s.items.length} รายการ —{' '}
                    <Link href={s.href} className="underline">
                      ดูทั้งหมด
                    </Link>
                  </li>
                ) : null}
              </ul>
            </section>
          ))}
      </div>
    </div>
  );
}
