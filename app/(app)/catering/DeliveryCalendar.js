'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, LoaderCircle, Truck } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import { formatBaht } from '@/lib/thai';

const DAY_LABELS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const MONTHS_TH = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

/** วันในรูปแบบ YYYY-MM-DD ตามเวลาไทย — ใช้จับคู่ออเดอร์กับช่องปฏิทิน */
const dayKey = (value) => {
  const d = new Date(value);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
};

/**
 * ปฏิทินวันจัดส่งของหม้อโปรด
 *
 * ครัวต้องรู้ว่า "วันไหนต้องส่งกี่งาน" เพื่อวางแผนซื้อของและจัดคน — กระดานสถานะ
 * บอกว่างานอยู่ขั้นไหน แต่ไม่บอกว่ากองกันอยู่วันไหน วันที่มีงานเจ็ดงานกับวันที่ว่าง
 * จึงดูไม่ออกจนกว่าจะไล่เปิดทีละใบ
 *
 * อ่านจาก deliveryDate เป็นหลักและถอยไปใช้ eventDate เมื่อไม่มี — ออเดอร์เก่าจาก
 * ระบบเดิมบางใบไม่ได้กรอกวันส่งไว้
 */
export default function DeliveryCalendar({ onOpenOrder }) {
  const [orders, setOrders] = useState(null);
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  useEffect(() => {
    fetch('/api/catering/orders?all=1')
      .then((r) => (r.ok ? r.json() : { orders: [] }))
      .then((b) => setOrders(b.orders ?? []))
      .catch(() => setOrders([]));
  }, []);

  /** จัดออเดอร์ลงช่องวัน — ทำครั้งเดียวต่อการเปลี่ยนเดือน ไม่ใช่ทุกครั้งที่วาด */
  const byDay = useMemo(() => {
    const map = new Map();
    for (const order of orders ?? []) {
      const when = order.deliveryDate ?? order.eventDate;
      if (!when) continue;
      const key = dayKey(when);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(order);
    }
    // เรียงตามเวลาส่งในแต่ละวัน คนอ่านจะได้เห็นลำดับงานจริงของวันนั้น
    for (const list of map.values()) {
      list.sort((a, b) => String(a.deliveryTime ?? '').localeCompare(String(b.deliveryTime ?? '')));
    }
    return map;
  }, [orders]);

  if (orders === null) {
    return (
      <Card>
        <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-8 justify-center">
          <LoaderCircle size={16} className="animate-spin" /> กำลังโหลดปฏิทินจัดส่ง…
        </p>
      </Card>
    );
  }

  const first = new Date(Date.UTC(cursor.year, cursor.month, 1));
  const daysInMonth = new Date(Date.UTC(cursor.year, cursor.month + 1, 0)).getUTCDate();
  const leading = first.getUTCDay();
  const cells = [
    ...Array.from({ length: leading }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const todayKey = dayKey(new Date().toISOString());
  const monthOrders = (orders ?? []).filter((o) => {
    const when = o.deliveryDate ?? o.eventDate;
    if (!when) return false;
    const d = new Date(when);
    return d.getUTCFullYear() === cursor.year && d.getUTCMonth() === cursor.month;
  });
  // งานที่ยกเลิกยังขึ้นในปฏิทิน (ครัวต้องรู้ว่าวันนั้นไม่ต้องทำ) แต่ไม่นับเป็นเงิน
  const billable = monthOrders.filter((o) => !o.cancelledAt);
  const monthValue = billable.reduce((sum, o) => sum + Number(o.totalAmount ?? 0), 0);
  /**
   * ต้นทุน — สูตรเดียวกับภาพรวมสายธุรกิจ (lib/business/summary.js): ใช้ต้นทุนจริงหลังปิดงาน
   * ถ้ายังไม่ปิดงานใช้ต้นทุนวัตถุดิบที่ประเมินไว้ และบอกว่ามีกี่งานที่เป็นตัวเลขประเมิน
   */
  const costOf = (o) => (Number(o.totalActualCost ?? 0) > 0 ? Number(o.totalActualCost) : Number(o.estimatedMaterialCost ?? 0));
  const monthCost = billable.reduce((sum, o) => sum + costOf(o), 0);
  const estimatedCount = billable.filter((o) => !(Number(o.totalActualCost ?? 0) > 0)).length;
  const monthProfit = monthValue - monthCost;

  const shift = (delta) =>
    setCursor(({ year, month }) => {
      const d = new Date(Date.UTC(year, month + delta, 1));
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
    });

  return (
    <Card
      title={`ปฏิทินจัดส่ง · ${MONTHS_TH[cursor.month]} ${cursor.year + 543}`}
      action={
        <div className="flex items-center gap-1">
          <button className="btn btn-ghost btn-sm px-2" onClick={() => shift(-1)} aria-label="เดือนก่อนหน้า">
            <ChevronLeft size={16} />
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              const now = new Date();
              setCursor({ year: now.getFullYear(), month: now.getMonth() });
            }}
          >
            เดือนนี้
          </button>
          <button className="btn btn-ghost btn-sm px-2" onClick={() => shift(1)} aria-label="เดือนถัดไป">
            <ChevronRight size={16} />
          </button>
        </div>
      }
    >
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[var(--color-ink-soft)] mb-3">
        <span className="inline-flex items-center gap-1.5">
          <Truck size={14} /> ต้องส่ง <span className="font-semibold text-[var(--color-ink)]">{monthOrders.length}</span> งาน
        </span>
        <span>
          มูลค่ารวม <span className="font-semibold text-[var(--color-ink)]">{formatBaht(monthValue, { decimals: 0 })}</span>
        </span>
        <span>
          ต้นทุน <span className="font-semibold text-[var(--color-ink)]">{formatBaht(monthCost, { decimals: 0 })}</span>
          {estimatedCount > 0 ? (
            <span className="text-xs text-[var(--color-ink-muted)]"> (ประมาณการ {estimatedCount} งานที่ยังไม่ปิด)</span>
          ) : null}
        </span>
        <span>
          กำไร{' '}
          <span className={`font-semibold ${monthProfit < 0 ? 'text-[var(--color-danger)]' : 'text-[var(--color-ok)]'}`}>
            {formatBaht(monthProfit, { decimals: 0 })}
          </span>
          {monthValue > 0 ? (
            <span className="text-xs text-[var(--color-ink-muted)]"> ({Math.round((monthProfit / monthValue) * 1000) / 10}%)</span>
          ) : null}
        </span>
      </p>

      {monthOrders.length === 0 ? (
        <EmptyState
          icon="CalendarX"
          title="เดือนนี้ยังไม่มีงานต้องส่ง"
          description="ออเดอร์ที่กรอกวันจัดส่งไว้จะขึ้นในปฏิทินนี้ให้เห็นว่างานกองกันวันไหน"
        />
      ) : (
        <div className="table-wrap">
          <div className="min-w-[42rem]">
            <div className="grid grid-cols-7 gap-1 mb-1">
              {DAY_LABELS.map((d) => (
                <div key={d} className="text-center text-xs font-medium text-[var(--color-ink-muted)] py-1">
                  {d}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {cells.map((day, index) => {
                if (day === null) return <div key={`pad-${index}`} />;
                const key = `${cursor.year}-${String(cursor.month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                const list = byDay.get(key) ?? [];
                const isToday = key === todayKey;
                return (
                  <div
                    key={key}
                    className={`min-h-24 rounded-lg border p-1.5 ${
                      isToday
                        ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)]'
                        : 'border-[var(--color-line)]'
                    }`}
                  >
                    <div className="flex items-baseline justify-between">
                      <span className={`text-xs tnum ${isToday ? 'font-bold text-[var(--color-brand)]' : 'text-[var(--color-ink-muted)]'}`}>
                        {day}
                      </span>
                      {list.length > 0 ? (
                        <span className="text-[0.625rem] tnum text-[var(--color-ink-muted)]">{list.length} งาน</span>
                      ) : null}
                    </div>

                    <div className="mt-1 space-y-1">
                      {list.slice(0, 3).map((order) => (
                        <button
                          key={order.id}
                          type="button"
                          onClick={() => onOpenOrder?.(order.id)}
                          className="w-full text-start rounded px-1 py-0.5 text-[0.6875rem] leading-tight bg-[var(--color-surface-muted)] hover:bg-[var(--color-line)]"
                          title={`${order.orderNumber} · ${formatBaht(order.totalAmount, { decimals: 0 })}`}
                        >
                          {order.deliveryTime ? (
                            <span className="tnum text-[var(--color-ink-muted)]">
                              {String(order.deliveryTime).slice(0, 5)}{' '}
                            </span>
                          ) : null}
                          <span className="font-medium">
                            {order.customer?.displayName ?? order.customer?.fullName ?? order.orderNumber}
                          </span>
                        </button>
                      ))}
                      {list.length > 3 ? (
                        <p className="text-[0.625rem] text-[var(--color-ink-muted)] px-1">
                          และอีก {list.length - 3} งาน
                        </p>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
