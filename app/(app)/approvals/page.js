import Link from 'next/link';
import { ChevronRight, CircleCheckBig } from 'lucide-react';
import { getSession } from '@/lib/session';
import { approvalInbox } from '@/lib/approval-inbox';
import { formatBaht, formatDateTimeTh } from '@/lib/thai';
import { PageHeader } from '@/components/ui';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'รออนุมัติ' };

/**
 * รออนุมัติ — ทุกเรื่องที่ค้างให้ตัดสินใจ รวมไว้หน้าเดียว (เจ้าของ · แอดมิน)
 * เรียงเก่าสุดก่อนในแต่ละหมวด — เรื่องที่ค้างนานที่สุดควรถูกเห็นก่อน
 */
export default async function ApprovalsPage() {
  const session = await getSession();
  const sections = await approvalInbox(session);
  const total = sections.reduce((s, x) => s + x.count, 0);

  return (
    <div className="max-w-4xl">
      <PageHeader
        title="รออนุมัติ"
        description={total ? `ค้างอยู่ทั้งหมด ${total.toLocaleString('th-TH')} รายการ — กดเพื่อไปอนุมัติที่หน้าของเรื่องนั้น` : 'ไม่มีเรื่องค้างอนุมัติ'}
      />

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
                <h3 className="card-title flex items-center gap-2">
                  {s.label}
                  <span className="badge badge-warn tnum">{s.count}</span>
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
