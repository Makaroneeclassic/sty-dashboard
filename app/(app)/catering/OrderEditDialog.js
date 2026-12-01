'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FileText, LoaderCircle, Lock, Plus, Search, Trash2, X } from 'lucide-react';
import { formatBaht } from '@/lib/thai';

/**
 * แก้ไขออเดอร์ที่เปิดไปแล้ว
 *
 * ของจริงเปลี่ยนหลังเปิดออเดอร์ตลอด — ลูกค้าเพิ่มจำนวน เลื่อนวันส่ง หรือส่งใบแจ้งหนี้
 * รอบสองมาทีหลัง เดิมต้องยกเลิกแล้วเปิดใหม่ ซึ่งทำให้เลขออเดอร์ขาดและประวัติที่ผูกไว้
 * (ตัดสต๊อก ต้นทุน) หลุดหมด
 *
 * ส่งเฉพาะช่องที่แก้จริง เพราะฝั่งเซิร์ฟเวอร์ตัดสินจากการมีอยู่ของคีย์ว่าจะแตะฟิลด์ไหน
 */
export default function OrderEditDialog({ order, onClose, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [menus, setMenus] = useState([]);
  const [choices, setChoices] = useState(null);
  const [picking, setPicking] = useState(null);

  const base = {
    eventDate: iso(order.eventDate),
    deliveryDate: iso(order.deliveryDate),
    deliveryTime: order.deliveryTime ?? '',
    requiredByTime: order.requiredByTime ?? '',
    eventDescription: order.eventDescription ?? '',
    notes: order.notes ?? '',
  };
  const [form, setForm] = useState(base);
  const [items, setItems] = useState(() =>
    (order.items ?? []).map((i) => ({
      itemName: i.itemName ?? '',
      quantity: String(Number(i.quantity ?? 0)),
      unitLabel: i.unitLabel ?? 'ชุด',
      unitPrice: String(Number(i.unitPrice ?? 0)),
      menuId: i.menuId ?? null,
    }))
  );
  const [docIds, setDocIds] = useState(() => order.documentIds ?? []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    fetch('/api/catering/menus')
      .then((r) => r.json())
      .then((b) => setMenus(b.menus ?? []))
      .catch(() => setMenus([]));
    fetch(`/api/catering/quotations?jobId=${order.id}`)
      .then((r) => r.json())
      .then((b) => setChoices(b.quotations ?? []))
      .catch(() => setChoices([]));
  }, [order.id]);

  /**
   * ราคาล็อกเหมือนตอนเปิดออเดอร์จากเอกสาร — เหตุผลเดียวกัน
   * ยอดที่ตกลงกับลูกค้าอยู่บนเอกสาร ไม่ใช่สิ่งที่พิมพ์แก้ได้ในหน้านี้
   */
  const fromDocument = docIds.length > 0;
  const subtotal = items.reduce(
    (s, i) => s + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0),
    0
  );

  async function submit(event) {
    event.preventDefault();
    const filled = items.filter((i) => i.itemName.trim() && Number(i.quantity) > 0);
    if (filled.length === 0) {
      toast.error('ต้องมีรายการอาหารอย่างน้อย 1 รายการ');
      return;
    }
    if (fromDocument && filled.some((i) => !i.menuId)) {
      toast.error('ยังมีรายการที่ไม่ตรงกับเมนูในทะเบียน — กดที่ชื่อรายการเพื่อเลือกเมนู');
      return;
    }

    const patch = { action: 'update' };
    for (const key of Object.keys(base)) {
      if (form[key] !== base[key]) patch[key] = form[key];
    }
    if (JSON.stringify(items) !== JSON.stringify(order.__itemsSnapshot ?? null)) {
      patch.items = filled.map((i) => ({
        itemName: i.itemName,
        quantity: Number(i.quantity),
        unitLabel: i.unitLabel,
        unitPrice: Number(i.unitPrice) || 0,
        menuId: i.menuId,
      }));
    }
    if ([...docIds].sort().join(',') !== [...(order.documentIds ?? [])].sort().join(',')) {
      patch.documentIds = docIds;
    }
    // ออเดอร์ที่ปิดงานแล้วต้องยืนยัน — ฝั่งเซิร์ฟเวอร์ปฏิเสธถ้าไม่ส่งธงมา
    if (order.finalizedAt) patch.afterFinalize = true;

    setBusy(true);
    try {
      const res = await fetch(`/api/catering/orders/${order.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'บันทึกการแก้ไขแล้ว');
      onSaved?.();
      onClose();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-900/50 p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div className="min-w-0">
            <h3 className="font-semibold truncate">แก้ไขออเดอร์ {order.orderNumber}</h3>
            {order.finalizedAt ? (
              <p className="text-xs text-[var(--color-warn)]">
                ออเดอร์นี้ปิดงานแล้ว — การแก้จะเปลี่ยนตัวเลขที่สรุปไปแล้ว
              </p>
            ) : null}
          </div>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="วันที่ต้องการอาหาร" required>
              <input type="date" className="input" value={form.eventDate} onChange={set('eventDate')} required />
            </Field>
            <Field label="เวลาที่ต้องการ">
              <input type="time" className="input" value={form.requiredByTime} onChange={set('requiredByTime')} />
            </Field>
            <Field label="วันจัดส่ง" hint="เว้นไว้ = ส่งวันเดียวกับวันงาน">
              <input type="date" className="input" value={form.deliveryDate} onChange={set('deliveryDate')} />
            </Field>
            <Field label="เวลาจัดส่ง">
              <input type="time" className="input" value={form.deliveryTime} onChange={set('deliveryTime')} />
            </Field>
          </div>

          <Field label="ชื่องาน">
            <input className="input" value={form.eventDescription} onChange={set('eventDescription')} />
          </Field>

          {/* ---- รายการอาหาร ---- */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="label mb-0">รายการอาหาร</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() =>
                  setItems((p) => [
                    ...p,
                    { itemName: '', quantity: '1', unitLabel: 'ชุด', unitPrice: fromDocument ? '0' : '', menuId: null },
                  ])
                }
              >
                <Plus size={14} /> เพิ่มรายการเอง
              </button>
            </div>

            {fromDocument ? (
              <p className="hint flex items-start gap-1.5 mb-2">
                <Lock size={13} className="shrink-0 mt-0.5" />
                <span>
                  ราคาล็อกตามเอกสารที่ตกลงกับลูกค้าแล้ว — แก้ได้เฉพาะชื่อรายการและจำนวน
                  <span className="block text-[var(--color-warn)]">
                    โปรดเสนอราคาลูกค้าเพิ่มเติมหากมีค่าใช้จ่าย
                  </span>
                </span>
              </p>
            ) : null}

            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ minWidth: '14rem' }}>รายการ</th>
                    <th className="num" style={{ minWidth: '5rem' }}>จำนวน</th>
                    <th style={{ minWidth: '6rem' }}>หน่วย</th>
                    <th className="num" style={{ minWidth: '7rem' }}>ราคา/หน่วย</th>
                    <th className="num" style={{ minWidth: '7rem' }}>รวม</th>
                    <th style={{ width: '3rem' }} />
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, index) => {
                    const unmatched = fromDocument && !item.menuId;
                    return (
                      <tr key={index} className={unmatched ? 'ctr-row-warn' : undefined}>
                        <td>
                          <button
                            type="button"
                            className={`input w-full text-start truncate ${item.itemName ? '' : 'text-[var(--color-ink-muted)]'}`}
                            onClick={() => setPicking(index)}
                          >
                            {item.itemName || 'กดเพื่อเลือกเมนู'}
                          </button>
                          {item.menuId ? (
                            <span className="badge badge-ok mt-1">ผูกกับเมนูในทะเบียน</span>
                          ) : unmatched ? (
                            <span className="badge badge-danger mt-1 animate-pulse">
                              ยังไม่ตรงกับเมนู — กดเพื่อเลือก
                            </span>
                          ) : null}
                        </td>
                        <td>
                          <input
                            type="number" min="0" step="1"
                            className="input tnum text-end"
                            value={item.quantity}
                            onChange={(e) =>
                              setItems((p) => p.map((it, i) => (i === index ? { ...it, quantity: e.target.value } : it)))
                            }
                          />
                        </td>
                        <td>
                          <input
                            className="input"
                            value={item.unitLabel}
                            onChange={(e) =>
                              setItems((p) => p.map((it, i) => (i === index ? { ...it, unitLabel: e.target.value } : it)))
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="number" min="0" step="0.01"
                            className="input tnum text-end"
                            value={item.unitPrice}
                            disabled={fromDocument}
                            onChange={(e) =>
                              setItems((p) => p.map((it, i) => (i === index ? { ...it, unitPrice: e.target.value } : it)))
                            }
                          />
                        </td>
                        <td className="num tnum">
                          {formatBaht((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), { symbol: false })}
                        </td>
                        <td>
                          {items.length > 1 ? (
                            <button
                              type="button"
                              className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                              onClick={() => setItems((p) => p.filter((_, i) => i !== index))}
                              aria-label="ลบรายการ"
                            >
                              <Trash2 size={14} />
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-sm text-end mt-2 tnum">
              รวมก่อนส่วนลด <span className="font-semibold">{formatBaht(subtotal)}</span>
            </p>
          </div>

          {/* ---- เอกสารอ้างอิง ---- */}
          <Field
            label="อ้างอิงเอกสาร"
            hint="ใบเสนอราคาหรือใบแจ้งหนี้ของงานนี้ — เลือกได้มากกว่าหนึ่งใบถ้าเรียกเก็บหลายรอบ"
          >
            {choices === null ? (
              <p className="text-sm text-[var(--color-ink-muted)] flex items-center gap-2">
                <LoaderCircle size={14} className="animate-spin" /> กำลังโหลดรายการเอกสาร…
              </p>
            ) : choices.length === 0 ? (
              <p className="text-sm text-[var(--color-ink-muted)]">
                ไม่มีเอกสารที่เลือกได้ — ใบที่ยืนยันแล้วถูกใช้เปิดออเดอร์อื่นไปหมดแล้ว
              </p>
            ) : (
              <div className="max-h-52 overflow-y-auto rounded-lg border border-[var(--color-line)] divide-y divide-[var(--color-line)]">
                {choices.map((d) => (
                  <label
                    key={d.id}
                    className="flex items-start gap-2 p-2.5 text-sm cursor-pointer hover:bg-[var(--color-surface-muted)]"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={docIds.includes(d.id)}
                      onChange={() =>
                        setDocIds((prev) =>
                          prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id]
                        )
                      }
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <FileText size={13} className="text-[var(--color-ink-muted)]" />
                        <span className="font-medium tnum">{d.quotationNumber ?? d.docNumber}</span>
                        {d.mine ? <span className="badge badge-ok">ของออเดอร์นี้</span> : null}
                      </span>
                      <span className="block text-xs text-[var(--color-ink-muted)] truncate">
                        {d.customer?.displayName ?? d.customer?.fullName ?? d.customerName} ·{' '}
                        {formatBaht(Number(d.totalAmount ?? d.grandTotal ?? 0), { decimals: 0 })}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </Field>

          <Field label="หมายเหตุ">
            <textarea className="textarea" rows={2} value={form.notes} onChange={set('notes')} />
          </Field>
        </div>

        <div className="sticky bottom-0 flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)] bg-[var(--color-surface)]">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            ยกเลิก
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : null} บันทึกการแก้ไข
          </button>
        </div>

        {picking != null ? (
          <MenuPicker
            menus={menus}
            onClose={() => setPicking(null)}
            onPick={(menu) => {
              setItems((prev) =>
                prev.map((it, i) =>
                  i === picking
                    ? {
                        ...it,
                        itemName: menu.name,
                        menuId: menu.id,
                        unitLabel: menu.unitLabel ?? it.unitLabel,
                        // ราคายึดตามเอกสารเสมอเมื่อออเดอร์ผูกกับเอกสาร
                        unitPrice: fromDocument ? it.unitPrice : String(menu.unitPrice ?? it.unitPrice),
                      }
                    : it
                )
              );
              setPicking(null);
            }}
          />
        ) : null}
      </form>
    </div>
  );
}

/** ตัวเลือกเมนูพร้อมช่องค้นหา — ชุดเดียวกับตอนเปิดออเดอร์ */
function MenuPicker({ menus, onPick, onClose }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const filtered = q
    ? menus.filter((m) => `${m.name} ${m.category?.name ?? ''}`.toLowerCase().includes(q))
    : menus;

  return (
    <div className="fixed inset-0 z-[70] grid place-items-center bg-slate-900/50 p-4" onClick={onClose}>
      <div
        className="flex flex-col w-full max-w-lg max-h-[80dvh] rounded-2xl bg-[var(--color-surface)] shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--color-line)]">
          <h3 className="font-semibold">เลือกเมนู</h3>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>
        <div className="p-3 border-b border-[var(--color-line)]">
          <div className="relative">
            <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
            <input
              className="input ps-9"
              placeholder="พิมพ์ชื่อเมนูหรือหมวด…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--color-line)]">
          {filtered.length === 0 ? (
            <p className="p-4 text-sm text-[var(--color-ink-muted)]">ไม่พบเมนูที่ตรงกับคำค้น</p>
          ) : (
            filtered.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onPick(m)}
                className="w-full text-start px-4 py-2.5 hover:bg-[var(--color-surface-muted)]"
              >
                <span className="block font-medium">{m.name}</span>
                <span className="block text-xs text-[var(--color-ink-muted)] tnum">
                  {Number(m.unitPrice).toLocaleString('th-TH')} บาท/{m.unitLabel}
                  {m.category?.name ? ` · ${m.category.name}` : ''}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function Field({ label, hint, required, children }) {
  return (
    <div className="field">
      <label className="label">
        {label} {required ? <span className="text-[var(--color-danger)]">*</span> : null}
      </label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

/** วันที่จากฐานข้อมูล → ค่าของ <input type="date"> */
function iso(value) {
  return value ? String(value).slice(0, 10) : '';
}
