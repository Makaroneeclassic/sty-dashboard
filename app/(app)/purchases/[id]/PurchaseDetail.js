'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { ArrowLeft, LoaderCircle, Pencil, Trash2, TriangleAlert } from 'lucide-react';
import { apiJson } from '@/components/ShopKit';
import { PURCHASE_STATUS, PURCHASE_PAY_METHODS, PURCHASE_PAY_LABELS, summarisePurchase } from '@/lib/goods-receipt';
import PurchaseBillFiles from '@/components/PurchaseBillFiles';

const money = (n) => Number(n ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const d = (v) => (v ? new Date(v).toLocaleDateString('th-TH', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const VAT_LABEL = { exclusive: 'ราคาไม่รวม VAT', inclusive: 'ราคารวม VAT', none: 'ไม่มี VAT' };

export default function PurchaseDetail({ doc, canManage, canPay }) {
  const router = useRouter();
  const owe = Math.round((Number(doc.grandTotal) - Number(doc.paidAmount)) * 100) / 100;
  const cancelled = doc.status === 'cancelled';
  const [pay, setPay] = useState({ amount: owe > 0 ? String(owe) : '', method: 'transfer', reference: '', paidAt: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date()) });
  const [busy, setBusy] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [editing, setEditing] = useState(false);
  const canEditItems = canManage && !cancelled && !doc.sourceSystem;
  const isoDay = (v) => (v ? new Date(v).toISOString().slice(0, 10) : '');
  const [details, setDetails] = useState({ dueDate: isoDay(doc.dueDate), payToAccount: doc.payToAccount ?? '' });
  const detailsChanged = details.dueDate !== isoDay(doc.dueDate) || details.payToAccount !== (doc.payToAccount ?? '');
  const editableDetails = canManage && !cancelled && doc.status !== 'paid';
  const daysLeft = doc.dueDate && owe > 0 && !cancelled
    ? Math.round((new Date(isoDay(doc.dueDate)) - new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date()))) / 86_400_000)
    : null;

  async function call(url, init, okMsg) {
    setBusy(true);
    try {
      await apiJson(await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init }));
      toast.success(okMsg);
      router.refresh();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/purchases" className="btn btn-ghost btn-sm px-2" aria-label="กลับ"><ArrowLeft size={16} /></Link>
        <h1 className="text-xl font-semibold tnum">{doc.docNumber}</h1>
        <span className={`badge ${PURCHASE_STATUS[doc.status]?.tone}`}>{PURCHASE_STATUS[doc.status]?.label}</span>
        {doc.sourceSystem ? <span className="badge badge-neutral">ข้อมูลเก่าจาก ProMaxx</span> : null}
      </div>

      <div className="card">
        <div className="card-body grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm">
          <Info label="ผู้จำหน่าย" value={doc.supplierName} sub={doc.supplierTaxId ? `เลขภาษี ${doc.supplierTaxId}` : null} />
          <Info label="บิลผู้จำหน่าย" value={doc.supplierInvoiceNo ?? '—'} sub={doc.supplierInvoiceDate ? `ลงวันที่ ${d(doc.supplierInvoiceDate)}` : null} />
          <Info label="วันที่รับของ" value={d(doc.issueDate)} sub={doc.paymentTerm === 'credit' ? `ครบกำหนด ${d(doc.dueDate)}` : doc.paymentTerm === 'tax_only' ? 'ใบกำกับภาษีอย่างเดียว (ไม่นับเป็นยอดซื้อ)' : 'จ่ายเงินสด'} />
          <Info label="ยอดตามบิล" value={money(doc.grandTotal)} sub={owe > 0 && !cancelled ? `ค้างจ่าย ${money(owe)}` : VAT_LABEL[doc.vatMode]} />
        </div>
      </div>

      {/* ---- กำหนดชำระ + บัญชีที่ต้องโอนจ่าย ---- */}
      {doc.paymentTerm === 'credit' || doc.payToAccount || editableDetails ? (
        <div className="card">
          <div className="card-body grid gap-3 sm:grid-cols-[12rem_1fr_auto] items-end text-sm">
            {doc.paymentTerm === 'credit' ? (
              <label className="block">
                <span className="text-xs text-[var(--color-ink-muted)]">วันที่ครบกำหนดชำระ</span>
                {editableDetails ? (
                  <input type="date" className="input h-9 mt-1" min={isoDay(doc.issueDate)} value={details.dueDate} onChange={(e) => setDetails((x) => ({ ...x, dueDate: e.target.value }))} />
                ) : (
                  <span className="block mt-1 font-medium">{d(doc.dueDate)}</span>
                )}
                {daysLeft != null ? (
                  <span className={`badge mt-1 ${daysLeft <= 0 ? 'badge-danger' : daysLeft <= 7 ? 'badge-warn' : 'badge-neutral'}`}>
                    {daysLeft < 0 ? `เลยกำหนด ${-daysLeft} วัน` : daysLeft === 0 ? 'ครบกำหนดวันนี้' : `อีก ${daysLeft} วัน`}
                  </span>
                ) : null}
              </label>
            ) : (
              <span />
            )}
            <label className="block">
              <span className="text-xs text-[var(--color-ink-muted)]">บัญชีที่ต้องโอนจ่าย</span>
              {editableDetails ? (
                <input
                  className="input h-9 mt-1"
                  placeholder="ธนาคาร · เลขบัญชี · ชื่อบัญชี"
                  value={details.payToAccount}
                  maxLength={200}
                  onChange={(e) => setDetails((x) => ({ ...x, payToAccount: e.target.value }))}
                />
              ) : (
                <span className="block mt-1 font-medium tnum">{doc.payToAccount ?? '—'}</span>
              )}
            </label>
            {editableDetails && detailsChanged ? (
              <button
                type="button"
                className="btn btn-primary btn-sm h-9"
                disabled={busy}
                onClick={() =>
                  call(
                    `/api/purchases/${doc.id}`,
                    {
                      method: 'PATCH',
                      body: JSON.stringify({ action: 'details', ...(doc.paymentTerm === 'credit' ? { dueDate: details.dueDate } : {}), payToAccount: details.payToAccount }),
                    },
                    'บันทึกแล้ว'
                  )
                }
              >
                บันทึก
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {editing ? (
        <EditItems
          doc={doc}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            router.refresh();
          }}
        />
      ) : (
      <div className="card">
        {canEditItems ? (
          <div className="card-header flex items-center justify-between gap-2">
            <h3 className="card-title">รายการที่รับ</h3>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}>
              <Pencil size={14} /> แก้ไขจำนวน / ราคา
            </button>
          </div>
        ) : null}
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>สินค้า</th>
                <th className="text-end">จำนวน</th>
                <th className="text-end">ราคา/หน่วย</th>
                <th className="text-end hidden sm:table-cell">ส่วนลด</th>
                <th className="text-end">รวม</th>
                <th className="text-end hidden md:table-cell">ต้นทุนเข้าคลัง</th>
              </tr>
            </thead>
            <tbody>
              {doc.items.map((it) => (
                <tr key={it.id}>
                  <td>
                    <div>{it.name}</div>
                    <div className="text-xs tnum text-[var(--color-ink-muted)]">{it.item?.sku}</div>
                  </td>
                  <td className="text-end tnum">{Number(it.quantity).toLocaleString('th-TH')} {it.unitLabel}</td>
                  <td className="text-end tnum">{money(it.unitPrice)}</td>
                  <td className="text-end tnum hidden sm:table-cell">{Number(it.discountAmount) ? money(it.discountAmount) : '—'}</td>
                  <td className="text-end tnum">{money(it.lineTotal)}</td>
                  <td className="text-end tnum hidden md:table-cell text-[var(--color-ink-muted)]">{it.unitCost != null ? money(it.unitCost) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card-body border-t border-[var(--color-line)] text-sm tnum space-y-1 max-w-xs ms-auto">
          <Row label="รวม" value={money(doc.subtotal)} />
          {Number(doc.discountAmount) ? <Row label="ส่วนลด" value={`-${money(doc.discountAmount)}`} /> : null}
          {Number(doc.vatAmount) ? <Row label={`ฐานภาษี / VAT ${Number(doc.vatRate)}%`} value={`${money(doc.vatBase)} / ${money(doc.vatAmount)}`} /> : null}
          <Row label="ยอดตามบิล" value={money(doc.grandTotal)} bold />
        </div>
      </div>
      )}

      <PurchaseBillFiles documentId={doc.id} />

      <div className="card">
        <div className="card-header"><h3 className="card-title">การจ่ายเงิน</h3></div>
        <div className="card-body space-y-3">
          {doc.payments.length === 0 ? <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่มีการจ่าย</p> : null}
          {doc.payments.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2 text-sm">
              <span>
                {d(p.paidAt)} · {PURCHASE_PAY_LABELS[p.method] ?? p.method}
                {p.reference ? ` · ${p.reference}` : ''}
              </span>
              <span className="flex items-center gap-2 tnum">
                {money(p.amount)}
                {canPay && !cancelled ? (
                  <button type="button" className="btn btn-ghost btn-sm px-2" disabled={busy} onClick={() => call(`/api/purchases/${doc.id}/payments?paymentId=${p.id}`, { method: 'DELETE' }, 'ลบรายการจ่ายแล้ว')} aria-label="ลบรายการจ่าย">
                    <Trash2 size={13} />
                  </button>
                ) : null}
              </span>
            </div>
          ))}
          {canPay && !cancelled && owe > 0 ? (
            <div className="flex flex-wrap items-end gap-2 border-t border-[var(--color-line)] pt-3">
              <input type="number" min="0" step="0.01" className="input h-9 w-32 text-end tnum" value={pay.amount} onChange={(e) => setPay((s) => ({ ...s, amount: e.target.value }))} />
              <select className="select h-9 w-32" value={pay.method} onChange={(e) => setPay((s) => ({ ...s, method: e.target.value }))}>
                {Object.entries(PURCHASE_PAY_METHODS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
              <input type="date" className="input h-9 w-40" value={pay.paidAt} onChange={(e) => setPay((s) => ({ ...s, paidAt: e.target.value }))} />
              <input className="input h-9 flex-1 min-w-[8rem]" placeholder="อ้างอิง/เลขเช็ค" value={pay.reference} onChange={(e) => setPay((s) => ({ ...s, reference: e.target.value }))} />
              <button type="button" className="btn btn-primary btn-sm h-9" disabled={busy} onClick={() => call(`/api/purchases/${doc.id}/payments`, { method: 'POST', body: JSON.stringify(pay) }, 'บันทึกจ่ายเงินแล้ว')}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกจ่าย
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {doc.note ? <p className="text-sm text-[var(--color-ink-muted)] whitespace-pre-line">หมายเหตุ: {doc.note}</p> : null}
      {cancelled ? <p className="text-sm text-[var(--color-danger)]">ยกเลิกแล้ว: {doc.cancelReason}</p> : null}

      {canManage && !cancelled && !doc.sourceSystem ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {cancelling ? (
            <>
              <input className="input h-9 w-64" autoFocus placeholder="เหตุผลที่ยกเลิก" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
              <button type="button" className="btn btn-danger btn-sm" disabled={busy || !cancelReason.trim()} onClick={() => call(`/api/purchases/${doc.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'cancel', reason: cancelReason }) }, 'ยกเลิกแล้ว — สต็อกออกคืน')}>
                ยืนยันยกเลิกใบรับ
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCancelling(false)}>ไม่ยกเลิก</button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCancelling(true)}>ยกเลิกใบรับสินค้า</button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Info({ label, value, sub }) {
  return (
    <div>
      <div className="text-xs text-[var(--color-ink-muted)]">{label}</div>
      <div className="font-medium">{value}</div>
      {sub ? <div className="text-xs text-[var(--color-ink-muted)]">{sub}</div> : null}
    </div>
  );
}

function Row({ label, value, bold }) {
  return (
    <div className={`flex justify-between gap-4 ${bold ? 'font-semibold text-base' : ''}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

/**
 * แก้จำนวน / ราคา / ส่วนลดที่ลงผิดในใบรับสินค้า — แสดงเป็นการ์ดทีละรายการให้ใช้บนมือถือได้
 *
 * ยอดใหม่คำนวณด้วย summarisePurchase ตัวเดียวกับเซิร์ฟเวอร์ คนแก้จึงเห็นยอดที่จะบันทึกจริง
 * ก่อนกดบันทึก ถ้าแก้แล้วสต็อกติดลบ เซิร์ฟเวอร์ตอบ needsConfirm แล้วถามยืนยันอีกครั้ง
 */
function EditItems({ doc, onCancel, onSaved }) {
  const [lines, setLines] = useState(() =>
    doc.items.map((it) => ({
      id: it.id,
      name: it.name,
      sku: it.item?.sku ?? '',
      unitLabel: it.unitLabel,
      quantity: String(Number(it.quantity)),
      unitPrice: String(Number(it.unitPrice)),
      discountAmount: Number(it.discountAmount) ? String(Number(it.discountAmount)) : '',
      orig: { quantity: Number(it.quantity), unitPrice: Number(it.unitPrice), discountAmount: Number(it.discountAmount) },
    }))
  );
  const [billDiscount, setBillDiscount] = useState(Number(doc.discountAmount) ? String(Number(doc.discountAmount)) : '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState(null);

  const set = (id, key, value) => {
    setWarning(null);
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, [key]: value } : l)));
  };
  // ยอดใหม่โดยประมาณ — ใช้อัตรา VAT เดิมของใบ (ถอด/ไม่ถอดต้นทุนไม่กระทบยอดเงิน)
  const sum = summarisePurchase({
    items: lines.map((l) => ({ quantity: Number(l.quantity) || 0, unitPrice: Number(l.unitPrice) || 0, discountAmount: Number(l.discountAmount) || 0 })),
    discountAmount: Number(billDiscount) || 0,
    vatMode: doc.vatMode,
    vatRate: Number(doc.vatRate),
  });
  const diff = Math.round((sum.grandTotal - Number(doc.grandTotal)) * 100) / 100;

  async function save(confirmNegative = false) {
    setBusy(true);
    try {
      const res = await fetch(`/api/purchases/${doc.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'editItems',
          reason: reason.trim(),
          discountAmount: Number(billDiscount) || 0,
          confirmNegative,
          lines: lines.map((l) => ({ id: l.id, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountAmount: Number(l.discountAmount) || 0 })),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409 && body.needsConfirm) {
        setWarning(body.error);
        return;
      }
      if (!res.ok) {
        toast.error(body.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success('แก้ไขใบรับสินค้าแล้ว — สต็อกและยอดค้างจ่ายปรับตามแล้ว');
      onSaved();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">แก้ไขจำนวน / ราคา</h3>
      </div>
      <div className="card-body space-y-3">
        <ol className="space-y-3">
          {lines.map((l, index) => {
            const changed =
              Number(l.quantity) !== l.orig.quantity ||
              Number(l.unitPrice) !== l.orig.unitPrice ||
              (Number(l.discountAmount) || 0) !== l.orig.discountAmount;
            return (
              <li key={l.id} className={`rounded-lg border p-3 space-y-2 ${changed ? 'border-[var(--color-warn)]' : 'border-[var(--color-line)]'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-medium">{index + 1}. {l.name}</div>
                    <div className="text-xs tnum text-[var(--color-ink-muted)]">
                      {l.sku} · เดิม {l.orig.quantity.toLocaleString('th-TH')} {l.unitLabel} × {money(l.orig.unitPrice)}
                    </div>
                  </div>
                  {lines.length > 1 ? (
                    <button
                      type="button"
                      className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                      onClick={() => {
                        setWarning(null);
                        setLines((prev) => prev.filter((x) => x.id !== l.id));
                      }}
                      aria-label={`ลบ ${l.name} ออกจากใบ`}
                      title="ไม่ได้รับสินค้านี้ — ลบออกจากใบ"
                    >
                      <Trash2 size={15} />
                    </button>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                  <label className="block">
                    <span className="text-xs text-[var(--color-ink-muted)]">จำนวน ({l.unitLabel})</span>
                    <input type="number" inputMode="decimal" min="0" step="0.01" className="input tnum text-end" value={l.quantity} onChange={(e) => set(l.id, 'quantity', e.target.value)} />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[var(--color-ink-muted)]">ราคา/หน่วย</span>
                    <input type="number" inputMode="decimal" min="0" step="0.01" className="input tnum text-end" value={l.unitPrice} onChange={(e) => set(l.id, 'unitPrice', e.target.value)} />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[var(--color-ink-muted)]">ส่วนลด</span>
                    <input type="number" inputMode="decimal" min="0" step="0.01" className="input tnum text-end" placeholder="0.00" value={l.discountAmount} onChange={(e) => set(l.id, 'discountAmount', e.target.value)} />
                  </label>
                  <div className="text-end">
                    <span className="block text-xs text-[var(--color-ink-muted)]">รวม</span>
                    <span className="block py-2 font-semibold tnum">
                      {money((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) - (Number(l.discountAmount) || 0))}
                    </span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>

        <div className="grid gap-3 sm:grid-cols-2 items-start">
          <label className="block">
            <span className="text-xs text-[var(--color-ink-muted)]">ส่วนลดท้ายบิล</span>
            <input type="number" inputMode="decimal" min="0" step="0.01" className="input tnum text-end" placeholder="0.00" value={billDiscount} onChange={(e) => { setWarning(null); setBillDiscount(e.target.value); }} />
          </label>
          <div className="text-sm tnum space-y-1">
            <Row label="ยอดเดิม" value={money(doc.grandTotal)} />
            <Row label="ยอดใหม่" value={money(sum.grandTotal)} bold />
            {diff ? <Row label="ส่วนต่าง" value={`${diff > 0 ? '+' : ''}${money(diff)}`} /> : null}
          </div>
        </div>

        <label className="block">
          <span className="text-xs text-[var(--color-ink-muted)]">
            เหตุผลที่แก้ <span className="text-[var(--color-danger)]">*</span>
          </span>
          <input className="input" placeholder="เช่น ลงจำนวนผิดจากบิล / ราคาตามบิลจริง" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>

        <p className="text-xs text-[var(--color-ink-muted)]">
          บันทึกแล้วสต็อก ต้นทุนเฉลี่ย และยอดค้างจ่ายปรับตามให้อัตโนมัติ
          {doc.paymentTerm === 'cash' ? ' · ใบเงินสด: ยอดจ่ายเปลี่ยนตามยอดใหม่' : ''}
        </p>

        {warning ? (
          <div className="rounded-lg border border-[var(--color-warn)] p-3 text-sm space-y-2">
            <p className="flex items-start gap-2">
              <TriangleAlert size={15} className="shrink-0 mt-0.5 text-[var(--color-warn)]" /> {warning}
            </p>
            <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => save(true)}>
              ยืนยันบันทึก ทั้งที่สต็อกติดลบ
            </button>
          </div>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel} disabled={busy}>ยกเลิก</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy || !reason.trim() || !!warning} onClick={() => save(false)}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกการแก้ไข
          </button>
        </div>
      </div>
    </div>
  );
}
