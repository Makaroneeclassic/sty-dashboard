'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  Ban, Banknote, CircleCheckBig, FileText, LoaderCircle, Minus, Pencil, Plus, Printer, ScanBarcode, Search, Trash2, Undo2, UserRound, X,
} from 'lucide-react';
import LookupInput, { ProductOption, PartnerOption } from '@/components/LookupInput';
import WarrantyPanel from '@/components/WarrantyPanel';
import useBarcodeScanner from '@/components/useBarcodeScanner';
import CameraScanButton from '@/components/CameraScanButton';
import { printSlip } from '@/components/slipPrinter';
import SlipPrinterSettings from '@/components/SlipPrinterSettings';
import { apiJson } from '@/components/ShopKit';
import { summariseDocument, BLANK_DATE_DOC_TYPES } from '@/lib/tax';
import { POS_BILL_TYPES, PAYMENT_METHODS, RECEIPT_CSS, WALK_IN_NAME, receiptHtml, taxInvoiceMissing } from '@/lib/pos';

/**
 * หน้าขายหน้าร้าน
 *
 * ออกแบบให้ใช้ได้ด้วยเครื่องยิง + คีย์บอร์ดล้วน: ยิงสินค้าได้ตลอดเวลา (ไม่ต้องคลิกช่องก่อน)
 * F2 = ไปช่องยิง · F9 = ชำระเงิน · Esc = ปิดหน้าต่างผลการขาย
 *
 * ยอดบนจอคำนวณด้วย summariseDocument ตัวเดียวกับเซิร์ฟเวอร์ — ตัวเลขที่พนักงานบอกลูกค้า
 * จึงตรงกับบิลที่พิมพ์ออกมาเสมอ
 */

const AUTO_PRINT_KEY = 'sty.pos.autoPrint';
const money = (n) => Number(n ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let lineSeq = 0;

export default function PosTerminal({ company, cashierName, canCreatePartner, canRefund, canVoid, showCost, fromQuotation = null, quotationNotice = null }) {
  const router = useRouter();
  // ใบเสนอราคาที่กำลังเปิดบิล (/pos?quotation=…) — รายการ ลูกค้า ส่วนลด และเงินมัดจำมาจากใบนั้น
  const [quote, setQuote] = useState(fromQuotation);
  const [notice, setNotice] = useState(quotationNotice);
  const [lines, setLines] = useState(() =>
    (fromQuotation?.lines ?? []).map((l, i) => ({ ...l, key: `q${i}`, lastPrice: null }))
  );
  const [partner, setPartner] = useState(fromQuotation?.partner ?? null);
  const [billType, setBillType] = useState(() =>
    fromQuotation?.suggestedBill && (POS_BILL_TYPES[fromQuotation.suggestedBill]?.tax ? company.vatRegistered : true)
      ? fromQuotation.suggestedBill
      : 'receipt'
  );
  // ขายเชื่อ: เว้นวันที่บนบิลไว้เขียนเอง
  const [hideDate, setHideDate] = useState(false);
  // แก้ไขบิล (quote.replacing) — เหตุผลที่บันทึกลงบิลเดิม/บิลใหม่
  const [replaceReason, setReplaceReason] = useState('ลูกค้าเพิ่มรายการ');
  const [billDiscount, setBillDiscount] = useState(fromQuotation?.discountAmount ? String(fromQuotation.discountAmount) : '');
  const [method, setMethod] = useState('cash');
  const [received, setReceived] = useState('');
  const [customer, setCustomer] = useState({ name: '', taxId: '', branch: '', address: '' });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [recent, setRecent] = useState([]);
  const [autoPrint, setAutoPrint] = useState(false);
  const [returning, setReturning] = useState(null); // บิลที่กำลังรับคืน
  const scanRef = useRef(null);
  const priceRefs = useRef(new Map());

  const bill = POS_BILL_TYPES[billType];

  useEffect(() => {
    setAutoPrint(localStorage.getItem(AUTO_PRINT_KEY) === '1');
  }, []);

  const loadRecent = useCallback(() => {
    fetch('/api/pos/sales')
      .then(apiJson)
      .then((d) => setRecent(d.docs))
      .catch(() => {});
  }, []);
  useEffect(() => loadRecent(), [loadRecent]);

  // ---- เพิ่มสินค้า -----------------------------------------------------------
  const addFromLookup = useCallback(
    (data) => {
      const it = data.item;
      const step = Number(data.qtyPerScan ?? 1) || 1;
      const last = partner?.useLastPrice && data.lastPrice ? Number(data.lastPrice.lastPrice) : null;
      const price = last ?? (Number(it.salePrice) > 0 ? Number(it.salePrice) : 0);
      let newKey = null;
      setLines((ls) => {
        const same = ls.find((l) => l.itemId === it.id && l.unitPrice === price);
        if (same) return ls.map((l) => (l === same ? { ...l, quantity: l.quantity + step } : l));
        newKey = `l${(lineSeq += 1)}`;
        return [
          ...ls,
          {
            key: newKey,
            itemId: it.id,
            sku: it.sku,
            name: it.name,
            unit: it.unit,
            salePrice: Number(it.salePrice) || 0,
            lastPrice: data.lastPrice ? Number(data.lastPrice.lastPrice) : null,
            unitCost: it.unitCost != null ? Number(it.unitCost) : null,
            unitPrice: price,
            quantity: step,
            discountAmount: 0,
            description: '',
          },
        ];
      });
      // สินค้าไม่มีราคา — พาไปช่องราคาทันที
      if (price <= 0) {
        toast(`${it.name} ยังไม่มีราคา — กรอกราคาขาย`, { icon: '✏️' });
        setTimeout(() => newKey && priceRefs.current.get(newKey)?.focus(), 50);
      }
    },
    [partner]
  );

  const lookup = useCallback(
    async (code) => {
      const text = String(code ?? '').trim();
      if (!text) return;
      try {
        const qs = new URLSearchParams({ code: text, ...(partner ? { partnerId: partner.id } : {}) });
        const res = await fetch(`/api/products/lookup?${qs}`);
        if (res.status === 404) {
          toast.error(`ไม่พบสินค้ารหัส ${text}`);
          return;
        }
        addFromLookup(await apiJson(res));
        if (scanRef.current) scanRef.current.value = '';
      } catch (err) {
        toast.error(err.message);
      }
    },
    [partner, addFromLookup]
  );

  useBarcodeScanner({ onScan: lookup, inputRef: scanRef, enabled: !result });

  const setLine = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  // ---- ยอดรวม ---------------------------------------------------------------
  // ตรงกับฝั่งเซิร์ฟเวอร์: ใบกำกับภาษีคิด VAT เสมอ · บิลอื่นตามที่ตั้งในข้อมูลบริษัท
  const chargeVat = company.vatRegistered && (bill.tax || company.receiptChargesVat);
  const sum = useMemo(
    () =>
      summariseDocument({
        items: lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, discountAmount: l.discountAmount })),
        discountAmount: Number(billDiscount) || 0,
        vatMode: chargeVat ? 'inclusive' : 'none',
        vatRate: chargeVat ? company.vatRate : 0,
      }),
    [lines, billDiscount, chargeVat, company.vatRate]
  );
  // เงินมัดจำที่รับไว้ที่ใบเสนอราคา หักจากยอดที่ต้องรับตอนนี้
  const deposit = quote ? Math.min(Number(quote.paidAmount) || 0, sum.grandTotal) : 0;
  const due = Math.round((sum.grandTotal - deposit) * 100) / 100;
  const receivedNum = method === 'cash' && received !== '' ? Number(received) : due;
  const change = Math.max(0, Math.round((receivedNum - due) * 100) / 100);
  const profit = showCost
    ? lines.reduce((s, l) => s + (l.unitCost != null ? l.quantity * (l.unitPrice - l.unitCost) - l.discountAmount : 0), 0) -
      (Number(billDiscount) || 0)
    : null;

  // ข้อมูลลูกค้าบนใบกำกับภาษี — ค่าเริ่มต้นจากคู่ค้าที่เลือก
  // ครั้งแรกที่เปิดจากใบเสนอราคา ใช้ชื่อ/ที่อยู่ที่พิมพ์ไว้บนใบเสนอราคา (ลูกค้าเห็นแบบนั้นมาแล้ว)
  const quoteCustomerPending = useRef(Boolean(fromQuotation));
  useEffect(() => {
    if (quoteCustomerPending.current) {
      quoteCustomerPending.current = false;
      const c = fromQuotation.customer;
      setCustomer({
        name: c.name || partner?.name || '',
        taxId: c.taxId || partner?.taxId || '',
        branch: c.branch || partner?.taxBranch || '',
        address: c.address || partner?.address || '',
      });
      return;
    }
    setCustomer({
      name: partner?.name ?? '',
      taxId: partner?.taxId ?? '',
      branch: partner?.taxBranch ?? '',
      address: partner?.address ?? '',
    });
  }, [partner]);
  const missingTax = bill.tax ? taxInvoiceMissing({ customerName: customer.name, customerTaxId: customer.taxId, customerAddress: customer.address }) : [];

  const blockers = [];
  if (!lines.length) blockers.push('ยังไม่มีสินค้า');
  if (lines.some((l) => !(l.unitPrice > 0))) blockers.push('มีรายการที่ยังไม่ใส่ราคา');
  if (bill.credit && !partner) blockers.push('ขายเชื่อต้องเลือกลูกค้า');
  if (missingTax.length) blockers.push(`ใบกำกับภาษีต้องมี ${missingTax.join(' · ')}`);
  if (!bill.credit && method === 'cash' && received !== '' && receivedNum < due) blockers.push('รับเงินไม่พอ');

  // ---- ชำระเงิน ---------------------------------------------------------------
  async function checkout() {
    if (busy || blockers.length) {
      if (blockers.length) toast.error(blockers[0]);
      return;
    }
    setBusy(true);
    try {
      const data = await apiJson(
        await fetch('/api/pos/sales', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            billType,
            partnerId: partner?.id ?? null,
            customer: bill.tax ? customer : undefined,
            lines: lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, unitPrice: l.unitPrice, discountAmount: l.discountAmount, description: l.description || undefined })),
            discountAmount: Number(billDiscount) || 0,
            payment: bill.credit ? undefined : { method, received: method === 'cash' ? received : undefined },
            quotationId: quote && !quote.replacing ? quote.id : undefined,
            replacesId: quote?.replacing ? quote.id : undefined,
            replaceReason: quote?.replacing ? replaceReason : undefined,
            hideIssueDate: hideDate && BLANK_DATE_DOC_TYPES.includes(bill.docType),
          }),
        })
      );
      setResult({ ...data, quotation: quote });
      if (quote) {
        // ออกบิลจากใบเสนอราคาแล้ว — ล้างลิงก์ใบเสนอราคาออกจาก URL ไม่ให้รีเฟรชแล้วเปิดซ้ำ
        setQuote(null);
        router.replace('/pos', { scroll: false });
      }
      if (autoPrint) printReceipt(data.doc, { received: data.received, change: data.change, deposit: data.depositApplied, depositLabel: data.replaced ? `ชำระแล้วในบิลเดิม ${data.replaced}` : undefined });
      setLines([]);
      setBillDiscount('');
      setReceived('');
      setPartner(null);
      setBillType('receipt');
      setHideDate(false);
      loadRecent();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  function printReceipt(doc, extra = {}) {
    const onError = (err) => toast.error(`พิมพ์สลิปไม่สำเร็จ: ${err.message}`);
    printSlip({ title: doc.docNumber, css: RECEIPT_CSS, body: receiptHtml(doc, { cashierName, ...extra }) }, { onError });
  }

  /**
   * พิมพ์สลิปจากหน้าจอหลังขาย — ดึงบิลใหม่ก่อน เพราะ QR ใบรับประกันขึ้นเมื่อแนบรูปแล้ว
   * (แนบในหน้าจอนี้หลังขายเสร็จ) · ดึงไม่ได้ก็พิมพ์จากข้อมูลที่มีอยู่
   */
  async function printLatest(doc, extra) {
    try {
      const { doc: fresh } = await apiJson(await fetch(`/api/pos/sales/${doc.id}`));
      printReceipt(fresh, extra);
    } catch {
      printReceipt(doc, extra);
    }
  }

  async function reprint(id) {
    try {
      const { doc } = await apiJson(await fetch(`/api/pos/sales/${id}`));
      printSlip(
        { title: doc.docNumber, css: RECEIPT_CSS, body: receiptHtml(doc, { cashierName: doc.createdBy?.fullName, reprint: true }) },
        { onError: (err) => toast.error(`พิมพ์สลิปไม่สำเร็จ: ${err.message}`) }
      );
    } catch (err) {
      toast.error(err.message);
    }
  }

  // คีย์ลัด
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'F9') {
        e.preventDefault();
        if (!result) checkout();
      } else if (e.key === 'F2') {
        e.preventDefault();
        scanRef.current?.focus();
      } else if (e.key === 'Escape' && result) {
        setResult(null);
        setTimeout(() => scanRef.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="space-y-4">
      {notice ? (
        <div className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm ${notice.tone === 'danger' ? 'border-[var(--color-danger)]/40 bg-[var(--color-danger-soft)]' : 'border-[var(--color-warn)]/40 bg-[var(--color-warn-soft)]'}`}>
          <span>{notice.text}</span>
          <span className="flex gap-2">
            {notice.link ? <Link href={notice.link.href} className="btn btn-ghost btn-sm border border-[var(--color-line)]">{notice.link.label}</Link> : null}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setNotice(null); router.replace('/pos', { scroll: false }); }}>ขายแบบปกติ</button>
          </span>
        </div>
      ) : null}

      {quote ? (
        <div className="rounded-xl border border-[var(--color-brand)]/40 bg-[var(--color-brand-soft)] px-4 py-3 space-y-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {quote.replacing ? (
              <span>
                กำลังแก้ไขบิล <Link href={`/sales/${quote.id}`} className="font-semibold underline tnum">{quote.docNumber}</Link>
                {' '}— เพิ่ม/แก้รายการ แล้วกดชำระ ระบบจะยกเลิกบิลเดิมและออกบิลใหม่ (เลขใหม่) ให้ · เก็บบิลเดิมคืนจากลูกค้า
              </span>
            ) : (
              <span>
                กำลังเปิดบิลจาก{quote.docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสนอราคา'}{' '}
                <Link href={`/sales/${quote.id}`} className="font-semibold underline tnum">{quote.docNumber}</Link>
                {' '}— ตรวจรายการ แก้จำนวน/ราคาได้ แล้วชำระเงินตามปกติ
              </span>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setQuote(null);
                setLines([]);
                setPartner(null);
                setBillDiscount('');
                router.replace('/pos', { scroll: false });
              }}
            >
              {quote.replacing ? 'ไม่แก้บิลนี้' : 'ยกเลิก ไม่เปิดบิลจากใบนี้'}
            </button>
          </div>
          {quote.replacing ? (
            <>
              {quote.paidAmount > 0 ? (
                <p>ลูกค้าจ่ายไว้ในบิลเดิมแล้ว <b className="tnum">{money(quote.paidAmount)}</b> บาท — รับเพิ่มเฉพาะส่วนต่าง</p>
              ) : null}
              <label className="flex flex-wrap items-center gap-2">
                <span>เหตุผลที่แก้</span>
                <input className="input h-8 flex-1 min-w-48" value={replaceReason} maxLength={300} onChange={(e) => setReplaceReason(e.target.value)} />
              </label>
            </>
          ) : quote.paidAmount > 0 ? (
            <p>รับเงิน{quote.docType === 'invoice' ? 'ตามใบแจ้งหนี้' : 'มัดจำ'}ไว้แล้ว <b className="tnum">{money(quote.paidAmount)}</b> บาท — ระบบหักจากยอดที่ต้องรับให้</p>
          ) : null}
          {quote.unlinked.length ? (
            <div className="rounded-lg bg-[var(--color-warn-soft)] px-3 py-2">
              <b>รายการใน{quote.docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสนอราคา'}ที่ยังไม่ได้ผูกสินค้า ({quote.unlinked.length})</b> — ไม่ได้ใส่ในบิลให้ ยิงหรือค้นสินค้าที่ตรงกันเพิ่มเอง:
              <ul className="mt-1 list-disc ps-5">
                {quote.unlinked.map((u, i) => (
                  <li key={i}>
                    {u.name} <span className="tnum text-[var(--color-ink-muted)]">· {u.quantity} {u.unitLabel} × {money(u.unitPrice)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[1fr_24rem]">
        {/* ---------------- ซ้าย: สินค้า ---------------- */}
        <div className="space-y-4 min-w-0">
          <div className="card">
            <div className="card-body space-y-2">
              <div className="flex items-center gap-2">
                <ScanBarcode size={20} className="text-[var(--color-brand)] shrink-0" />
                <input
                  ref={scanRef}
                  autoFocus
                  className="input h-11 flex-1 text-lg tnum"
                  placeholder="ยิงบาร์โค้ด หรือพิมพ์รหัสแล้วกด Enter (F2)"
                  autoComplete="off"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                      e.preventDefault();
                      lookup(e.currentTarget.value);
                    }
                  }}
                />
                {/* มือถือ/แท็บเล็ตที่ไม่มีเครื่องยิง — กล้องสแกนต่อเนื่อง ทีละชิ้นเข้าบิล */}
                <CameraScanButton onDetect={lookup} continuous className="btn btn-secondary h-11 px-3" title="สแกนด้วยกล้อง" />
                {/* เครื่องพิมพ์สลิปของเครื่องนี้ — หน้าต่าง Print หรือส่งตรงผ่าน QZ Tray */}
                <SlipPrinterSettings />
              </div>
              <ProductSearch onPick={(sku) => lookup(sku)} />
            </div>
          </div>

          <div className="card">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>สินค้า</th>
                    <th className="text-center w-36">จำนวน</th>
                    <th className="text-end w-32">ราคา/หน่วย</th>
                    <th className="text-end w-24 hidden md:table-cell">ส่วนลด</th>
                    <th className="text-end w-28">รวม</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {lines.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="text-center py-10 text-[var(--color-ink-muted)]">
                        ยิงบาร์โค้ดสินค้าเพื่อเริ่มบิล
                      </td>
                    </tr>
                  ) : (
                    lines.map((l) => (
                      <tr key={l.key}>
                        <td>
                          <div className="font-medium">{l.name}</div>
                          <div className="text-xs text-[var(--color-ink-muted)] tnum">
                            {l.sku}
                            {l.lastPrice != null ? ` · ราคาล่าสุดลูกค้านี้ ${money(l.lastPrice)}` : ''}
                            {l.salePrice > 0 && l.unitPrice !== l.salePrice ? ` · ราคาป้าย ${money(l.salePrice)}` : ''}
                          </div>
                          {/* รายละเอียดเพิ่มเติม — ขึ้นบนใบเสร็จ/ใบกำกับภาษีใต้ชื่อสินค้า (เลขเครื่อง สเปก หมายเหตุ) */}
                          <textarea
                            rows={1}
                            className="textarea mt-1 min-h-0 py-1 px-2 text-xs w-full resize-y"
                            placeholder="รายละเอียดเพิ่มเติม (ถ้ามี) เช่น เลขเครื่อง/S/N, สเปก"
                            value={l.description ?? ''}
                            maxLength={1000}
                            onChange={(e) => setLine(l.key, { description: e.target.value })}
                            onInput={(e) => {
                              e.currentTarget.style.height = 'auto';
                              e.currentTarget.style.height = `${e.currentTarget.scrollHeight + 2}px`;
                            }}
                          />
                        </td>
                        <td>
                          <div className="flex items-center justify-center gap-1">
                            <button type="button" className="btn btn-ghost btn-sm px-1.5" onClick={() => setLine(l.key, { quantity: Math.max(1, l.quantity - 1) })} aria-label="ลดจำนวน">
                              <Minus size={12} />
                            </button>
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              className="input h-8 w-16 text-center tnum"
                              value={l.quantity}
                              onChange={(e) => setLine(l.key, { quantity: Math.max(0, Number(e.target.value) || 0) })}
                            />
                            <button type="button" className="btn btn-ghost btn-sm px-1.5" onClick={() => setLine(l.key, { quantity: l.quantity + 1 })} aria-label="เพิ่มจำนวน">
                              <Plus size={12} />
                            </button>
                          </div>
                          <div className="text-center text-[10px] text-[var(--color-ink-muted)]">{l.unit}</div>
                        </td>
                        <td>
                          <input
                            ref={(el) => (el ? priceRefs.current.set(l.key, el) : priceRefs.current.delete(l.key))}
                            type="number"
                            min="0"
                            step="0.01"
                            className={`input h-8 text-end tnum ${l.unitPrice > 0 ? '' : 'border-[var(--color-danger)]'}`}
                            value={l.unitPrice || ''}
                            placeholder="ใส่ราคา"
                            onChange={(e) => setLine(l.key, { unitPrice: Math.max(0, Number(e.target.value) || 0) })}
                            onKeyDown={(e) => e.key === 'Enter' && scanRef.current?.focus()}
                          />
                        </td>
                        <td className="hidden md:table-cell">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            className="input h-8 text-end tnum"
                            value={l.discountAmount || ''}
                            onChange={(e) => setLine(l.key, { discountAmount: Math.max(0, Number(e.target.value) || 0) })}
                          />
                        </td>
                        <td className="text-end tnum font-medium">{money(l.quantity * l.unitPrice - l.discountAmount)}</td>
                        <td>
                          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="เอาออก">
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <RecentBills
            docs={recent}
            onReprint={reprint}
            canRefund={canRefund}
            canVoid={canVoid}
            onReturn={(d) => setReturning(d)}
            onChanged={loadRecent}
            onEdit={(d) => {
              // เปิดหน้าแก้บิล = ตะกร้าปัจจุบันถูกแทนที่ด้วยรายการของบิลนั้น
              if (lines.length && !window.confirm(`ตะกร้าที่ยิงไว้จะถูกล้าง แล้วโหลดรายการของบิล ${d.docNumber} มาแก้ — ทำต่อไหม?`)) return;
              // โหลดหน้าใหม่ทั้งหน้า — ตะกร้าเริ่มจากข้อมูลบิลนั้น (state เดิมไม่ค้าง)
              window.location.assign(`/pos?replace=${d.id}`);
            }}
          />
        </div>

        {/* ---------------- ขวา: ลูกค้า + ชำระเงิน ---------------- */}
        <div className="space-y-4">
          <div className="card">
            <div className="card-body space-y-3">
              <PartnerPicker value={partner} onChange={setPartner} canCreate={canCreatePartner} />

              <div className="grid grid-cols-2 gap-1.5">
                {Object.values(POS_BILL_TYPES)
                  .filter((b) => !b.tax || company.vatRegistered)
                  // เปิดจากใบแจ้งหนี้ = ลูกค้ามาจ่ายตามใบแจ้งหนี้ ออกได้แต่ใบเสร็จ (ขายเชื่อซ้ำไม่ได้)
                  .filter((b) => !(quote && !quote.replacing && quote.docType === 'invoice' && b.credit))
                  .map((b) => (
                    <button
                      key={b.docType}
                      type="button"
                      className={`btn btn-sm h-auto py-1.5 flex-col items-start ${billType === b.docType ? 'btn-primary' : 'btn-ghost border border-[var(--color-line)]'}`}
                      onClick={() => setBillType(b.docType)}
                    >
                      <span className="text-xs">{b.label}</span>
                      <span className="text-[10px] opacity-80">{b.hint}</span>
                    </button>
                  ))}
              </div>

              {bill.tax ? (
                <div className="space-y-1.5 rounded-lg border border-[var(--color-line)] p-2">
                  <div className="text-xs font-medium">ข้อมูลลูกค้าบนใบกำกับภาษี</div>
                  <input className="input h-8 text-sm" placeholder="ชื่อลูกค้า / บริษัท" value={customer.name} onChange={(e) => setCustomer((c) => ({ ...c, name: e.target.value }))} />
                  <div className="flex gap-1.5">
                    <input className="input h-8 text-sm tnum flex-1" inputMode="numeric" placeholder="เลขผู้เสียภาษี (ไม่มีเว้นว่าง)" value={customer.taxId} onChange={(e) => setCustomer((c) => ({ ...c, taxId: e.target.value.replace(/\D/g, '').slice(0, 13) }))} />
                    <input className="input h-8 text-sm tnum w-24" inputMode="numeric" placeholder="สาขา" value={customer.branch} onChange={(e) => setCustomer((c) => ({ ...c, branch: e.target.value.replace(/\D/g, '').slice(0, 5) }))} />
                  </div>
                  <textarea className="input text-sm min-h-14" placeholder="ที่อยู่" value={customer.address} onChange={(e) => setCustomer((c) => ({ ...c, address: e.target.value }))} />
                </div>
              ) : null}
            </div>
          </div>

          <div className="card">
            <div className="card-body space-y-3">
              <dl className="space-y-1 text-sm tnum">
                <Row label={`รวม ${lines.length} รายการ`} value={money(sum.subtotal)} />
                <div className="flex items-center justify-between gap-2">
                  <dt>ส่วนลดท้ายบิล</dt>
                  <input type="number" min="0" step="0.01" className="input h-8 w-28 text-end tnum" value={billDiscount} onChange={(e) => setBillDiscount(e.target.value)} />
                </div>
                {chargeVat ? <Row label={`มูลค่าสินค้า / VAT ${company.vatRate}%`} value={`${money(sum.vatBase)} / ${money(sum.vatAmount)}`} muted /> : company.vatRegistered ? <Row label="บิลนี้ไม่คิด VAT" value="—" muted /> : null}
                {profit != null && lines.length ? <Row label="กำไรโดยประมาณ" value={money(profit)} muted /> : null}
              </dl>
              <div className="flex items-baseline justify-between border-t border-[var(--color-line)] pt-2">
                <span className="font-semibold">ยอดสุทธิ</span>
                <span className="text-3xl font-bold tnum">{money(sum.grandTotal)}</span>
              </div>
              {deposit > 0 ? (
                <dl className="space-y-1 text-sm tnum">
                  <Row label={quote?.replacing ? 'ชำระแล้วในบิลเดิม' : 'หักเงินมัดจำที่รับไว้'} value={`-${money(deposit)}`} />
                  <div className="flex justify-between font-semibold">
                    <dt>{bill.credit ? 'ค้างชำระ' : 'ต้องรับเพิ่ม'}</dt>
                    <dd>{money(due)}</dd>
                  </div>
                </dl>
              ) : null}

              {bill.credit ? (
                <div className="space-y-1.5">
                  <p className="text-xs text-[var(--color-ink-muted)]">
                    ขายเชื่อ — บันทึกเป็นลูกหนี้ ครบกำหนด {partner?.creditDays ?? 30} วัน
                  </p>
                  {BLANK_DATE_DOC_TYPES.includes(bill.docType) ? (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={hideDate} onChange={(e) => setHideDate(e.target.checked)} />
                      ไม่ระบุวันที่บนบิล (เว้นไว้เขียนเอง)
                    </label>
                  ) : null}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1">
                    {Object.entries(PAYMENT_METHODS).map(([k, label]) => (
                      <button key={k} type="button" className={`btn btn-sm ${method === k ? 'btn-primary' : 'btn-ghost border border-[var(--color-line)]'}`} onClick={() => setMethod(k)}>
                        {label}
                      </button>
                    ))}
                  </div>
                  {method === 'cash' ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <Banknote size={16} className="shrink-0" />
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          className="input h-10 text-end text-lg tnum"
                          placeholder={`รับเงิน (ว่าง = พอดี ${money(due)})`}
                          value={received}
                          onChange={(e) => setReceived(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && checkout()}
                        />
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {[100, 500, 1000].map((n) => (
                          <button key={n} type="button" className="btn btn-ghost btn-sm border border-[var(--color-line)] tnum" onClick={() => setReceived(String((Number(received) || 0) + n))}>
                            +{n}
                          </button>
                        ))}
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReceived('')}>
                          ล้าง
                        </button>
                      </div>
                      {received !== '' ? (
                        <div className="flex justify-between text-lg font-semibold tnum">
                          <span>เงินทอน</span>
                          <span className={receivedNum < due ? 'text-[var(--color-danger)]' : ''}>
                            {receivedNum < due ? 'ไม่พอ' : money(change)}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}

              <button type="button" className="btn btn-primary w-full h-12 text-base" onClick={checkout} disabled={busy || blockers.length > 0}>
                {busy ? <LoaderCircle size={18} className="animate-spin" /> : <CircleCheckBig size={18} />}
                {bill.credit ? 'บันทึกขายเชื่อ' : 'ชำระเงิน'} (F9)
              </button>
              {blockers.length && lines.length ? <p className="text-xs text-[var(--color-danger)]">{blockers[0]}</p> : null}
              <label className="flex items-center gap-1.5 text-xs text-[var(--color-ink-muted)]">
                <input
                  type="checkbox"
                  checked={autoPrint}
                  onChange={(e) => {
                    setAutoPrint(e.target.checked);
                    localStorage.setItem(AUTO_PRINT_KEY, e.target.checked ? '1' : '0');
                  }}
                />
                พิมพ์สลิปอัตโนมัติหลังชำระ (เครื่องนี้)
              </label>
            </div>
          </div>
        </div>
      </div>

      {returning ? (
        <ReturnDialog
          bill={returning}
          onClose={() => setReturning(null)}
          onDone={(data) => {
            setReturning(null);
            loadRecent();
            printReceipt(data.doc);
          }}
        />
      ) : null}

      {result ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setResult(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-[var(--color-surface)] shadow-xl p-6 text-center space-y-3" onClick={(e) => e.stopPropagation()}>
            <CircleCheckBig size={40} className="mx-auto text-[var(--color-ok)]" />
            <div className="text-sm text-[var(--color-ink-muted)]">{POS_BILL_TYPES[result.doc.docType]?.title}</div>
            <div className="text-xl font-semibold tnum">{result.doc.docNumber}</div>
            <div className="text-sm tnum">ยอด {money(result.doc.grandTotal)}</div>
            {Number(result.change) > 0 ? <div className="text-3xl font-bold tnum">ทอน {money(result.change)}</div> : null}
            {result.replaced ? (
              <p className="text-xs text-[var(--color-ink-muted)]">
                แทนบิล <span className="tnum">{result.replaced}</span> (ยกเลิกแล้ว){result.depositApplied > 0 ? ` · ยกยอดที่จ่ายไว้ ${money(result.depositApplied)}` : ''} — เก็บบิลเดิมคืนจากลูกค้า
              </p>
            ) : result.quotation ? (
              <p className="text-xs text-[var(--color-ink-muted)]">
                ออกจาก{result.quotation.docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสนอราคา'}{' '}
                <Link href={`/sales/${result.quotation.id}`} className="underline tnum">{result.quotation.docNumber}</Link>
                {result.depositApplied > 0 ? ` · หักมัดจำ ${money(result.depositApplied)}` : ''}
              </p>
            ) : null}
            <div className="flex gap-2 justify-center pt-2">
              <button type="button" className="btn btn-secondary" onClick={() => printLatest(result.doc, { received: result.received, change: result.change, deposit: result.depositApplied, depositLabel: result.replaced ? `ชำระแล้วในบิลเดิม ${result.replaced}` : undefined })}>
                <Printer size={16} /> พิมพ์สลิป
              </button>
              <a href={`/sales/${result.doc.id}/print`} target="_blank" rel="noreferrer" className="btn btn-secondary" title="พิมพ์เอกสาร A4 สำหรับลูกค้าบริษัท">
                <FileText size={16} /> A4
              </a>
              <button
                type="button"
                className="btn btn-primary"
                autoFocus
                onClick={() => {
                  setResult(null);
                  setTimeout(() => scanRef.current?.focus(), 0);
                }}
              >
                บิลถัดไป (Esc)
              </button>
            </div>
            {/* แนบรูปใบรับประกันตอนส่งของให้ลูกค้า — QR บนสลิปพาลูกค้ามาดูรูปนี้ */}
            <WarrantyPanel
              compact
              documentId={result.doc.id}
              items={(result.doc.items ?? []).map((i) => ({ id: i.id, name: i.name }))}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Row({ label, value, muted }) {
  return (
    <div className={`flex justify-between gap-2 ${muted ? 'text-xs text-[var(--color-ink-muted)]' : ''}`}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function ProductSearch({ onPick }) {
  const [q, setQ] = useState('');
  return (
    <LookupInput
      endpoint="/api/lookup/products"
      renderItem={ProductOption}
      className="input h-9 w-full"
      icon={<Search size={14} />}
      placeholder="ค้นด้วยชื่อสินค้า (สินค้าที่ไม่มีบาร์โค้ด)"
      value={q}
      onChange={setQ}
      onSelect={(it) => {
        onPick(it.sku);
        setQ('');
      }}
    />
  );
}

function PartnerPicker({ value, onChange, canCreate }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 1) {
      setList([]);
      return undefined;
    }
    const t = setTimeout(() => {
      fetch(`/api/lookup/partners?type=customer&q=${encodeURIComponent(text)}`)
        .then(apiJson)
        .then((d) => setList(d.partners))
        .catch(() => setList([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  async function pick(p) {
    setQ('');
    setList([]);
    // ที่อยู่ออกบิลหลัก สำหรับใบกำกับภาษี
    try {
      const d = await apiJson(await fetch(`/api/partners/${p.id}`));
      const a = d.partner.addresses.find((x) => x.isDefault) ?? d.partner.addresses[0];
      onChange({ ...p, address: a ? [a.addressLine, a.province, a.postalCode].filter(Boolean).join(' ') : '' });
    } catch {
      onChange(p);
    }
  }

  if (value) {
    return (
      <div className="flex items-start justify-between gap-2 rounded-lg border border-[var(--color-line)] px-3 py-2">
        <div className="min-w-0">
          <div className="font-medium truncate">{value.name}</div>
          <div className="text-xs text-[var(--color-ink-muted)] tnum">
            {value.code}
            {value.useLastPrice ? ' · ใช้ราคาล่าสุดของลูกค้า' : ''}
            {value.creditDays ? ` · เครดิต ${value.creditDays} วัน` : ''}
          </div>
          {/* ข้อมูลที่ใบกำกับภาษีต้องใช้ — ขาดอะไรเห็นทันที กดดินสอเติมได้เลย */}
          <div className="text-xs tnum">
            {value.taxId ? (
              <span className="text-[var(--color-ink-muted)]">เลขภาษี {value.taxId}{value.taxBranch ? ` · สาขา ${value.taxBranch}` : ''}</span>
            ) : (
              <span className="text-[var(--color-warn)]">ยังไม่มีเลขผู้เสียภาษี</span>
            )}
            {value.address ? null : <span className="text-[var(--color-warn)]"> · ยังไม่มีที่อยู่</span>}
          </div>
        </div>
        <div className="flex shrink-0">
          {canCreate ? (
            <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setEditing(true)} aria-label="แก้ข้อมูลลูกค้า" title="แก้ข้อมูลลูกค้า">
              <Pencil size={14} />
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => onChange(null)} aria-label="ล้างลูกค้า">
            <X size={14} />
          </button>
        </div>
        {editing ? (
          <PartnerEditDialog
            partnerId={value.id}
            onClose={() => setEditing(false)}
            onSaved={(p) => {
              setEditing(false);
              onChange({ ...value, ...p });
            }}
          />
        ) : null}
      </div>
    );
  }
  return (
    <div className="relative">
      <UserRound size={14} className="absolute start-2.5 top-[1.15rem] -translate-y-1/2 text-[var(--color-ink-muted)]" />
      <input className="input h-9 ps-8 w-full" placeholder={`ลูกค้า: ${WALK_IN_NAME} — พิมพ์ชื่อ/รหัส/เบอร์เพื่อเลือก`} value={q} onChange={(e) => setQ(e.target.value)} />
      {list.length ? (
        <ul className="absolute z-20 mt-1 w-full max-h-72 overflow-y-auto rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] shadow-lg divide-y divide-[var(--color-line)]">
          {list.map((p) => (
            <li key={p.id}>
              <button type="button" className="w-full text-start px-3 py-2 hover:bg-[var(--color-surface-muted)] text-sm" onClick={() => pick(p)}>
                {PartnerOption(p)}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {canCreate && q.trim().length >= 2 && !list.length ? (
        <p className="text-xs text-[var(--color-ink-muted)] mt-1">
          ไม่พบ — <Link href="/partners" className="underline">เพิ่มลูกค้าใหม่</Link>
        </p>
      ) : null}
    </div>
  );
}

/**
 * แก้ข้อมูลลูกค้าจากหน้า POS — ลูกค้าเก่าหลายรายยังไม่มีเลขผู้เสียภาษี/ที่อยู่ในทะเบียน
 * แต่มาขอใบกำกับภาษีที่เคาน์เตอร์ บันทึกลงทะเบียนลูกค้าเลย ครั้งหน้าไม่ต้องกรอกซ้ำ
 */
function PartnerEditDialog({ partnerId, onClose, onSaved }) {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  // onClose ถูกสร้างใหม่ทุกครั้งที่หน้า POS อัปเดต — เก็บใน ref ไม่ให้โหลดฟอร์มใหม่ทับสิ่งที่กำลังพิมพ์
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    let alive = true;
    fetch(`/api/partners/${partnerId}`)
      .then(apiJson)
      .then(({ partner }) => {
        if (!alive) return;
        const a = partner.addresses.find((x) => x.isDefault) ?? partner.addresses[0] ?? {};
        setForm({
          name: partner.name ?? '',
          taxId: partner.taxId ?? '',
          taxBranch: partner.taxBranch ?? '',
          mobile: partner.mobile ?? '',
          phone: partner.phone ?? '',
          email: partner.email ?? '',
          addressLine: a.addressLine ?? '',
          province: a.province ?? '',
          postalCode: a.postalCode ?? '',
        });
      })
      .catch((err) => {
        toast.error(err.message);
        closeRef.current();
      });
    return () => {
      alive = false;
    };
  }, [partnerId]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const taxId = form.taxId.replace(/\D/g, '');
      const { partner } = await apiJson(
        await fetch(`/api/partners/${partnerId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: form.name,
            taxId,
            // มีเลขภาษีแต่ไม่ได้ใส่สาขา = สำนักงานใหญ่
            taxBranch: form.taxBranch.replace(/\D/g, '') || (taxId ? '00000' : ''),
            mobile: form.mobile,
            phone: form.phone,
            email: form.email,
            address: { addressLine: form.addressLine, province: form.province, postalCode: form.postalCode },
          }),
        })
      );
      toast.success('บันทึกข้อมูลลูกค้าแล้ว');
      onSaved({
        name: partner.name,
        taxId: partner.taxId,
        taxBranch: partner.taxBranch,
        mobile: partner.mobile,
        phone: partner.phone,
        address: [form.addressLine, form.province, form.postalCode].map((x) => x.trim()).filter(Boolean).join(' '),
      });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <form
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl text-start"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)]">
          <h3 className="font-semibold flex items-center gap-2">
            <Pencil size={16} /> แก้ข้อมูลลูกค้า
          </h3>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>
        {!form ? (
          <div className="p-8 grid place-items-center">
            <LoaderCircle size={20} className="animate-spin" />
          </div>
        ) : (
          <div className="p-5 grid gap-3 sm:grid-cols-2">
            <label className="sm:col-span-2 text-sm">
              <span className="label">ชื่อลูกค้า / บริษัท *</span>
              <input className="input" value={form.name} onChange={set('name')} required autoFocus />
            </label>
            <label className="text-sm">
              <span className="label">เลขผู้เสียภาษี 13 หลัก</span>
              <input className="input tnum" inputMode="numeric" maxLength={17} value={form.taxId} onChange={set('taxId')} placeholder="ไม่มีเว้นว่าง" />
            </label>
            <label className="text-sm">
              <span className="label">สาขา (5 หลัก)</span>
              <input className="input tnum" inputMode="numeric" maxLength={5} value={form.taxBranch} onChange={set('taxBranch')} placeholder="00000 = สำนักงานใหญ่" />
            </label>
            <label className="text-sm">
              <span className="label">มือถือ</span>
              <input className="input tnum" inputMode="tel" value={form.mobile} onChange={set('mobile')} />
            </label>
            <label className="text-sm">
              <span className="label">โทรศัพท์</span>
              <input className="input tnum" inputMode="tel" value={form.phone} onChange={set('phone')} />
            </label>
            <label className="sm:col-span-2 text-sm">
              <span className="label">อีเมล</span>
              <input className="input" type="email" value={form.email} onChange={set('email')} />
            </label>
            <label className="sm:col-span-2 text-sm">
              <span className="label">ที่อยู่ออกบิล</span>
              <textarea className="textarea min-h-16" value={form.addressLine} onChange={set('addressLine')} placeholder="เลขที่ ถนน แขวง/ตำบล เขต/อำเภอ" />
            </label>
            <label className="text-sm">
              <span className="label">จังหวัด</span>
              <input className="input" value={form.province} onChange={set('province')} />
            </label>
            <label className="text-sm">
              <span className="label">รหัสไปรษณีย์</span>
              <input className="input tnum" inputMode="numeric" maxLength={5} value={form.postalCode} onChange={set('postalCode')} />
            </label>
            <p className="sm:col-span-2 text-xs text-[var(--color-ink-muted)]">
              บันทึกลงทะเบียนลูกค้า — ใช้กับบิลนี้และครั้งต่อไป · ใบกำกับภาษีต้องมีชื่อ เลขผู้เสียภาษี และที่อยู่
            </p>
          </div>
        )}
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)]">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !form}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก
          </button>
        </div>
      </form>
    </div>
  );
}

const DOC_LABEL = {
  receipt: 'ใบเสร็จ',
  receipt_tax_invoice: 'ใบกำกับภาษี',
  invoice: 'ขายเชื่อ',
  tax_invoice: 'ขายเชื่อ+ใบกำกับ',
  credit_note: 'ใบลดหนี้',
};

function RecentBills({ docs, onReprint, canRefund, canVoid, onReturn, onChanged, onEdit }) {
  const [voiding, setVoiding] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function confirmVoid(d) {
    if (!reason.trim()) {
      toast.error('ระบุเหตุผลที่ยกเลิก');
      return;
    }
    setBusy(true);
    try {
      await apiJson(
        await fetch(`/api/sales/${d.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'cancel', reason }),
        })
      );
      toast.success(`ยกเลิก ${d.docNumber} แล้ว — สต็อกคืนเข้าคลัง`);
      setVoiding(null);
      setReason('');
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!docs.length) return null;
  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">บิลล่าสุด (24 ชม.)</h3>
      </div>
      <div className="table-wrap">
        <table className="table">
          <tbody>
            {docs.map((d) => {
              const cancelled = d.status === 'cancelled';
              return (
                <tr key={d.id} className={cancelled ? 'opacity-50' : ''}>
                  <td className="tnum whitespace-nowrap">
                    <Link href={`/sales/${d.id}`} className="hover:underline">{d.docNumber}</Link>
                    <div className="text-[10px] text-[var(--color-ink-muted)]">
                      {DOC_LABEL[d.docType] ?? d.docType}
                      {cancelled ? ' · ยกเลิกแล้ว' : ''}
                    </div>
                  </td>
                  <td className="text-xs">{d.customerName}</td>
                  <td className="text-xs tnum text-[var(--color-ink-muted)] whitespace-nowrap">
                    {new Date(d.createdAt).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' })}
                  </td>
                  <td className="text-end tnum">{d.docType === 'credit_note' ? '-' : ''}{money(d.grandTotal)}</td>
                  <td className="text-end whitespace-nowrap">
                    {voiding === d.id ? (
                      <span className="inline-flex items-center gap-1">
                        <input className="input h-8 w-40 text-xs" autoFocus placeholder="เหตุผลที่ยกเลิก" value={reason} onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && confirmVoid(d)} />
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => confirmVoid(d)} disabled={busy}>
                          ยืนยัน
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => setVoiding(null)} aria-label="ไม่ยกเลิก">
                          <X size={14} />
                        </button>
                      </span>
                    ) : (
                      <>
                        {!cancelled && d.docType !== 'credit_note' ? (
                          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => onEdit(d)} title="แก้ไขบิล — ยกเลิกแล้วออกใหม่ (ลูกค้าซื้อเพิ่ม/แก้รายการ)" aria-label={`แก้ไขบิล ${d.docNumber}`}>
                            <Pencil size={14} />
                          </button>
                        ) : null}
                        {canRefund && !cancelled && d.docType !== 'credit_note' ? (
                          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => onReturn(d)} title="รับคืนสินค้า (ใบลดหนี้)" aria-label={`รับคืนสินค้าจาก ${d.docNumber}`}>
                            <Undo2 size={14} />
                          </button>
                        ) : null}
                        {canVoid && !cancelled ? (
                          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => { setVoiding(d.id); setReason(''); }} title="ยกเลิกบิล" aria-label={`ยกเลิก ${d.docNumber}`}>
                            <Ban size={14} />
                          </button>
                        ) : null}
                        <button type="button" className="btn btn-ghost btn-sm px-2" onClick={() => onReprint(d.id)} title="พิมพ์สลิปซ้ำ" aria-label={`พิมพ์ ${d.docNumber} ซ้ำ`}>
                          <Printer size={14} />
                        </button>
                        <a href={`/sales/${d.id}/print`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm px-2" title="พิมพ์ A4" aria-label={`พิมพ์ ${d.docNumber} แบบ A4`}>
                          <FileText size={14} />
                        </a>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReturnDialog({ bill, onClose, onDone }) {
  const [data, setData] = useState(null);
  const [qty, setQty] = useState({});
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState('cash');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`/api/pos/sales/${bill.id}/credit-note`)
      .then(apiJson)
      .then(setData)
      .catch((err) => {
        toast.error(err.message);
        onClose();
      });
  }, [bill.id, onClose]);

  const total = (data?.lines ?? []).reduce((n, l) => n + (Number(qty[l.itemId]) || 0) * l.unitRefund, 0);
  const owing = data ? Math.max(0, Number(data.doc.grandTotal) - 0) : 0;
  const isCreditSale = data && (data.doc.docType === 'invoice' || data.doc.docType === 'tax_invoice');

  async function submit() {
    setBusy(true);
    try {
      const res = await apiJson(
        await fetch(`/api/pos/sales/${bill.id}/credit-note`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reason,
            refundMethod: method,
            lines: Object.entries(qty).filter(([, q]) => Number(q) > 0).map(([itemId, q]) => ({ itemId, quantity: Number(q) })),
          }),
        })
      );
      toast.success(`ออกใบลดหนี้ ${res.doc.docNumber}${res.refund > 0 ? ` · คืนเงิน ${money(res.refund)}` : ''}${res.appliedToOriginal > 0 ? ` · หักยอดค้าง ${money(res.appliedToOriginal)}` : ''}`);
      onDone(res);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--color-line)]">
          <div>
            <h3 className="font-semibold">รับคืนสินค้า — ออกใบลดหนี้</h3>
            <p className="text-xs text-[var(--color-ink-muted)] tnum">
              จากบิล {bill.docNumber} · {bill.customerName}
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>
        {!data ? (
          <div className="py-10 grid place-items-center">
            <LoaderCircle className="animate-spin" />
          </div>
        ) : (
          <div className="p-5 space-y-4">
            <table className="table">
              <thead>
                <tr>
                  <th>สินค้า</th>
                  <th className="text-end">ขาย / คืนแล้ว</th>
                  <th className="text-end">ราคาคืน/หน่วย</th>
                  <th className="text-end w-28">คืนครั้งนี้</th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((l) => (
                  <tr key={l.itemId}>
                    <td>
                      <div className="font-medium">{l.name}</div>
                      <div className="text-xs tnum text-[var(--color-ink-muted)]">{l.sku}</div>
                    </td>
                    <td className="text-end tnum text-xs">
                      {l.sold} / {l.returned} {l.unitLabel}
                    </td>
                    <td className="text-end tnum">{money(l.unitRefund)}</td>
                    <td>
                      <input
                        type="number"
                        min="0"
                        max={l.remaining}
                        step="any"
                        disabled={l.remaining <= 0}
                        className="input h-8 w-24 ms-auto text-end tnum"
                        value={qty[l.itemId] ?? ''}
                        placeholder={l.remaining > 0 ? `≤ ${l.remaining}` : 'คืนครบแล้ว'}
                        onChange={(e) => setQty((q) => ({ ...q, [l.itemId]: e.target.value }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <input className="input" placeholder="เหตุผลที่รับคืน เช่น สินค้าผิดรุ่น / ชำรุด" value={reason} onChange={(e) => setReason(e.target.value)} />
            {!isCreditSale ? (
              <div className="flex flex-wrap items-center gap-1 text-sm">
                คืนเงินเป็น
                {Object.entries(PAYMENT_METHODS).map(([k, label]) => (
                  <button key={k} type="button" className={`btn btn-sm ${method === k ? 'btn-primary' : 'btn-ghost border border-[var(--color-line)]'}`} onClick={() => setMethod(k)}>
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--color-ink-muted)]">บิลขายเชื่อ — มูลค่าที่คืนจะหักจากยอดค้างชำระของบิลเดิมก่อน ส่วนที่เกินจะคืนเป็นเงิน</p>
            )}
            <div className="flex items-center justify-between border-t border-[var(--color-line)] pt-3">
              <span className="text-sm">มูลค่าที่คืน</span>
              <span className="text-2xl font-bold tnum">{money(total)}</span>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                ปิด
              </button>
              <button type="button" className="btn btn-primary" onClick={submit} disabled={busy || total <= 0 || !reason.trim() || owing < 0}>
                {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Undo2 size={16} />} ออกใบลดหนี้และรับของคืน
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
