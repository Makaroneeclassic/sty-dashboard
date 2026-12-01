'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  X,
  LoaderCircle,
  PackageMinus,
  Pencil,
  Trash2,
  Undo2,
  Plus,
  Ban,
  Circle,
  CircleCheck,
  TriangleAlert,
} from 'lucide-react';
import { formatBaht, formatDateTh, formatDateTimeTh } from '@/lib/thai';
import { ORDER_STATUSES } from '@/lib/catering-workflow';
import MaterialPicker from './MaterialPicker';
import OrderEditDialog from './OrderEditDialog';

const EMOJI = Object.fromEntries(ORDER_STATUSES.map((s) => [s.code, s.emoji]));

/**
 * รายละเอียดออเดอร์ — เปลี่ยนสถานะ รับชำระ ปิดงาน และดูต้นทุนจริง
 *
 * ปุ่มเปลี่ยนสถานะมาจากเซิร์ฟเวอร์ที่ตรวจสิทธิ์แล้ว (nextStatuses[].allowed)
 * ปุ่มที่ตำแหน่งของผู้ใช้กดไม่ได้จะถูกปิดพร้อมบอกเหตุผล ไม่ใช่ซ่อนไปเฉย ๆ —
 * คนครัวควรรู้ว่ามีขั้นตอนนี้อยู่ แต่ต้องให้หัวหน้ามากด
 */
export default function OrderPanel({ orderId, canManage, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null); // สถานะที่กำลังจะเปลี่ยนไป
  const [notes, setNotes] = useState('');
  const [tab, setTab] = useState('summary');
  /** เปิดกล่องแก้ไขออเดอร์อยู่ไหม */
  const [editing, setEditing] = useState(false);

  /**
   * `onClose` มาจากพ่อในรูป `onClose={() => setOpenOrder(null)}` ซึ่งเป็นฟังก์ชัน
   * ตัวใหม่ทุกครั้งที่พ่อ render — ถ้าใส่ไว้ใน dependency ของ load() ตัว load
   * จะเปลี่ยนตัวตนทุกรอบ แล้ว useEffect ด้านล่างจะยิงโหลดใหม่ตามไปด้วย
   *
   * หน้ารายการมี polling ทุก 30 วินาที (และ onChanged ก็ทำให้พ่อ render อีก)
   * ผลคือกล่องนี้โหลดใหม่เองเรื่อย ๆ หน้าจอกระพริบ และคนที่กำลังเลือกวัตถุดิบ
   * อยู่ในหน้าตัดสต๊อกถูกเด้งกลับออกมาก่อนจะกดยืนยันทัน
   *
   * เก็บไว้ใน ref แทน — ค่าล่าสุดเสมอโดยไม่ทำให้ load เปลี่ยนตัวตน
   */
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/catering/orders/${orderId}`);
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'โหลดออเดอร์ไม่สำเร็จ');
        closeRef.current?.();
        return;
      }
      setData(body);
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    load();
  }, [load]);

  async function act(payload, successFallback) {
    setBusy(true);
    try {
      const res = await fetch(`/api/catering/orders/${orderId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ทำรายการไม่สำเร็จ');
        return false;
      }
      toast.success(body.message ?? successFallback ?? 'เรียบร้อย');
      setPending(null);
      setNotes('');
      await load();
      onChanged?.();
      return true;
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const order = data?.order;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center overflow-y-auto p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="card w-full max-w-4xl my-8">
        <div className="card-header">
          <div className="min-w-0">
            <h3 className="card-title tnum">{order?.orderNumber ?? 'กำลังโหลด…'}</h3>
            {order ? (
              <p className="text-xs text-[var(--color-ink-muted)]">
                {order.customer?.displayName || order.customer?.fullName} ·{' '}
                {formatDateTh(order.eventDate)}
                {order.requiredByTime ? ` · ต้องการ ${order.requiredByTime.slice(0, 5)} น.` : ''}
                {order.deliveryDate && String(order.deliveryDate).slice(0, 10) !== String(order.eventDate ?? '').slice(0, 10)
                  ? ` · ส่ง ${formatDateTh(order.deliveryDate)}`
                  : ''}
              </p>
            ) : null}
          </div>
          <button
            className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
            onClick={onClose}
            aria-label="ปิด"
          >
            <X size={18} />
          </button>
        </div>

        <div className="card-body space-y-4">
          {loading ? (
            <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-6 justify-center">
              <LoaderCircle size={16} className="animate-spin" /> กำลังโหลด…
            </p>
          ) : !order ? null : (
            <>
              {/* ---- สถานะปัจจุบัน + ปุ่มเปลี่ยน ---- */}
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="badge"
                  style={{
                    background: `${order.currentStatus?.colorHex}1a`,
                    color: order.currentStatus?.colorHex,
                  }}
                >
                  {EMOJI[order.currentStatus?.code] ?? ''} {order.currentStatus?.nameTh}
                </span>
                <span className="text-xs text-[var(--color-ink-muted)]">
                  เปลี่ยนล่าสุด {formatDateTimeTh(order.statusChangedAt)}
                </span>
                {/* ใครเป็นคนเปิดออเดอร์นี้ — เวลามีคำถามเรื่องรายละเอียดงานจะได้รู้ว่าถามใคร */}
                <span className="text-xs text-[var(--color-ink-muted)]">
                  · เปิดโดย {order.createdByName ?? 'ไม่ทราบ'}
                </span>
                {canManage ? (
                  <button className="btn btn-ghost btn-sm ms-auto" onClick={() => setEditing(true)}>
                    <Pencil size={14} /> แก้ไขออเดอร์
                  </button>
                ) : null}
              </div>

              {/* ---- เหลืออะไรก่อนปิดออเดอร์ ----
                   แสดงเฉพาะตอน "จัดส่งแล้ว" เพราะเป็นช่วงเดียวที่ทั้งสองอย่างนี้
                   คือสิ่งที่ค้างอยู่จริง — ก่อนจัดส่งการตัดสต๊อกล่วงหน้าเป็นเรื่องปกติ
                   ของครัว ไม่ใช่งานค้าง */}
              {order.currentStatus?.code === 'delivered' && data.closing ? (
                <div className="rounded-xl border border-[var(--color-line)] p-3">
                  <p className="text-sm font-medium mb-2">
                    เหลืออีก {data.closing.items.filter((i) => !i.done).length} อย่างก่อนปิดออเดอร์
                  </p>
                  <ul className="space-y-1.5">
                    {data.closing.items.map((item) => (
                      <li key={item.key} className="flex items-start gap-2 text-sm">
                        {item.done ? (
                          <CircleCheck size={16} className="text-[var(--color-ok)] shrink-0 mt-0.5" />
                        ) : (
                          <Circle size={16} className="text-[var(--color-ink-muted)] shrink-0 mt-0.5" />
                        )}
                        <span className={item.done ? 'text-[var(--color-ink-muted)] line-through' : ''}>
                          {item.labelTh}
                          <span className="block text-xs text-[var(--color-ink-muted)] no-underline">
                            {item.hint}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
                    ทำครบทั้งสองอย่างแล้วระบบจะปิดออเดอร์ให้เอง และส่งแจ้งเตือนไปที่กลุ่มที่ตั้งไว้
                  </p>
                </div>
              ) : null}

              {canManage && data.nextStatuses?.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {data.nextStatuses.map((s) => (
                    <button
                      key={s.code}
                      className={`btn btn-sm ${
                        s.code === 'cancelled' ? 'btn-danger' : 'btn-secondary'
                      }`}
                      disabled={busy || !s.allowed}
                      title={
                        s.allowed
                          ? s.description
                          : 'ตำแหน่งของคุณไม่มีสิทธิ์เปลี่ยนเป็นสถานะนี้'
                      }
                      onClick={() => {
                        if (s.requiresNote) {
                          setPending(pending?.code === s.code ? null : s);
                        } else {
                          act({ action: 'status', toStatus: s.code });
                        }
                      }}
                    >
                      {EMOJI[s.code] ?? ''} {s.nameTh}
                    </button>
                  ))}
                </div>
              ) : null}

              {pending ? (
                <div className="field">
                  <label className="label" htmlFor="status-note">
                    เหตุผลที่เปลี่ยนเป็น &ldquo;{pending.nameTh}&rdquo;{' '}
                    <span className="text-[var(--color-danger)]">*</span>
                  </label>
                  <textarea
                    id="status-note"
                    className="textarea"
                    placeholder="อธิบายให้คนที่มาอ่านทีหลังเข้าใจว่าเกิดอะไรขึ้น"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                  <div className="flex justify-end gap-2 mt-2">
                    <button className="btn btn-ghost btn-sm" onClick={() => setPending(null)}>
                      ยกเลิก
                    </button>
                    <button
                      className="btn btn-primary btn-sm"
                      disabled={busy || !notes.trim()}
                      onClick={() =>
                        act({ action: 'status', toStatus: pending.code, notes: notes.trim() })
                      }
                    >
                      {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} ยืนยัน
                    </button>
                  </div>
                </div>
              ) : null}

              {/* ---- แท็บ ---- */}
              <div className="flex gap-1 border-b border-[var(--color-line)]">
                {[
                  { key: 'summary', label: 'สรุปยอด' },
                  { key: 'cost', label: `ต้นทุนจริง (${order.materialUsage.length})` },
                  { key: 'history', label: `ประวัติ (${order.statusHistory.length})` },
                ].map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTab(t.key)}
                    className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${
                      tab === t.key
                        ? 'border-[var(--color-brand)] text-[var(--color-brand)]'
                        : 'border-transparent text-[var(--color-ink-soft)]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {tab === 'summary' ? (
                <SummaryTab order={order} canManage={canManage} busy={busy} onAct={act} />
              ) : tab === 'cost' ? (
                <CostTab order={order} costTypes={data.costTypes} canManage={canManage} busy={busy} onAct={act} />
              ) : (
                <HistoryTab order={order} />
              )}
            </>
          )}
        </div>
      </div>

      {editing && order ? (
        <OrderEditDialog
          order={order}
          onClose={() => setEditing(false)}
          onSaved={() => {
            load();
            onChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}

// ---------- สรุปยอด --------------------------------------------------------

function SummaryTab({ order, canManage, busy, onAct }) {
  const [paying, setPaying] = useState(false);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('transfer');
  const [ref, setRef] = useState('');

  const outstanding = Number(order.outstandingAmount);
  /**
   * งานที่เปิดจากใบเสนอราคา — เงินรับที่เอกสารขาย ไม่ใช่ที่นี่
   *
   * ใบเสนอราคามีไทม์ไลน์การรับชำระและที่แนบหลักฐานอยู่แล้ว ถ้ารับเงินได้สองที่
   * ตัวเลขจะแยกกันเดินทันทีที่มีคนบันทึกผิดฝั่ง แล้วไม่มีใครรู้ว่าฝั่งไหนถูก
   * ที่นี่จึงแสดงอย่างเดียวและลิงก์ไปที่เอกสารให้ไปบันทึกที่ต้นทาง
   */
  const source = order.paymentSource ?? null;

  return (
    <div className="space-y-4">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>รายการ</th>
              <th className="num">จำนวน</th>
              <th>หน่วย</th>
              <th className="num">ราคา/หน่วย</th>
              <th className="num">รวม</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((i) => (
              <tr key={i.id}>
                <td>
                  <span className="font-medium">{i.itemName}</span>
                  {i.description ? (
                    <span className="block text-xs text-[var(--color-ink-muted)]">{i.description}</span>
                  ) : null}
                </td>
                <td className="num tnum">{Number(i.quantity)}</td>
                <td>{i.unitLabel}</td>
                <td className="num tnum">{formatBaht(i.unitPrice, { symbol: false })}</td>
                <td className="num tnum font-medium">{formatBaht(i.lineTotal, { symbol: false })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex justify-end">
        <dl className="w-full sm:w-72 space-y-1 text-sm">
          <Row label="รวมเป็นเงิน" value={formatBaht(order.subtotal)} />
          {Number(order.discountAmount) > 0 ? (
            <Row label="ส่วนลด" value={`− ${formatBaht(order.discountAmount)}`} />
          ) : null}
          {Number(order.vatAmount) > 0 ? (
            <Row label={`VAT ${Number(order.vatRate)}%`} value={formatBaht(order.vatAmount)} />
          ) : null}
          <div className="divider" />
          <Row
            label="ยอดรวม"
            value={<span className="font-semibold text-base">{formatBaht(order.totalAmount)}</span>}
          />
          <Row label="ชำระแล้ว" value={formatBaht(order.paidAmount)} />
          {source ? (
            <p className="text-xs text-[var(--color-ink-muted)] text-end">
              ตาม{' '}
              <Link
                href={`/sales/${source.documentId}`}
                className="text-[var(--color-brand)] hover:underline"
              >
                {source.docNumber}
              </Link>
            </p>
          ) : null}
          <Row
            label="คงค้าง"
            value={
              <span className={outstanding > 0 ? 'text-[var(--color-danger)] font-semibold' : 'text-[var(--color-ok)]'}>
                {outstanding > 0 ? formatBaht(outstanding) : 'ชำระครบแล้ว'}
              </span>
            }
          />
        </dl>
      </div>

      {source ? (
        <p className="text-xs text-[var(--color-ink-muted)]">
          รับชำระและแนบหลักฐานที่หน้าใบเสนอราคา{' '}
          <Link href={`/sales/${source.documentId}`} className="text-[var(--color-brand)] hover:underline">
            {source.docNumber}
          </Link>{' '}
          — ยอดที่แสดงที่นี่ดึงมาจากที่นั่นโดยตรง
        </p>
      ) : null}

      {canManage && !source && outstanding > 0 ? (
        paying ? (
          <div className="grid gap-3 sm:grid-cols-3 rounded-lg border border-[var(--color-line)] p-3">
            <div className="field mb-0">
              <label className="label">จำนวนเงินที่รับ</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                className="input tnum text-end"
                placeholder={String(outstanding)}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="field mb-0">
              <label className="label">วิธีชำระ</label>
              <select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="transfer">โอนเงิน</option>
                <option value="cash">เงินสด</option>
                <option value="promptpay">พร้อมเพย์</option>
                <option value="credit_card">บัตรเครดิต</option>
                <option value="other">อื่นๆ</option>
              </select>
            </div>
            <div className="field mb-0">
              <label className="label">เลขอ้างอิง</label>
              <input className="input" value={ref} onChange={(e) => setRef(e.target.value)} />
            </div>
            <div className="sm:col-span-3 flex justify-end gap-2">
              <button className="btn btn-ghost btn-sm" onClick={() => setPaying(false)}>
                ยกเลิก
              </button>
              <button
                className="btn btn-primary btn-sm"
                disabled={busy || !(Number(amount) > 0)}
                onClick={async () => {
                  const done = await onAct({
                    action: 'payment',
                    amount: Number(amount),
                    paymentMethod: method,
                    referenceNumber: ref,
                  });
                  if (done) {
                    setPaying(false);
                    setAmount('');
                    setRef('');
                  }
                }}
              >
                บันทึกการชำระ
              </button>
            </div>
          </div>
        ) : (
          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              setPaying(true);
              setAmount(String(outstanding));
            }}
          >
            รับชำระเงิน
          </button>
        )
      ) : null}
    </div>
  );
}

// ---------- ต้นทุนจริง -----------------------------------------------------

/** แถวแก้ต้นทุนอื่น — แก้ประเภท คำอธิบาย และจำนวนเงินในที่เดิม */
function CostEditRow({ cost, costTypes, busy, onCancel, onSave }) {
  const [form, setForm] = useState({
    costType: cost.costType,
    description: cost.description ?? '',
    amount: String(Number(cost.amount ?? 0)),
  });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <li className="grid gap-2 sm:grid-cols-[10rem_1fr_8rem_auto] items-center rounded-lg border border-[var(--color-brand)]/40 p-2">
      <select className="select" value={form.costType} onChange={set('costType')}>
        {Object.entries(costTypes).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <input
        className="input"
        placeholder="รายละเอียด"
        value={form.description}
        onChange={set('description')}
      />
      <input
        type="number"
        min="0"
        step="0.01"
        className="input tnum text-end"
        value={form.amount}
        onChange={set('amount')}
      />
      <span className="flex gap-1 justify-end">
        <button className="btn btn-ghost btn-sm" onClick={onCancel} disabled={busy}>
          ยกเลิก
        </button>
        <button
          className="btn btn-primary btn-sm"
          disabled={busy || !(Number(form.amount) >= 0)}
          onClick={() =>
            onSave({
              costType: form.costType,
              description: form.description,
              amount: Number(form.amount),
            })
          }
        >
          บันทึก
        </button>
      </span>
    </li>
  );
}

function CostTab({ order, costTypes, canManage, busy, onAct }) {
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ costType: 'transport', description: '', amount: '' });
  const [consuming, setConsuming] = useState(false);
  const [editingCost, setEditingCost] = useState(null);

  /** ลงค่าจัดส่งไปแล้วหรือยัง — ดูจากการมีรายการ ไม่ใช่จากยอด (0 บาทก็ถือว่าลงแล้ว) */
  const hasTransport = (order.otherCostRows ?? []).some((c) => c.costType === 'transport');

  const materialCost = Number(order.actualMaterialCost);
  const totalCost = Number(order.totalActualCost);
  const profit = Number(order.actualNetProfit);

  return (
    <div className="space-y-4">
      {order.finalizedAt ? (
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-sm text-[var(--color-ok)]">
            <CircleCheck size={15} /> ปิดงานและตัดสต๊อกแล้วเมื่อ {formatDateTimeTh(order.finalizedAt)}
          </p>
          {/*
            งานที่ปิดแล้วยังแก้ต้นทุนได้ แต่ต้องตั้งใจกด — ออเดอร์ปิดเองอัตโนมัติทันที
            ที่ตัดสต๊อกและใส่ค่าจัดส่งครบ คนที่เพิ่งตัดผิดจะไม่มีทางแก้เลยถ้าล็อกตายตัว
          */}
          {canManage ? (
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => setConsuming(true)}
              disabled={busy}
            >
              <PackageMinus size={14} /> ตัดสต๊อกเพิ่ม (งานปิดแล้ว)
            </button>
          ) : null}
        </div>
      ) : (
        <div className="rounded-xl border border-[var(--color-warn)]/40 bg-[var(--color-warn-soft)] p-3">
          <p className="flex items-start gap-2 text-sm text-[var(--color-warn)]">
            <TriangleAlert size={16} className="shrink-0 mt-0.5" />
            <span>
              {order.materialUsage.length === 0
                ? 'ยังไม่ได้ตัดสต๊อก — ต้นทุนวัตถุดิบจะเป็นศูนย์จนกว่าจะปิดงาน'
                : 'ตัดสต๊อกบางส่วนแล้ว — ยังเพิ่มวัตถุดิบที่ใช้เพิ่มได้จนกว่าจะปิดงาน'}
            </span>
          </p>
          {canManage ? (
            <button className="btn btn-primary btn-sm mt-2.5" onClick={() => setConsuming(true)} disabled={busy}>
              <PackageMinus size={14} /> ตัดสต๊อกสำหรับออเดอร์นี้
            </button>
          ) : null}
        </div>
      )}

      {consuming ? (
        <ConsumeDialog
          order={order}
          busy={busy}
          onClose={() => setConsuming(false)}
          onSubmit={async (materials) => {
            const done = await onAct({
              action: 'consume',
              materials,
              // ยืนยันแก้ต้นทุนของงานที่ปิดแล้ว — ฝั่งเซิร์ฟเวอร์ปฏิเสธถ้าไม่ส่งมา
              afterFinalize: Boolean(order.finalizedAt),
            });
            if (done) setConsuming(false);
          }}
        />
      ) : null}

      {order.materialUsage.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>วัตถุดิบ</th>
                <th>ล็อต</th>
                <th className="num">จำนวน</th>
                <th className="num">ต้นทุน/หน่วย</th>
                <th className="num">รวม</th>
                {canManage ? <th style={{ width: '2.5rem' }} /> : null}
              </tr>
            </thead>
            <tbody>
              {order.materialUsage.map((u) => (
                <tr key={u.id}>
                  <td className="font-medium">{u.material?.name}</td>
                  <td className="text-xs tnum">
                    {u.lot?.lotNumber}
                    {u.lot?.expiryDate ? (
                      <span className="block text-[var(--color-ink-muted)]">
                        หมดอายุ {formatDateTh(u.lot.expiryDate)}
                      </span>
                    ) : null}
                  </td>
                  <td className="num tnum">
                    {Number(u.quantityUsed)} {u.material?.baseUnit}
                  </td>
                  <td className="num tnum">{formatBaht(u.unitCostAtUse, { symbol: false })}</td>
                  <td className="num tnum font-medium">{formatBaht(u.totalCost, { symbol: false })}</td>
                  {canManage ? (
                    <td className="text-end">
                      {/* คืนของกลับล็อตเดิม — ตัดผิดจำนวนหรือผิดตัวแล้วแก้ได้
                          โดยไม่ต้องไปปรับยอดล็อตด้วยมือ (ซึ่งไม่แก้ต้นทุนออเดอร์ให้) */}
                      <button
                        className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                        disabled={busy}
                        title={`ยกเลิกการเบิก — คืน ${Number(u.quantityUsed)} ${u.material?.baseUnit} กลับล็อต ${u.lot?.lotNumber}`}
                        onClick={() => {
                          if (
                            !confirm(
                              `คืน ${u.material?.name} ${Number(u.quantityUsed)} ${u.material?.baseUnit} กลับเข้าล็อต ${u.lot?.lotNumber}?`
                            )
                          ) {
                            return;
                          }
                          onAct({
                            action: 'reverseUsage',
                            usageId: u.id,
                            afterFinalize: Boolean(order.finalizedAt),
                          });
                        }}
                        aria-label="ยกเลิกการเบิกนี้"
                      >
                        <Undo2 size={14} />
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {order.otherCostRows?.length > 0 ? (
        <ul className="space-y-1.5 text-sm">
          {order.otherCostRows.map((c) =>
            editingCost === c.id ? (
              <CostEditRow
                key={c.id}
                cost={c}
                costTypes={costTypes}
                busy={busy}
                onCancel={() => setEditingCost(null)}
                onSave={async (patch) => {
                  const done = await onAct({ action: 'updateCost', costId: c.id, ...patch });
                  if (done) setEditingCost(null);
                }}
              />
            ) : (
              <li key={c.id} className="flex items-center gap-2">
                <span className="badge badge-neutral">{costTypes[c.costType] ?? c.costType}</span>
                <span className="flex-1 min-w-0 truncate">{c.description || '-'}</span>
                <span className="tnum">{formatBaht(c.amount, { symbol: false })}</span>
                {canManage ? (
                  <>
                    {/* แก้ในที่เดิม ไม่ใช่ลบแล้วเพิ่มใหม่ — ถ้าออเดอร์รอแค่ค่าจัดส่งอยู่
                        การลบทิ้งชั่วขณะจะทำให้เงื่อนไขปิดออเดอร์ไม่ครบแล้วเด้งกลับ */}
                    <button
                      className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-brand)]"
                      onClick={() => setEditingCost(c.id)}
                      disabled={busy}
                      aria-label="แก้ต้นทุนนี้"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                      onClick={() => onAct({ action: 'removeCost', costId: c.id })}
                      disabled={busy}
                      aria-label="ลบต้นทุนนี้"
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                ) : null}
              </li>
            )
          )}
        </ul>
      ) : null}

      {canManage ? (
        adding ? (
          <div className="grid gap-3 sm:grid-cols-3 rounded-lg border border-[var(--color-line)] p-3">
            <div className="field mb-0">
              <label className="label">ประเภท</label>
              <select
                className="select"
                value={form.costType}
                onChange={(e) => setForm((f) => ({ ...f, costType: e.target.value }))}
              >
                {Object.entries(costTypes).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="field mb-0">
              <label className="label">คำอธิบาย</label>
              <input
                className="input"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>
            <div className="field mb-0">
              <label className="label">จำนวนเงิน</label>
              <input
                type="number"
                min="0"
                step="0.01"
                className="input tnum text-end"
                value={form.amount}
                onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-3 flex justify-end gap-2">
              <button className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>
                ยกเลิก
              </button>
              <button
                className="btn btn-primary btn-sm"
                disabled={busy || !(Number(form.amount) >= 0)}
                onClick={async () => {
                  const done = await onAct({ action: 'addCost', ...form, amount: Number(form.amount) });
                  if (done) {
                    setAdding(false);
                    setForm({ costType: 'transport', description: '', amount: '' });
                  }
                }}
              >
                เพิ่มต้นทุน
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-secondary btn-sm" onClick={() => setAdding(true)}>
              <Plus size={14} /> เพิ่มต้นทุนอื่น
            </button>

            {/*
              ทางลัดสำหรับงานที่ไม่มีค่าจัดส่งจริง ๆ (ลูกค้ามารับเอง · ส่งเอง)
              ระบบถือว่า "ยังไม่ใส่ค่าจัดส่ง" จากการที่ยังไม่มีรายการค่าขนส่ง ไม่ใช่จาก
              ยอดเป็นศูนย์ — งานพวกนี้จึงค้างเป็นแถวแดงตลอดไปถ้าไม่มีทางบอกว่า "ไม่มี"
              และการให้ไปกดเพิ่มต้นทุนแล้วพิมพ์ 0 เองก็ไม่มีใครเดาออกว่าต้องทำแบบนั้น
            */}
            {!hasTransport ? (
              <button
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={() =>
                  onAct({
                    action: 'addCost',
                    costType: 'transport',
                    description: 'ไม่มีค่าจัดส่ง',
                    amount: 0,
                  })
                }
                title="บันทึกว่างานนี้ไม่มีค่าจัดส่ง — ออเดอร์จะไม่ค้างอยู่ในรายการที่ต้นทุนไม่ครบ"
              >
                <Ban size={14} /> ไม่มีค่าจัดส่ง
              </button>
            ) : null}
          </div>
        )
      ) : null}

      <div className="flex justify-end">
        <dl className="w-full sm:w-72 space-y-1 text-sm">
          <Row label="ต้นทุนวัตถุดิบ" value={formatBaht(materialCost)} />
          <Row label="ค่าขนส่ง" value={formatBaht(order.transportCost)} />
          <Row label="ต้นทุนอื่น" value={formatBaht(order.otherCosts)} />
          <div className="divider" />
          <Row label="ต้นทุนรวม" value={formatBaht(totalCost)} />
          <Row label="ยอดขาย" value={formatBaht(order.totalAmount)} />
          <Row
            label="กำไรสุทธิ"
            value={
              <span
                className={`font-semibold ${profit >= 0 ? 'text-[var(--color-ok)]' : 'text-[var(--color-danger)]'}`}
              >
                {formatBaht(profit)}
                {Number(order.totalAmount) > 0 ? (
                  <span className="text-xs font-normal text-[var(--color-ink-muted)]">
                    {' '}
                    ({Math.round((profit / Number(order.totalAmount)) * 100)}%)
                  </span>
                ) : null}
              </span>
            }
          />
        </dl>
      </div>
    </div>
  );
}

// ---------- ประวัติ --------------------------------------------------------

function HistoryTab({ order }) {
  return (
    <ul className="space-y-2.5">
      {order.statusHistory.map((h) => (
        <li key={h.id} className="flex items-start gap-2.5">
          <span className="w-2 h-2 rounded-full bg-[var(--color-brand)] mt-1.5 shrink-0" />
          <div className="min-w-0 flex-1 text-sm">
            <p>
              {h.fromStatus ? (
                <>
                  <span className="text-[var(--color-ink-muted)]">{h.fromStatus.nameTh}</span> →{' '}
                </>
              ) : null}
              <span className="font-medium">{h.toStatus?.nameTh}</span>
            </p>
            {h.notes ? <p className="text-[var(--color-ink-soft)]">{h.notes}</p> : null}
            <p className="text-xs text-[var(--color-ink-muted)]">
              {h.changedBy ?? 'ระบบ'} · {formatDateTimeTh(h.createdAt)}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

// ---------- ตัดสต๊อกเข้าออเดอร์ ----------------------------------------------

/**
 * เลือกวัตถุดิบและจำนวนที่ใช้กับออเดอร์นี้ แล้วตัดออกจากคลังทันที
 *
 * ตัดได้หลายรอบจนกว่าจะปิดงาน — ครัวเบิกของเพิ่มระหว่างทำอาหารเป็นเรื่องปกติ
 * ระบบหยิบล็อตแบบ FEFO ให้เอง และบันทึกต้นทุน ณ เวลาที่เบิกไว้กับออเดอร์
 * ราคาซื้อรอบใหม่จึงไม่ย้อนไปเปลี่ยนกำไรของงานนี้
 */
function ConsumeDialog({ order, busy, onClose, onSubmit }) {
  const [rows, setRows] = useState([]);

  const valid = rows.length > 0 && rows.every((r) => Number(r.quantity) > 0);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-xl max-h-[85dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-start justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div>
            <h3 className="font-semibold">ตัดสต๊อกสำหรับ {order.orderNumber}</h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              เลือกวัตถุดิบที่ใช้จริงกับงานนี้ — ต้นทุนจะถูกบันทึกเข้าออเดอร์ทันที
            </p>
          </div>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5">
          {/* ส่งวันงานไปด้วย — ของที่ยังดีอยู่ ณ วันทำอาหารเบิกได้แม้วันนี้จะเลย
              วันหมดอายุแล้ว ตัวเลขบนหน้าจอจึงต้องคิดด้วยวันเดียวกับฝั่งเซิร์ฟเวอร์ */}
          <MaterialPicker
            rows={rows}
            onChange={setRows}
            asOfDate={String(order.deliveryDate ?? order.eventDate ?? '').slice(0, 10) || null}
          />
        </div>

        <div className="sticky bottom-0 flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)] bg-[var(--color-surface)]">
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ยกเลิก
          </button>
          <button
            className="btn btn-primary btn-sm"
            disabled={busy || !valid}
            onClick={() => onSubmit(rows.map((r) => ({ materialId: r.materialId, quantity: Number(r.quantity) })))}
          >
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <PackageMinus size={14} />}
            ตัดสต๊อก {rows.length > 0 ? `${rows.length} รายการ` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[var(--color-ink-muted)]">{label}</dt>
      <dd className="tnum">{value}</dd>
    </div>
  );
}
