'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import {
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  Plus,
  RefreshCw,
  TriangleAlert,
  Search,
  Package,
  ClipboardList,
  LayoutGrid,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { Card, Stat, EmptyState } from '@/components/ui';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import { formatBaht, formatDateTh, formatCompact } from '@/lib/thai';
import { ORDER_STATUSES } from '@/lib/catering-workflow';
import OrderPanel from './OrderPanel';
import InventoryPanel from './InventoryPanel';
import CustomerPanel from './CustomerPanel';
import MenuPanel from './MenuPanel';
import NewOrderDialog from './NewOrderDialog';
import DeliveryCalendar from './DeliveryCalendar';

const TABS = [
  { key: 'board', label: 'งานปัจจุบัน', icon: LayoutGrid },
  { key: 'orders', label: 'ออเดอร์ทั้งหมด', icon: ClipboardList },
  { key: 'menus', label: 'เมนู / เซตอาหาร', icon: UtensilsCrossed },
  { key: 'customers', label: 'ลูกค้า', icon: Users },
  { key: 'inventory', label: 'คลังวัตถุดิบ', icon: Package },
];

const EMOJI = Object.fromEntries(ORDER_STATUSES.map((s) => [s.code, s.emoji]));

/**
 * โมดูลหม้อโปรด — กระดานครัว ออเดอร์ และคลังวัตถุดิบ
 *
 * กระดานรีเฟรชเองทุก 30 วินาที เพราะครัวเปิดค้างไว้ทั้งวันแล้วดูจากที่ไกล ๆ
 * ไม่มีใครเดินมากด refresh — ระบบเดิมใช้ socket.io ที่นี่ใช้ polling ซึ่งเพียงพอ
 * กับจำนวนออเดอร์ระดับสิบต่อวันและไม่ต้องเปิดช่องทางเชื่อมต่อค้างไว้
 */
export default function CateringWorkspace({ canManage, canDelete = false, isOwner = false }) {
  const [tab, setTab] = useState('board');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [openOrder, setOpenOrder] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/catering/dashboard');
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'โหลดข้อมูลไม่สำเร็จ');
        return;
      }
      setData(body);
    } catch {
      /* เงียบไว้ — การรีเฟรชอัตโนมัติที่ล้มเหลวไม่ควรเด้ง toast ทุก 30 วินาที */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-10 justify-center">
        <LoaderCircle size={16} className="animate-spin" /> กำลังโหลดข้อมูลหม้อโปรด…
      </p>
    );
  }

  const kpi = data?.kpi;

  return (
    <div className="space-y-5">
      {/* ---- KPI ---- */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat
          label="ออเดอร์วันนี้"
          value={kpi?.ordersToday ?? 0}
          sub={formatBaht(kpi?.revenueToday ?? 0, { decimals: 0 })}
          icon="UtensilsCrossed"
          tone="brand"
        />
        <Stat
          label="กำลังทำอยู่"
          value={kpi?.activeOrders ?? 0}
          sub={`อีก ${kpi?.ordersUpcoming ?? 0} งานรออยู่`}
          icon="ChefHat"
          tone="warn"
        />
        <Stat
          label="รายได้เดือนนี้"
          value={formatBaht(kpi?.revenueMonth ?? 0, { decimals: 0 })}
          sub={`${kpi?.monthOrders ?? 0} ออเดอร์`}
          icon="TrendingUp"
          tone="ok"
        />
        <Stat
          label="ยอดค้างชำระ"
          value={formatBaht(kpi?.outstanding ?? 0, { decimals: 0 })}
          sub={`ลูกค้า ${kpi?.customerCount ?? 0} ราย`}
          icon="Wallet"
          tone={(kpi?.outstanding ?? 0) > 0 ? 'danger' : 'ok'}
        />
      </div>

      {/* ---- เตือนของใกล้หมดอายุ ---- */}
      {data?.expiring?.length > 0 ? (
        <div className="flex items-start gap-3 rounded-lg border border-[var(--color-warn)] px-4 py-3">
          <TriangleAlert size={18} className="text-[var(--color-warn)] shrink-0 mt-0.5" />
          <div className="text-sm min-w-0">
            <p className="font-semibold">
              วัตถุดิบใกล้หมดอายุ {data.expiring.length} ล็อต — มูลค่าเสี่ยง{' '}
              {formatBaht(data.expiring.reduce((s, e) => s + e.valueAtRisk, 0), { decimals: 0 })}
            </p>
            <p className="text-[var(--color-ink-soft)] truncate">
              {data.expiring
                .slice(0, 4)
                .map((e) => `${e.materialName} (${e.daysLeft <= 0 ? 'หมดอายุแล้ว' : `เหลือ ${e.daysLeft} วัน`})`)
                .join(' · ')}
            </p>
          </div>
        </div>
      ) : null}

      {/* ---- ปฏิทินจัดส่งอยู่บนสุดเสมอ ไม่ต้องกดเข้าแท็บ ----
          วันส่งคือสิ่งที่ครัวต้องเห็นก่อนอย่างอื่นทุกเช้า การซ่อนไว้หลังแท็บทำให้ต้อง
          กดหนึ่งครั้งทุกครั้งที่เปิดหน้า แล้วคนก็ลืมกด (หน้ารถตู้วางแบบนี้อยู่แล้ว) */}
      <Card title="ปฏิทินจัดส่ง">
        <DeliveryCalendar onOpenOrder={setOpenOrder} />
      </Card>

      {/* ---- แท็บ ----
        บนมือถือแท็บเรียงเป็นตาราง ไม่ใช่แถบเลื่อนแนวนอน — แถบเลื่อนซ่อนครึ่งหลัง
        (เมนู ลูกค้า คลังวัตถุดิบ) ไว้นอกจอ คนที่เพิ่งเปิดหน้านี้จึงไม่รู้ว่ามีอยู่
        ตารางสามช่องเห็นครบทุกแท็บพร้อมกันโดยไม่ต้องปัด
      */}
      <div className="grid grid-cols-3 gap-2 sm:flex sm:items-center sm:gap-1 sm:border-b sm:border-[var(--color-line)]">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2.5 text-xs font-medium leading-tight text-center sm:flex-row sm:gap-1.5 sm:rounded-none sm:border-x-0 sm:border-t-0 sm:border-b-2 sm:-mb-px sm:px-3 sm:py-2 sm:text-sm sm:whitespace-nowrap ${
                active
                  ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)] text-[var(--color-brand)] sm:bg-transparent'
                  : 'border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] sm:border-transparent sm:bg-transparent'
              }`}
            >
              <Icon size={18} className="shrink-0 sm:size-[15px]" /> {t.label}
            </button>
          );
        })}
        <button
          className="btn btn-ghost btn-sm col-span-3 sm:col-auto sm:ms-auto sm:mb-1"
          onClick={load}
          title="รีเฟรชข้อมูล"
        >
          <RefreshCw size={14} /> รีเฟรช
        </button>
      </div>

      {tab === 'board' ? (
        <KanbanBoard data={data} onOpenOrder={setOpenOrder} />
      ) : tab === 'orders' ? (
        <OrdersTab onOpenOrder={setOpenOrder} canManage={canManage} canDelete={canDelete} onChanged={load} />
      ) : tab === 'menus' ? (
        <MenuPanel canManage={canManage} onChanged={load} />
      ) : tab === 'customers' ? (
        <CustomerPanel canManage={canManage} onChanged={load} />
      ) : (
        <InventoryPanel canManage={canManage} canDelete={canDelete} isOwner={isOwner} onChanged={load} />
      )}

      {openOrder ? (
        <OrderPanel
          orderId={openOrder}
          canManage={canManage}
          onClose={() => setOpenOrder(null)}
          onChanged={load}
        />
      ) : null}
    </div>
  );
}

// ---------- กระดานครัว ----------------------------------------------------

function KanbanBoard({ data, onOpenOrder }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // กระดานต้องเห็นทุกใบพร้อมกัน จึงขอแบบไม่แบ่งหน้า
    fetch('/api/catering/orders?all=1')
      .then((r) => r.json())
      .then((b) => setOrders(b.orders ?? []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [data]);

  const columns = (data?.kanban ?? []).filter((c) => c.code !== 'cancelled');

  if (columns.length === 0) {
    return (
      <Card>
        <EmptyState
          icon="LayoutGrid"
          title="ยังไม่ได้ตั้งค่าสถานะออเดอร์"
          description="รัน npm run seed:catering เพื่อสร้างสถานะและกติกาการเปลี่ยนสถานะ"
        />
      </Card>
    );
  }

  const now = Date.now();

  /**
   * กระดานเลื่อนแนวนอนในกรอบของตัวเอง ไม่ใช่ให้ทั้งหน้าเลื่อน
   *
   * เจ็ดคอลัมน์ × 13rem ≈ 1,456px — บนมือถือทั้งหน้าจึงเลื่อนซ้ายขวาได้ทั้งหน้า
   * รวมถึงหัวข้อและ KPI ด้านบนที่ไม่ควรขยับ ทำให้กดอะไรก็เลื่อนไปหมด
   *
   * บนจอเล็กคอลัมน์แคบลงเหลือ 10rem ด้วย — เห็นได้เกือบสองคอลัมน์พร้อมกัน
   * พอให้รู้ว่างานไหลไปทางไหน แทนที่จะเห็นทีละคอลัมน์แล้วเดาต่อเอง
   */
  return (
    <div className="-mx-1 overflow-x-auto px-1 pb-1">
      <div
        className="grid gap-3 min-w-max"
        style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(var(--kanban-col), 1fr))` }}
      >
      {columns.map((col) => {
        const inColumn = orders.filter((o) => o.currentStatus?.code === col.code);
        return (
          <div key={col.code} className="min-w-0">
            <div
              className="flex items-center justify-between gap-2 rounded-t-lg px-3 py-2 text-white text-sm font-medium"
              style={{ background: col.colorHex }}
            >
              <span className="truncate">
                {EMOJI[col.code] ?? ''} {col.nameTh}
              </span>
              <span className="tnum shrink-0">{inColumn.length}</span>
            </div>

            <div className="border border-t-0 border-[var(--color-line)] rounded-b-lg p-2 space-y-2 min-h-24 bg-[var(--color-surface-muted)]">
              {inColumn.length === 0 ? (
                <p className="text-xs text-[var(--color-ink-muted)] text-center py-3">ว่าง</p>
              ) : (
                inColumn.map((o) => {
                  // งานที่ต้องส่งภายใน 24 ชั่วโมงต้องเห็นชัดจากอีกฝั่งห้อง
                  // นับจากวันส่ง — ส่งก่อนวันงานแปลว่าครัวต้องเสร็จเร็วกว่านั้น
                  const urgent = new Date(o.deliveryDate ?? o.eventDate).getTime() <= now + 86_400_000;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => onOpenOrder(o.id)}
                      className="w-full text-start rounded-md bg-[var(--color-surface)] border border-[var(--color-line)] p-2.5 hover:border-[var(--color-brand)]"
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-xs tnum text-[var(--color-ink-muted)]">{o.orderNumber}</span>
                        {urgent ? <span className="badge badge-danger">ด่วน</span> : null}
                      </span>
                      <span className="block text-sm font-medium truncate mt-0.5">
                        {o.customer?.displayName || o.customer?.fullName}
                      </span>
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        {formatDateTh(o.eventDate)}
                        {o.requiredByTime ? ` · ${o.requiredByTime.slice(0, 5)} น.` : ''}
                      </span>
                      <span className="flex items-center justify-between gap-2 mt-1.5 text-xs">
                        <span className="tnum font-medium">
                          {formatBaht(o.totalAmount, { decimals: 0 })}
                        </span>
                        {Number(o.outstandingAmount) > 0 ? (
                          <span className="text-[var(--color-danger)] tnum">
                            ค้าง {formatCompact(Number(o.outstandingAmount))}
                          </span>
                        ) : (
                          <span className="text-[var(--color-ok)]">ชำระครบ</span>
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        );
      })}
      </div>
    </div>
  );
}

// ---------- รายการออเดอร์ --------------------------------------------------

/**
 * งานที่ทำไปแล้วแต่ยังลงต้นทุนไม่ครบ — คืนรายการสิ่งที่ยังขาด
 *
 * ออเดอร์ที่จัดส่งไปแล้วแต่ยังไม่ตัดสต๊อกและยังไม่ลงค่าจัดส่ง ทำให้กำไรของงานนั้น
 * สูงเกินจริง เพราะรายได้เข้าครบแล้วแต่ต้นทุนยังไม่เข้า ตัวเลขกำไรรวมของเดือนจึง
 * เพี้ยนตามไปด้วย และของในคลังก็ยังค้างอยู่ในระบบทั้งที่ใช้ไปแล้ว
 *
 * ยังไม่ถึงวันส่ง (รอจัดส่ง) ไม่นับว่าขาด — ของยังไม่ได้ทำ ยังไม่ถึงเวลาต้องตัดสต๊อก
 * ส่วนงานที่ยกเลิกไม่มีต้นทุนให้ลงอยู่แล้ว
 */
function costGaps(order) {
  const code = order.currentStatus?.code;
  if (code === 'pending_delivery' || code === 'cancelled') return [];

  const gaps = [];
  if ((order._count?.materialUsage ?? 0) === 0) gaps.push('ยังไม่ตัดสต๊อก');
  if ((order.otherCostRows?.length ?? 0) === 0) gaps.push('ยังไม่ใส่ค่าจัดส่ง');
  return gaps;
}

function OrdersTab({ onOpenOrder, canManage, canDelete, onChanged }) {
  const [orders, setOrders] = useState([]);
  const [pageInfo, setPageInfo] = useState({ current: 1, pages: 1, total: 0, perPage: 20 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), perPage: '20' });
    if (status !== 'all') params.set('status', status);
    if (q.trim()) params.set('q', q.trim());

    return fetch(`/api/catering/orders?${params}`)
      .then((r) => r.json())
      .then((b) => {
        setOrders(b.orders ?? []);
        if (b.page) setPageInfo(b.page);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [page, q, status]);

  useEffect(() => {
    const timer = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, q]);

  // เปลี่ยนคำค้นหรือสถานะแล้วต้องกลับหน้าแรก ไม่งั้นจะค้างอยู่หน้าที่ไม่มีข้อมูลแล้ว
  useEffect(() => {
    setPage(1);
  }, [q, status]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-48">
          <Search
            size={15}
            className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]"
          />
          <input
            className="input ps-9"
            placeholder="ค้นหาเลขที่ออเดอร์ ชื่อลูกค้า หรือเบอร์โทร…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select className="select w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">ทุกสถานะ</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s.code} value={s.code}>
              {s.emoji} {s.nameTh}
            </option>
          ))}
        </select>
        {canManage ? (
          <>
            <button className="btn btn-secondary btn-sm" onClick={() => setCreating('manual')}>
              <Plus size={15} /> เปิดออเดอร์เอง
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => setCreating('quotation')}>
              <Plus size={15} /> เพิ่มออเดอร์จากใบเสนอราคา
            </button>
          </>
        ) : null}
      </div>

      {creating ? (
        // สองทางเข้าออเดอร์: จากใบเสนอราคาที่ลูกค้ายืนยันแล้ว หรือกรอกเองสำหรับงานประจำ
        // ที่ตกลงราคากันไว้แล้ว — ทั้งคู่ลงตารางเดียวกันและใช้เลขที่ชุดเดียวกัน
        creating === 'manual' || creating?.quotation ? (
          <NewOrderDialog
            quotation={creating?.quotation ?? null}
            onClose={() => setCreating(false)}
            onCreated={(order) => {
              setCreating(false);
              load();
              onChanged?.();
              if (order?.id) onOpenOrder(order.id);
            }}
          />
        ) : (
          <OrderFromQuotationDialog
            onClose={() => setCreating(false)}
            /**
             * เลือกใบแล้วไม่เปิดออเดอร์ทันที — ส่งต่อให้ฟอร์มเดียวกับการเปิดเอง
             *
             * ใบเสนอราคาบอกว่าตกลงราคากันเท่าไร แต่ไม่ได้บอกว่าจะทำเมนูอะไรและ
             * ส่งวันไหน ("อาหารกล่อง 50 ชุด" ต้องมาเลือกว่าเป็นเซตไหนในทะเบียนเมนู)
             * การเปิดออเดอร์ทันทีจึงได้รายการที่ผูกเมนูไม่ได้ แล้วรายงานยอดขาย
             * รายเมนูก็นับงานนี้ไม่ได้ตลอดไป
             */
            onPicked={(quotation) => setCreating({ quotation })}
          />
        )
      ) : null}

      <Card title={`ออเดอร์ (${pageInfo.total})`} bodyClass="">
        {loading ? (
          <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-6 justify-center">
            <LoaderCircle size={15} className="animate-spin" /> กำลังโหลด…
          </p>
        ) : orders.length === 0 ? (
          <EmptyState icon="ClipboardList" title="ไม่พบออเดอร์ที่ตรงกับเงื่อนไข" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>เลขที่</th>
                  <th>ลูกค้า</th>
                  <th>วันที่ส่ง</th>
                  <th className="num">ยอดรวม</th>
                  <th className="num">ค้างชำระ</th>
                  <th>สถานะ</th>
                  <th>ตัดสต๊อก</th>
                  {canDelete ? <th style={{ width: '2.5rem' }} /> : null}
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => {
                  const gaps = costGaps(o);
                  // รอจัดส่ง = ยังไม่ถึงคิวต้องทำอะไร ทำเครื่องหมายเขียวไว้ให้แยกออก
                  // จากงานที่ผ่านไปแล้วและครบถ้วน ซึ่งไม่ต้องเน้นอะไรอีก
                  const waiting = o.currentStatus?.code === 'pending_delivery';
                  return (
                  <tr
                    key={o.id}
                    className={gaps.length > 0 ? 'ctr-row-warn' : waiting ? 'ctr-row-ok' : undefined}
                  >
                    <td className="tnum">
                      <button
                        className="text-[var(--color-brand)] font-medium"
                        onClick={() => onOpenOrder(o.id)}
                      >
                        {o.orderNumber}
                      </button>
                    </td>
                    <td className="max-w-48">
                      <span className="block truncate">
                        {o.customer?.displayName || o.customer?.fullName}
                      </span>
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        {o.customer?.phone ?? '-'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap text-sm">
                      {/* หัวคอลัมน์คือวันส่ง — เดิมแสดง eventDate จึงไม่เปลี่ยนตามเมื่อแก้วันจัดส่ง */}
                      {formatDateTh(o.deliveryDate ?? o.eventDate)}
                      {o.deliveryTime ? ` · ${o.deliveryTime.slice(0, 5)} น.` : ''}
                      {o.deliveryDate && o.eventDate && sameDay(o.deliveryDate, o.eventDate) === false ? (
                        <span className="block text-xs text-[var(--color-ink-muted)]">
                          ต้องการอาหาร {formatDateTh(o.eventDate)}
                        </span>
                      ) : null}
                    </td>
                    <td className="num tnum font-medium">{formatBaht(o.totalAmount, { decimals: 0 })}</td>
                    <td className="num tnum">
                      {Number(o.outstandingAmount) > 0 ? (
                        <span className="text-[var(--color-danger)]">
                          {formatBaht(o.outstandingAmount, { decimals: 0 })}
                        </span>
                      ) : (
                        <span className="text-[var(--color-ok)]">—</span>
                      )}
                    </td>
                    <td>
                      <span
                        className="badge"
                        style={{
                          background: `${o.currentStatus?.colorHex}1a`,
                          color: o.currentStatus?.colorHex,
                        }}
                      >
                        {EMOJI[o.currentStatus?.code] ?? ''} {o.currentStatus?.nameTh}
                      </span>
                      {/* บอกไปเลยว่ากระพริบเพราะอะไร — แถวสีแดงที่ไม่บอกเหตุผล
                          ทำให้ต้องเปิดออเดอร์เข้าไปดูทีละใบว่าขาดอะไร */}
                      {gaps.length > 0 ? (
                        <span className="mt-0.5 block text-xs font-medium text-[var(--color-danger)]">
                          {gaps.join(' · ')}
                        </span>
                      ) : waiting ? (
                        <span className="mt-0.5 block text-xs text-[var(--color-ok)]">
                          ยังไม่ถึงวันส่ง
                        </span>
                      ) : null}
                    </td>
                    {/*
                      อ่านจากจำนวนรายการเบิกจริง ไม่ใช่ finalizedAt
                      finalizedAt แปลว่า "ปิดงานด้วยมือ" ซึ่งเลิกใช้ไปตั้งแต่ลำดับงาน
                      ถูกย่อเหลือ ตัดสต๊อก + ค่าจัดส่ง แล้วปิดเอง — ช่องนี้จึงขึ้นว่า
                      "ยังไม่ตัด" ตลอด แม้ของถูกเบิกออกจากคลังไปครบแล้ว
                      (เจอจริง: OD-202609-0001 เบิกไป 4 รายการ แต่ช่องนี้ยังว่าง)
                    */}
                    <td className="text-xs">
                      {(o._count?.materialUsage ?? 0) > 0 ? (
                        <span className="text-[var(--color-ok)]">✓ ตัดแล้ว</span>
                      ) : o.currentStatus?.isTerminal ? (
                        <span className="text-[var(--color-warn)]">⚠ ยังไม่ตัด</span>
                      ) : (
                        <span className="text-[var(--color-ink-muted)]">—</span>
                      )}
                    </td>
                    {canDelete ? (
                      <td className="text-end">
                        {/* รายการมาจาก fetch ไม่ใช่ props ของเซิร์ฟเวอร์ — ต้องโหลดเองหลังลบ */}
                        <DeleteRecordButton
                          type="ctr_order"
                          id={o.id}
                          name={o.orderNumber}
                          onDeleted={() => {
                            load();
                            onChanged?.();
                          }}
                        />
                      </td>
                    ) : null}
                  </tr>
                  );
                })}
              </tbody>
            </table>

            {pageInfo.pages > 1 ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-t border-[var(--color-line)]">
                <span className="text-xs text-[var(--color-ink-muted)] tnum">
                  แสดง {(pageInfo.current - 1) * pageInfo.perPage + 1}–
                  {Math.min(pageInfo.current * pageInfo.perPage, pageInfo.total)} จาก {pageInfo.total} ออเดอร์
                </span>
                <span className="flex items-center gap-1">
                  <button
                    className="btn btn-ghost btn-sm px-2"
                    onClick={() => setPage((p) => p - 1)}
                    disabled={pageInfo.current <= 1 || loading}
                    aria-label="หน้าก่อนหน้า"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span className="text-sm tnum px-1">
                    {pageInfo.current} / {pageInfo.pages}
                  </span>
                  <button
                    className="btn btn-ghost btn-sm px-2"
                    onClick={() => setPage((p) => p + 1)}
                    disabled={pageInfo.current >= pageInfo.pages || loading}
                    aria-label="หน้าถัดไป"
                  >
                    <ChevronRight size={15} />
                  </button>
                </span>
              </div>
            ) : null}
          </div>
        )}
      </Card>
    </div>
  );
}

// ---------- เปิดออเดอร์จากใบเสนอราคา ---------------------------------------

/**
 * เลือกเอกสารแล้วเปิดออเดอร์จากใบนั้น
 *
 * ยกลูกค้า วันที่ รายการอาหาร และยอดมัดจำมาให้ทั้งชุด — ยอดค้างชำระของออเดอร์
 * จึงมาจากเอกสารโดยตรง ไม่ใช่ตัวเลขที่พิมพ์ใหม่แล้วอาจไม่ตรงกับที่เสนอลูกค้าไป
 *
 * เลือกได้ **หลายใบ** และเป็นใบแจ้งหนี้ก็ได้: ลูกค้าองค์กรหลายรายให้ออกใบแจ้งหนี้
 * เลยโดยไม่ผ่านใบเสนอราคา และบางรายให้เรียกเก็บเป็นรอบ (มัดจำใบหนึ่ง ที่เหลืออีกใบ)
 */
function OrderFromQuotationDialog({ onClose, onPicked }) {
  const [quotations, setQuotations] = useState(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState([]);
  const [scope, setScope] = useState(null);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    /**
     * ต้องอ่านข้อความผิดพลาดจริง ไม่ใช่กลืนเป็นรายการว่าง
     *
     * เดิม `r.ok ? r.json() : { quotations: [] }` ทำให้ 403 (ไม่มีสิทธิ์) กลายเป็น
     * "ไม่พบเอกสาร" — คนใช้ไปไล่หาว่าใบหายไปไหน ทั้งที่ปัญหาคือขอบเขตสิทธิ์
     */
    fetch('/api/catering/quotations')
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error ?? 'โหลดรายการเอกสารไม่สำเร็จ');
        return d;
      })
      .then((d) => {
        setQuotations(d.quotations ?? []);
        setScope(d.scope ?? null);
      })
      .catch((err) => {
        setQuotations([]);
        setLoadError(err.message);
      });
  }, []);

  /** ติ๊ก/ปลดใบหนึ่ง — ยังไม่ไปขั้นถัดไป เพราะอาจเลือกอีกใบต่อ */
  function toggle(doc) {
    setPicked((prev) =>
      prev.some((d) => d.id === doc.id) ? prev.filter((d) => d.id !== doc.id) : [...prev, doc]
    );
  }

  /**
   * ส่งชุดที่เลือกต่อให้ฟอร์มเปิดออเดอร์ ไม่ได้สร้างทันที
   *
   * ใบแรกเป็นตัวแทนข้อมูลลูกค้าและรายการอาหาร ส่วนยอดเงินรวมทุกใบ — ตรงกับที่
   * ฝั่งเซิร์ฟเวอร์คิด (ดู findUsableDocuments ใน lib/quotation-source.js)
   */
  function confirm() {
    if (picked.length === 0) return;
    const head = picked[0];
    onPicked({
      ...head,
      totalAmount: picked.reduce((sum, d) => sum + Number(d.totalAmount ?? 0), 0),
      requiredDeposit: picked.reduce((sum, d) => sum + Number(d.requiredDeposit ?? 0), 0) || null,
      items: picked.flatMap((d) => d.items ?? []),
      sourceIds: picked.map((d) => d.id),
      sourceNumbers: picked.map((d) => d.quotationNumber),
    });
  }

  const filtered = (quotations ?? []).filter((quotation) =>
    `${quotation.quotationNumber} ${quotation.customer?.displayName ?? ''} ${quotation.customer?.fullName ?? ''}`
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-2xl max-h-[85dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div>
            <h3 className="font-semibold">เปิดออเดอร์จากใบเสนอราคา / ใบแจ้งหนี้</h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              เลือกได้มากกว่าหนึ่งใบถ้าเรียกเก็บหลายรอบ — ยกลูกค้า ยอดเงิน และรายการมาให้
            </p>
          </div>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="relative">
            <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
            <input
              className="input ps-9"
              placeholder="ค้นหาเลขที่เอกสารหรือชื่อลูกค้า…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {quotations === null ? (
            <div className="space-y-2">
              <div className="skeleton h-14" />
              <div className="skeleton h-14" />
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-6 text-center text-sm text-[var(--color-ink-muted)] space-y-1">
              {loadError ? (
                <p className="text-[var(--color-danger)]">{loadError}</p>
              ) : (
                <>
                  <p>ไม่พบใบเสนอราคาที่ยืนยันแล้ว หรือใบแจ้งหนี้ที่ส่งให้ลูกค้าแล้ว</p>
                  {/* แยกให้ชัดระหว่าง "ไม่มีใบในระบบ" กับ "มีแต่สิทธิ์ไม่ถึง" —
                      สองอย่างนี้วิธีแก้คนละทางกัน */}
                  {scope?.outsideScope > 0 ? (
                    <p className="text-[var(--color-warn)]">
                      มีเอกสารที่เปิดออเดอร์ได้อีก {scope.outsideScope} ใบ แต่อยู่ในบริษัทที่สิทธิ์ของคุณ
                      ไม่ครอบถึง — ให้เจ้าของระบบตั้งสิทธิ์ &ldquo;ดูเอกสารขาย&rdquo; และ
                      &ldquo;จัดการหม้อโปรด&rdquo; เป็น &ldquo;ทุกบริษัท&rdquo; ที่แท็บบัญชีและสิทธิ์
                    </p>
                  ) : null}
                </>
              )}
            </div>
          ) : (
            <ul className="space-y-1.5">
              {filtered.map((quotation) => {
                const on = picked.some((d) => d.id === quotation.id);
                return (
                  <li key={quotation.id}>
                    <button
                      type="button"
                      disabled={quotation.used && !on}
                      onClick={() => toggle(quotation)}
                      aria-pressed={on}
                      className={`w-full text-start rounded-xl border p-3 transition-colors ${
                        on
                          ? 'border-[var(--color-brand)] bg-[var(--color-brand)]/5'
                          : quotation.used
                            ? 'border-[var(--color-line)] opacity-50 cursor-not-allowed'
                            : 'border-[var(--color-line)] hover:border-[var(--color-brand)]'
                      }`}
                    >
                      <span className="flex items-center justify-between gap-3">
                        <span className="font-medium tnum flex items-center gap-1.5">
                          {quotation.quotationNumber}
                          {/* ออเดอร์จะถูกเปิดในนามบริษัทที่ออกใบ — ต้องเห็นตอนเลือก */}
                          {scope?.companyCount > 1 && quotation.company ? (
                            <span className="badge badge-neutral">{quotation.company.code}</span>
                          ) : null}
                          {/* ชนิดเอกสารต่างกันมีความหมายต่างกัน — ใบแจ้งหนี้แปลว่า
                              เรียกเก็บเงินไปแล้ว ไม่ใช่แค่เสนอราคา */}
                          <span
                            className={`badge ${quotation.docType === 'invoice' ? 'badge-warn' : 'badge-neutral'}`}
                          >
                            {quotation.docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสนอราคา'}
                          </span>
                        </span>
                        <span className="tnum font-semibold">
                          {formatBaht(quotation.totalAmount, { decimals: 0 })}
                        </span>
                      </span>
                      <span className="mt-1 flex items-center justify-between gap-3 text-xs text-[var(--color-ink-muted)]">
                        <span className="truncate">
                          {quotation.customer?.displayName || quotation.customer?.fullName}
                          {quotation.items.length ? ` · ${quotation.items.length} รายการ` : ''}
                          {quotation.requiredDeposit
                            ? ` · มัดจำ ${formatBaht(quotation.requiredDeposit, { decimals: 0 })}`
                            : ''}
                        </span>
                        <span className="whitespace-nowrap">
                          {quotation.eventDate ? formatDateTh(quotation.eventDate) : 'ยังไม่ระบุวัน'}
                          {quotation.used ? ' · เปิดออเดอร์แล้ว' : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {/* สรุปสิ่งที่เลือกไว้ ต้องเห็นตลอดเพราะรายการยาวจนเลื่อนแล้วลืมว่าติ๊กอะไรไป */}
          {picked.length > 0 ? (
            <div className="rounded-xl border border-[var(--color-brand)]/40 bg-[var(--color-brand)]/5 p-3 text-sm">
              <p className="font-medium">
                เลือกไว้ {picked.length} ใบ · รวม{' '}
                <span className="tnum">
                  {formatBaht(
                    picked.reduce((sum, d) => sum + Number(d.totalAmount ?? 0), 0),
                    { decimals: 0 }
                  )}
                </span>
              </p>
              <p className="mt-0.5 text-xs text-[var(--color-ink-muted)]">
                {picked.map((d) => d.quotationNumber).join(', ')}
              </p>
            </div>
          ) : null}

          <button
            type="button"
            className="btn btn-primary w-full"
            disabled={picked.length === 0}
            onClick={confirm}
          >
            ใช้ {picked.length} ใบนี้ → กรอกรายละเอียดออเดอร์
          </button>
        </div>
      </div>
    </div>
  );
}

/** วันเดียวกันไหม — คอลัมน์ @db.Date มาเป็น ISO เที่ยงคืน UTC เทียบสิบตัวแรกพอ */
function sameDay(a, b) {
  return String(a).slice(0, 10) === String(b).slice(0, 10);
}
