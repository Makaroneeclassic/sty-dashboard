'use client';

import { Fragment, useMemo, useState } from 'react';
import { Phone, Search } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTh } from '@/lib/thai';
import { JOB_STATUS, customerKeyOf, warrantyState } from '@/lib/film-jobs';

/**
 * ลูกค้าฟิล์มดอทคอม — รวมจากใบงานติดตั้ง (ไม่มีตารางลูกค้าแยก)
 * ลูกค้าคนเดิมจับคู่ด้วยเบอร์โทร ไม่มีเบอร์ใช้ชื่อ · ข้อมูลติดต่อใช้ของงานล่าสุด
 */
export default function FilmCustomers({ jobs, onOpen }) {
  const [query, setQuery] = useState('');
  const [openKey, setOpenKey] = useState(null);

  const customers = useMemo(() => {
    const map = new Map();
    const sorted = [...jobs].sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt));
    for (const j of sorted) {
      if (j.status === 'cancelled') continue;
      const key = customerKeyOf(j);
      const c = map.get(key) ?? {
        key,
        name: j.customerName,
        phone: j.customerPhone,
        email: j.customerEmail,
        contact: j.contactPerson,
        site: j.siteName || j.installAddress,
        jobs: [],
        sqft: 0,
        amount: 0,
        lastAt: j.scheduledAt,
      };
      c.jobs.push(j);
      c.sqft += Number(j.totalSqft ?? 0);
      c.amount += Number(j.amount ?? 0);
      map.set(key, c);
    }
    return [...map.values()].map((c) => {
      const states = c.jobs.map((j) => warrantyState(j));
      const active = states.filter((s) => s.key === 'active' || s.key === 'expiring').length;
      const openClaims = c.jobs.reduce((s, j) => s + (j.claims ?? []).filter((x) => ['open', 'scheduled'].includes(x.status)).length, 0);
      return { ...c, activeWarranty: active, openClaims };
    });
  }, [jobs]);

  const q = query.trim().toLowerCase();
  const rows = q ? customers.filter((c) => `${c.name} ${c.phone ?? ''} ${c.site ?? ''}`.toLowerCase().includes(q)) : customers;

  if (customers.length === 0) {
    return <EmptyState icon="Users" title="ยังไม่มีลูกค้า" description="ลูกค้าจะขึ้นที่นี่เมื่อเปิดใบงานติดตั้ง" />;
  }

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
        <input className="input ps-9" placeholder="ค้นหาชื่อ เบอร์โทร หรือสถานที่…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <Card bodyClass="card-body p-0" title={`ลูกค้า ${customers.length} ราย`}>
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>ลูกค้า</th>
                <th>ติดต่อ</th>
                <th>สถานที่ล่าสุด</th>
                <th className="text-end">งาน</th>
                <th className="text-end">พื้นที่รวม</th>
                <th className="text-end">มูลค่ารวม</th>
                <th>งานล่าสุด</th>
                <th>รับประกัน</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <Fragment key={c.key}>
                  <tr className="cursor-pointer hover:bg-[var(--color-surface-muted)]" onClick={() => setOpenKey(openKey === c.key ? null : c.key)}>
                    <td className="font-medium">{c.name}</td>
                    <td>
                      {c.phone ? (
                        <a href={`tel:${c.phone}`} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-[var(--color-brand)]">
                          <Phone size={12} /> {c.phone}
                        </a>
                      ) : (
                        '-'
                      )}
                      {c.contact ? <span className="block text-xs text-[var(--color-ink-muted)]">{c.contact}</span> : null}
                    </td>
                    <td className="max-w-56 truncate">{c.site || '-'}</td>
                    <td className="text-end tnum">{c.jobs.length}</td>
                    <td className="text-end tnum">{Math.round(c.sqft).toLocaleString('th-TH')} ตร.ฟ.</td>
                    <td className="text-end tnum">{formatBaht(c.amount, { decimals: 0 })}</td>
                    <td className="whitespace-nowrap">{formatDateTh(c.lastAt)}</td>
                    <td className="whitespace-nowrap">
                      {c.activeWarranty ? <span className="badge badge-ok">ประกัน {c.activeWarranty} งาน</span> : <span className="text-[var(--color-ink-muted)]">-</span>}
                      {c.openClaims ? <span className="badge badge-danger ms-1">เคลม {c.openClaims}</span> : null}
                    </td>
                  </tr>
                  {openKey === c.key
                    ? c.jobs.map((j) => (
                        <tr key={`${c.key}-${j.id}`} className="bg-[var(--color-surface-muted)] cursor-pointer" onClick={() => onOpen(j.id)}>
                          <td className="ps-8 tnum text-[var(--color-brand)]">{j.jobNumber}</td>
                          <td colSpan={2} className="truncate">
                            {j.siteName || j.installAddress || '-'} · {(j.films ?? []).map((f) => f.productName).join(', ')}
                          </td>
                          <td />
                          <td className="text-end tnum">{Number(j.totalSqft).toLocaleString('th-TH')} ตร.ฟ.</td>
                          <td className="text-end tnum">{formatBaht(j.amount, { decimals: 0 })}</td>
                          <td className="whitespace-nowrap">{formatDateTh(j.completedAt ?? j.scheduledAt)}</td>
                          <td>
                            <span className={`badge ${JOB_STATUS[j.status]?.tone}`}>{JOB_STATUS[j.status]?.label}</span>{' '}
                            {j.status === 'completed' ? <span className={`badge ${warrantyState(j).tone}`}>{warrantyState(j).label}</span> : null}
                          </td>
                        </tr>
                      ))
                    : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
