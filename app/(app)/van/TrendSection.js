'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, LoaderCircle } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTh } from '@/lib/thai';

const RANGES = [
  { months: 3, label: '3 เดือน' },
  { months: 6, label: '6 เดือน' },
  { months: 12, label: '1 ปี' },
  { months: 24, label: '2 ปี' },
];

/**
 * แนวโน้มรายได้ กำไร และค่าซ่อมบำรุง เลือกช่วงเวลาได้ และกดเข้าไปดูรายวันของแต่ละเดือน
 *
 * ข้อมูลรายเดือนบอกได้แค่ว่าเดือนไหนดีหรือแย่ คำถามถัดไปเสมอคือ "เพราะวันไหน" —
 * แถวจึงกดขยายลงไปเห็นทุกทริปและทุกงานซ่อมของเดือนนั้นเรียงตามวัน
 *
 * รายวันถูกดึงตอนกดขยายเท่านั้น และจำไว้หลังจากนั้น (โหลดครั้งเดียวต่อเดือน) —
 * คนส่วนใหญ่เปิดดูแค่เดือนสองเดือน ไม่ควรจ่ายค่าดึงข้อมูลของทั้งปีตั้งแต่เปิดหน้า
 */
export default function TrendSection({ initialTrend, initialMaintTrend }) {
  const [months, setMonths] = useState(6);
  const [trend, setTrend] = useState(initialTrend);
  const [maintTrend, setMaintTrend] = useState(initialMaintTrend);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const [daily, setDaily] = useState({});
  const [loadingDay, setLoadingDay] = useState(false);

  useEffect(() => {
    // ช่วง 6 เดือนมากับหน้าอยู่แล้ว ไม่ต้องยิงซ้ำตอนเปิด
    if (months === 6) {
      setTrend(initialTrend);
      setMaintTrend(initialMaintTrend);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/van/trend?months=${months}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setTrend(data.trend ?? []);
        setMaintTrend(data.maintTrend ?? []);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [months, initialTrend, initialMaintTrend]);

  const toggle = useCallback(
    async (period) => {
      if (expanded === period) {
        setExpanded(null);
        return;
      }
      setExpanded(period);
      if (daily[period]) return;

      setLoadingDay(true);
      try {
        const res = await fetch(`/api/van/trend?period=${period}`);
        const data = res.ok ? await res.json() : { days: [] };
        setDaily((prev) => ({ ...prev, [period]: data.days ?? [] }));
      } catch {
        setDaily((prev) => ({ ...prev, [period]: [] }));
      } finally {
        setLoadingDay(false);
      }
    },
    [expanded, daily]
  );

  const maintByPeriod = new Map(maintTrend.map((m) => [m.period, m]));
  const totals = trend.reduce(
    (acc, t) => {
      const maint = maintByPeriod.get(t.period)?.cost ?? 0;
      return {
        trips: acc.trips + t.trips,
        revenue: acc.revenue + t.revenue,
        profit: acc.profit + t.profit,
        maintenance: acc.maintenance + maint,
      };
    },
    { trips: 0, revenue: 0, profit: 0, maintenance: 0 }
  );

  return (
    <Card
      title="รายได้ กำไร และค่าซ่อมบำรุง"
      bodyClass=""
      action={
        <span className="flex items-center gap-1.5">
          {loading ? <LoaderCircle size={14} className="animate-spin text-[var(--color-ink-muted)]" /> : null}
          {RANGES.map((r) => (
            <button
              key={r.months}
              type="button"
              onClick={() => {
                setMonths(r.months);
                setExpanded(null);
              }}
              className={`badge cursor-pointer ${months === r.months ? 'badge-brand' : 'badge-neutral'}`}
            >
              {r.label}
            </button>
          ))}
        </span>
      }
    >
      {trend.length === 0 ? (
        <EmptyState icon="ChartColumn" title="ยังไม่มีทริปที่ปิดยอดแล้วในช่วงนี้" />
      ) : (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: '2rem' }} />
                  <th>เดือน</th>
                  <th className="num">ทริป</th>
                  <th className="num">รายได้</th>
                  <th className="num">กำไรจากทริป</th>
                  <th className="num">ค่าซ่อม</th>
                  <th className="num">กำไรสุทธิ</th>
                </tr>
              </thead>
              <tbody>
                {trend.map((t) => {
                  const maint = maintByPeriod.get(t.period)?.cost ?? 0;
                  const net = t.profit - maint;
                  const open = expanded === t.period;
                  const days = daily[t.period];

                  return (
                    <FragmentRow key={t.period}>
                      <tr
                        onClick={() => toggle(t.period)}
                        className="cursor-pointer hover:bg-[var(--color-surface-muted)]"
                      >
                        <td className="text-[var(--color-ink-muted)]">
                          {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        </td>
                        <td className="tnum font-medium">{monthLabel(t.period)}</td>
                        <td className="num tnum">{t.trips}</td>
                        <td className="num tnum">{formatBaht(t.revenue, { decimals: 0 })}</td>
                        <td className="num tnum">{formatBaht(t.profit, { decimals: 0 })}</td>
                        <td className="num tnum text-[var(--color-warn)]">
                          {maint > 0 ? `-${formatBaht(maint, { decimals: 0, symbol: false })}` : '-'}
                        </td>
                        <td className={`num tnum font-semibold ${net < 0 ? 'text-[var(--color-danger)]' : ''}`}>
                          {formatBaht(net, { decimals: 0 })}
                        </td>
                      </tr>

                      {open ? (
                        <tr>
                          <td colSpan={7} className="bg-[var(--color-surface-muted)] p-0">
                            {loadingDay && !days ? (
                              <p className="px-4 py-3 text-sm text-[var(--color-ink-muted)] flex items-center gap-2">
                                <LoaderCircle size={14} className="animate-spin" /> กำลังโหลดรายวัน…
                              </p>
                            ) : (days ?? []).length === 0 ? (
                              <p className="px-4 py-3 text-sm text-[var(--color-ink-muted)]">
                                ไม่มีรายการในเดือนนี้
                              </p>
                            ) : (
                              <DayList days={days} />
                            )}
                          </td>
                        </tr>
                      ) : null}
                    </FragmentRow>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[var(--color-line)]">
                  <td />
                  <td className="font-semibold">รวม {trend.length} เดือน</td>
                  <td className="num tnum font-semibold">{totals.trips}</td>
                  <td className="num tnum font-semibold">{formatBaht(totals.revenue, { decimals: 0 })}</td>
                  <td className="num tnum font-semibold">{formatBaht(totals.profit, { decimals: 0 })}</td>
                  <td className="num tnum font-semibold text-[var(--color-warn)]">
                    {totals.maintenance > 0
                      ? `-${formatBaht(totals.maintenance, { decimals: 0, symbol: false })}`
                      : '-'}
                  </td>
                  <td
                    className={`num tnum font-bold ${
                      totals.profit - totals.maintenance < 0 ? 'text-[var(--color-danger)]' : ''
                    }`}
                  >
                    {formatBaht(totals.profit - totals.maintenance, { decimals: 0 })}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <p className="px-4 py-2 text-xs text-[var(--color-ink-muted)]">
            กดที่แถวเดือนเพื่อดูรายวัน · กำไรจากทริปคำนวณด้วยสูตรเดียวกับระบบเดิม (ราคาที่เสนอ −
            ค่าเสื่อม − ค่าใช้จ่ายอื่น − ค่าน้ำมัน − ทางด่วน − ค่าแรงคนขับ − OT) ส่วนกำไรสุทธิหักค่าซ่อมบำรุงของเดือนนั้นออกเพิ่ม
          </p>
        </>
      )}
    </Card>
  );
}

/** รายวันของเดือนที่กดขยาย */
function DayList({ days }) {
  return (
    <ul className="divide-y divide-[var(--color-line)]">
      {days.map((day) => {
        const net = day.profit - day.maintenanceCost;
        return (
          <li key={day.date} className="px-4 py-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-medium">{formatDateTh(day.date)}</span>
              <span className="text-xs tnum text-[var(--color-ink-muted)]">
                รายได้ {formatBaht(day.revenue, { decimals: 0 })} · ต้นทุน{' '}
                {formatBaht(day.cost, { decimals: 0 })}
                {day.maintenanceCost > 0 ? ` · ค่าซ่อม ${formatBaht(day.maintenanceCost, { decimals: 0 })}` : ''} ·{' '}
                <span className={`font-semibold ${net < 0 ? 'text-[var(--color-danger)]' : 'text-[var(--color-ok)]'}`}>
                  สุทธิ {formatBaht(net, { decimals: 0 })}
                </span>
              </span>
            </div>

            <ul className="mt-1 space-y-0.5">
              {day.trips.map((trip) => (
                <li key={`trip-${trip.id}`} className="flex flex-wrap gap-x-2 text-xs text-[var(--color-ink-soft)]">
                  <span className="font-medium">{trip.customerName ?? 'ลูกค้า'}</span>
                  <span className="text-[var(--color-ink-muted)]">
                    {trip.category ?? '-'}
                    {trip.car?.carName ? ` · ${trip.car.carName}` : ''}
                    {trip.driver?.fullName ? ` · ${trip.driver.fullName}` : ''}
                    {trip.actualDistance ? ` · ${Number(trip.actualDistance).toLocaleString('th-TH')} กม.` : ''}
                  </span>
                  <span className="tnum ms-auto">
                    {formatBaht(trip.quotedTotal ?? 0, { decimals: 0 })}
                    <span className={Number(trip.netProfit) < 0 ? 'text-[var(--color-danger)]' : ''}>
                      {' '}
                      (กำไร {formatBaht(trip.netProfit ?? 0, { decimals: 0 })})
                    </span>
                  </span>
                </li>
              ))}

              {day.maintenance.map((job) => (
                <li key={`maint-${job.id}`} className="flex flex-wrap gap-x-2 text-xs text-[var(--color-warn)]">
                  <span>🔧 {job.description}</span>
                  <span className="text-[var(--color-ink-muted)]">{job.car?.carName ?? '-'}</span>
                  <span className="tnum ms-auto">-{formatBaht(job.cost ?? 0, { decimals: 0, symbol: false })}</span>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}

/** แถวหลักกับแถวรายละเอียดต้องเป็นพี่น้องกันใน tbody — ห่อด้วย Fragment ที่มี key */
function FragmentRow({ children }) {
  return <>{children}</>;
}

function monthLabel(period) {
  const [year, month] = period.split('-').map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
}
