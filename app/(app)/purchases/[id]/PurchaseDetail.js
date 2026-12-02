'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { ArrowLeft, LoaderCircle, Trash2 } from 'lucide-react';
import { apiJson } from '@/components/ShopKit';
import { PURCHASE_STATUS, PURCHASE_PAY_METHODS, PURCHASE_PAY_LABELS } from '@/lib/goods-receipt';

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

      <div className="card">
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
